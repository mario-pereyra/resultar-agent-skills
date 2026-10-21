#!/usr/bin/env node
/**
 * Servidor MCP de tdn-explorer (SPEC-mcp-tdn.md).
 *
 *   node mcp/server.mjs                                   # stdio (fase 1)
 *   node mcp/server.mjs --http --port 8787                # streamable HTTP, preparado
 *   node mcp/server.mjs --allow-fetch ./adjuntos           # habilita tdn_fetch
 *
 * El transporte MCP (stdio / streamable HTTP) es independiente del
 * transporte HTTP hacia TDN (`scripts/lib/http.mjs`), que `registerTdnTools`
 * recibe inyectado — real en producción, falso en los tests de
 * `scripts/test/mcp/`.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import { createFetchTransport } from '../scripts/lib/http.mjs';
import { registerTdnTools } from './tools.mjs';

const SERVER_INFO = { name: 'tdn-explorer', version: '1.0.0' };

/**
 * `httpServer.listen(port, callback)` sin un segundo argumento de host hace
 * bind en Node a todas las interfaces disponibles (`::`/`0.0.0.0`), no solo a
 * loopback — en una máquina con red compartida eso expone el servidor a toda
 * la red local, protegido únicamente por la comparación del token. El valor
 * por defecto seguro es loopback; ampliarlo requiere una decisión explícita
 * (--http-host <host> o TDN_MCP_HTTP_HOST), mismo patrón que --http-token/
 * TDN_MCP_TOKEN.
 */
const DEFAULT_HTTP_HOST = '127.0.0.1';

/** `--flag valor` y `--flag=valor`, las dos formas que ya usa la CLI (ver scripts/lib/args.mjs). */
function readFlag(argv, name) {
  const i = argv.indexOf(name);
  if (i !== -1) return argv[i + 1];
  const inline = argv.find((a) => a.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : undefined;
}

export function parseServerArgs(argv) {
  return {
    http: argv.includes('--http'),
    port: readFlag(argv, '--port'),
    allowFetch: readFlag(argv, '--allow-fetch'),
    httpToken: readFlag(argv, '--http-token'),
    httpHost: readFlag(argv, '--http-host'),
  };
}

/**
 * Crea el `McpServer` con las siete tools registradas (seis, sin
 * `--allow-fetch`). No abre ningún transporte MCP: eso lo hace `startStdio`
 * o `startHttp`, para que server.mjs y los tests compartan la misma fábrica.
 */
export function createTdnMcpServer({
  transport = createFetchTransport(),
  env = process.env,
  allowFetchDir = null,
} = {}) {
  const server = new McpServer(SERVER_INFO);
  registerTdnTools(server, { transport, env, allowFetchDir });
  return server;
}

export async function startStdio({ transport, env = process.env, allowFetchDir = null } = {}) {
  const server = createTdnMcpServer({ transport, env, allowFetchDir });
  const stdioTransport = new StdioServerTransport();
  await server.connect(stdioTransport);
  return server;
}

function constantTimeEquals(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  // Largos distintos ya delatan que no coincide; timingSafeEqual exige el
  // mismo tamaño de buffer, así que ese caso se resuelve antes sin comparar.
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Arranca el transporte streamable HTTP (SPEC-mcp-tdn.md: "preparado, no
 * desplegado en fase 1"). `Authorization: Bearer <token>` es obligatorio:
 * sin un token CONFIGURADO en el servidor (por --http-token o TDN_MCP_TOKEN)
 * el proceso no arranca — no es lo mismo que "el cliente no mandó cabecera",
 * que se resuelve en cada request con 401.
 *
 * Nota sobre alcance: esta ruta usa `node:http` + `StreamableHTTPServerTransport`
 * directamente (sección 6.2 de docs/research/mcp-sdk.md en resultar-ai), no
 * `createMcpExpressApp()`. Eso deja fuera la protección DNS-rebinding /
 * validación de Host-Origin que trae Express de regalo; SPEC-mcp-tdn.md no la
 * pide para fase 1 ("preparado, no desplegado") y no se despliega este modo
 * en producción todavía, así que se documenta como alcance pendiente en vez
 * de añadir una dependencia (Express) que nadie más en el repo usa.
 *
 * `host` (o TDN_MCP_HTTP_HOST) controla el bind: por defecto `127.0.0.1`
 * (ver DEFAULT_HTTP_HOST arriba). Ampliarlo a otras interfaces requiere
 * pasarlo explícitamente — nunca es el default.
 */
export async function startHttp({
  transport,
  env = process.env,
  allowFetchDir = null,
  port,
  token,
  host,
} = {}) {
  const expectedToken = String(token ?? env.TDN_MCP_TOKEN ?? '').trim();
  if (!expectedToken) {
    throw new Error(
      'El servidor MCP en modo --http requiere un token: pasa --http-token <token> o define TDN_MCP_TOKEN.\n'
      + 'Sin token no arranca: exponer el servidor por HTTP sin autenticación no es un valor por defecto seguro.',
    );
  }
  // `port === 0` es válido a propósito: es la convención estándar de Node
  // para "que el sistema operativo asigne un puerto libre" (útil en tests);
  // fuera de eso, un operador siempre pasa un puerto explícito.
  if (!Number.isInteger(port) || port < 0) {
    throw new Error('--http requiere --port <n> con un entero mayor o igual a 0.');
  }
  const boundHost = String(host ?? env.TDN_MCP_HTTP_HOST ?? '').trim() || DEFAULT_HTTP_HOST;

  const server = createTdnMcpServer({ transport, env, allowFetchDir });
  const httpTransport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  await server.connect(httpTransport);

  const httpServer = createServer(async (req, res) => {
    if (req.url !== '/mcp') {
      res.writeHead(404).end();
      return;
    }

    const header = req.headers.authorization ?? '';
    const provided = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (!provided || !constantTimeEquals(provided, expectedToken)) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }

    await httpTransport.handleRequest(req, res);
  });

  await new Promise((resolvePromise, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, boundHost, () => resolvePromise());
  });

  return { server, httpServer, httpTransport };
}

const isMain = (() => {
  try {
    // pathToFileURL + realpath: igual en Windows (`file:///D:/…`) y POSIX (symlinks).
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  const flags = parseServerArgs(process.argv.slice(2));
  try {
    if (flags.http) {
      const port = Number(flags.port);
      const { httpServer } = await startHttp({
        port, token: flags.httpToken, allowFetchDir: flags.allowFetch, host: flags.httpHost,
      });
      const direccion = httpServer.address();
      const puerto = typeof direccion === 'object' && direccion ? direccion.port : port;
      const host = typeof direccion === 'object' && direccion ? direccion.address : DEFAULT_HTTP_HOST;
      process.stderr.write(`tdn-mcp: escuchando en http://${host}:${puerto}/mcp\n`);
    } else {
      await startStdio({ allowFetchDir: flags.allowFetch });
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
