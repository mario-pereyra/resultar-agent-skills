#!/usr/bin/env node
/**
 * Cliente minimo LSP para advpls.exe (TDS-LS) — inspeccion de RPO sin VS Code.
 *
 * Habla JSON-RPC por stdio con `advpls.exe language-server` y envia los mensajes
 * propietarios `$totvsserver/*` que usa la extension tds-vscode:
 *
 *   validation -> connect -> (reconnect con token guardado | authentication)
 *        -> inspectorObjects / inspectorFunctions / rpoInfo
 *
 * AUTENTICACION (en orden):
 *   1. --token <t> o servers.json savedTokens[<id>:<env>] resuelto con --name/--server-id
 *      (mismo mecanismo de "reconectar" de la extension: no pide clave)
 *   2. --user/--password o variables TDSLS_USER / TDSLS_PASSWORD
 *      (la clave la provee el consultor en ejecucion; nunca se guarda)
 *
 * USO:
 *   node tds_ls_client.mjs validate --server <ip> --port <puerto>
 *   node tds_ls_client.mjs functions --name MI_SERVIDOR --filter MATA410
 *   node tds_ls_client.mjs objects --server <ip> --port <puerto> \
 *       --env <AMBIENTE> --server-id <id> --filter MATA410
 *
 * Con --name se resuelven address/port/env/id/type desde ~/.totvsls/servers.json.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SERVER_TYPES = { protheus: 1, logix: 2, totvstec: 3 };
const CONNT_DEBUGGER = 3;
const SERVERS_JSON = process.env.TDSLS_SERVERS || join(homedir(), ".totvsls", "servers.json");

function findAdvpls() {
  if (process.env.ADVPLS_EXE) return process.env.ADVPLS_EXE;
  const extRoot = join(homedir(), ".vscode", "extensions");
  try {
    const candidates = readdirSync(extRoot)
      .filter((d) => d.startsWith("totvs.tds-vscode-"))
      .sort()
      .reverse();
    for (const d of candidates) {
      const p = join(extRoot, d, "node_modules", "@totvs", "tds-ls", "bin", "windows", "advpls.exe");
      if (existsSync(p)) return p;
    }
  } catch {}
  return "advpls.exe"; // confia en el PATH
}

function readServers() {
  try {
    return JSON.parse(readFileSync(SERVERS_JSON, "utf-8"));
  } catch {
    return {};
  }
}

function serverByName(name) {
  return (readServers().configurations || []).find(
    (s) => (s.name || "").toUpperCase() === name.toUpperCase()
  );
}

function savedToken(serverId, env) {
  for (const [k, v] of readServers().savedTokens || []) {
    if (k === `${serverId}:${env}`) return v.token;
  }
  return null;
}

const VERBOSE = process.argv.includes("-v") || process.argv.includes("--verbose");
const dbg = (...a) => VERBOSE && console.error(...a);
const log = (...a) => console.error(...a);

class LSClient {
  constructor() {
    this.proc = spawn(findAdvpls(), ["language-server"], {
      stdio: ["pipe", "pipe", VERBOSE ? "inherit" : "ignore"],
    });
    this.id = 0;
    this.buf = Buffer.alloc(0);
    this.pending = new Map();
    this.dead = null;
    this.proc.stdout.on("data", (chunk) => this.#onData(chunk));
    this.proc.on("exit", (code, signal) => {
      this.dead = new Error(`advpls termino (code=${code} signal=${signal})`);
      for (const [, p] of this.pending) p.reject(this.dead);
      this.pending.clear();
    });
  }

  #onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      const sep = this.buf.indexOf("\r\n\r\n");
      if (sep === -1) return;
      const headers = this.buf.subarray(0, sep).toString("utf8");
      const m = /content-length:\s*(\d+)/i.exec(headers);
      if (!m) return;
      const len = Number(m[1]);
      if (this.buf.length < sep + 4 + len) return;
      const body = this.buf.subarray(sep + 4, sep + 4 + len).toString("utf8");
      this.buf = this.buf.subarray(sep + 4 + len);
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        continue;
      }
      this.#dispatch(msg);
    }
  }

  #send(obj) {
    const body = JSON.stringify(obj);
    const wire = `Content-Length: ${body.length}\r\n\r\n${body}`;
    dbg(">>>", body.slice(0, 500));
    this.proc.stdin.write(wire);
  }

  #respond(id, result) {
    this.#send({ jsonrpc: "2.0", id, result });
  }

  #dispatch(msg) {
    if (msg.method && msg.id !== undefined) {
      // request server->cliente: contestar para no bloquear el handshake
      dbg("<<< (req)", JSON.stringify(msg).slice(0, 300));
      let result = null;
      if (msg.method === "workspace/configuration") {
        result = (msg.params?.items || []).map(() => null);
      }
      this.#respond(msg.id, result);
      return;
    }
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      dbg("<<<", JSON.stringify(msg).slice(0, 1500));
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result ?? {});
      return;
    }
    dbg("<<< (notif)", JSON.stringify(msg).slice(0, 300));
  }

  request(method, params = {}, timeoutMs = 60000) {
    const id = ++this.id;
    this.#send({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout esperando respuesta a ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(t);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
    });
  }

  async initialize() {
    const res = await this.request(
      "initialize",
      {
        processId: process.pid,
        rootUri: null,
        rootPath: null,
        capabilities: {
          workspace: { workspaceFolders: true, configuration: true },
          textDocument: {
            synchronization: { didSave: true },
            completion: { dynamicRegistration: true },
            hover: { dynamicRegistration: true, contentFormat: ["markdown", "plaintext"] },
            definition: { dynamicRegistration: true },
            declaration: { dynamicRegistration: true },
            implementation: { dynamicRegistration: true },
            references: { dynamicRegistration: true },
            documentSymbol: { dynamicRegistration: true },
            codeLens: { dynamicRegistration: true, resolveProvider: true },
            documentLink: { dynamicRegistration: true },
            semanticTokens: {
              dynamicRegistration: true,
              formats: ["relative"],
              requests: { full: true },
              tokenTypes: [],
              tokenModifiers: [],
            },
            signatureHelp: {
              dynamicRegistration: true,
              contextSupport: true,
              signatureInformation: { documentationFormat: ["markdown"] },
            },
          },
          window: { workDoneProgress: true },
        },
        clientInfo: { name: "vscode", version: "1.x tds-rpo-inspector" },
        initializationOptions: {
          settings: [
            { scope: "advpls", key: "fsencoding", value: "CP1252" },
            { scope: "advpls", key: "notificationlevel", value: "only errors" },
            { scope: "server", key: "usageInfo", value: "disabled" },
            { scope: "linter", key: "behavior", value: "disable" },
          ],
        },
      },
      180000
    );
    this.#send({ jsonrpc: "2.0", method: "initialized", params: {} });
    return res;
  }

  async close() {
    try {
      await this.request("shutdown", {}, 10000);
      this.#send({ jsonrpc: "2.0", method: "exit", params: {} });
    } catch {}
    setTimeout(() => {
      try {
        this.proc.kill();
      } catch {}
    }, 3000).unref();
  }
}

function validationParams(a) {
  return {
    validationInfo: {
      server: a.server,
      port: a.port,
      serverType: `totvs_server_${a.type}`,
    },
  };
}

async function connectAndAuth(ls, a) {
  let build = "";
  let secure = 0;
  if (!a.noValidate) {
    const v = await ls.request("$totvsserver/validation", validationParams(a));
    build = v.build || "";
    secure = v.secure ? 1 : 0;
    log(`[validate] build=${build} secure=${secure}`);
  }

  const conn = await ls.request("$totvsserver/connect", {
    connectionInfo: {
      connType: CONNT_DEBUGGER,
      serverName: a.serverName || "rpo-inspector",
      identification: a.serverId || "rpo-inspector",
      serverType: SERVER_TYPES[a.type] || 1,
      server: a.server,
      port: a.port,
      build: build || "AUTO",
      bSecure: secure,
      environment: a.env,
      autoReconnect: true,
    },
  });
  const token = conn.connectionToken || "";
  log(`[connect] token=${token ? "<ok>" : "<none>"} needAuthentication=${conn.needAuthentication}`);
  if (!token) throw new Error("connect no devolvio connectionToken");

  // 1) Reconnect con token guardado (mismo mecanismo de la extension)
  const saved = a.token || (a.serverId ? savedToken(a.serverId, a.env) : null);
  if (saved) {
    try {
      const rec = await ls.request("$totvsserver/reconnect", {
        reconnectInfo: {
          connectionToken: saved,
          serverName: a.serverName || "rpo-inspector",
          connType: CONNT_DEBUGGER,
        },
      });
      if (rec.connectionToken) {
        log(`[reconnect] OK user=${rec.user} env=${rec.environment}`);
        return rec.connectionToken;
      }
      log("[reconnect] sin token en respuesta; paso a autenticacion");
    } catch (e) {
      log(`[reconnect] fallo (${e.message}); paso a autenticacion`);
    }
  }

  // 2) Autenticacion con usuario+clave (proveida por el consultor)
  const user = a.user || process.env.TDSLS_USER || "";
  const password = a.password || process.env.TDSLS_PASSWORD || "";
  if (!(user && password)) {
    throw new Error(
      "Sin token reutilizable ni credenciales: el consultor debe correr con --user/--password o TDSLS_USER/TDSLS_PASSWORD, o conectar una vez en VS Code"
    );
  }
  const auth = await ls.request("$totvsserver/authentication", {
    authenticationInfo: {
      connectionToken: token,
      environment: a.env,
      user,
      password,
      encoding: "CP1252",
    },
  });
  if (!auth.connectionToken) throw new Error("authentication no devolvio token");
  log("[auth] OK");
  return auth.connectionToken;
}

function parseArgs(argv) {
  const a = {
    cmd: argv[0],
    name: "",
    server: "",
    port: 0,
    type: "protheus",
    env: "",
    serverId: "",
    serverName: "",
    noValidate: false,
    token: "",
    user: "",
    password: "",
    filter: "",
    includeTres: false,
  };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    switch (k) {
      case "--name": a.name = v; i++; break;
      case "--server": a.server = v; i++; break;
      case "--port": a.port = Number(v); i++; break;
      case "--type": a.type = v; i++; break;
      case "--env": a.env = v; i++; break;
      case "--server-id": a.serverId = v; i++; break;
      case "--server-name": a.serverName = v; i++; break;
      case "--token": a.token = v; i++; break;
      case "--user": a.user = v; i++; break;
      case "--password": a.password = v; i++; break;
      case "--filter": a.filter = v; i++; break;
      case "--no-validate": a.noValidate = true; break;
      case "--include-tres": a.includeTres = true; break;
      case "-v": case "--verbose": break; // ya procesado
      default:
        throw new Error(`argumento desconocido: ${k}`);
    }
  }
  return a;
}

function resolveByName(a) {
  if (!a.name) return;
  const s = serverByName(a.name);
  if (!s) throw new Error(`servidor '${a.name}' no encontrado en ${SERVERS_JSON}`);
  a.server = a.server || s.address;
  a.port = a.port || s.port;
  a.serverId = a.serverId || s.id || "";
  a.serverName = a.serverName || s.name || "";
  a.env = a.env || s.environment || (s.environments || [])[0] || "";
  if (s.type) a.type = s.type.replace("totvs_server_", "");
}

const USAGE = `uso: tds_ls_client.mjs <cmd> [opciones]
  validate   --name NAME | --server S --port P [--env E]
  connect    (idem + autenticacion)
  functions  (idem) [--filter TXT]
  objects    (idem) [--filter TXT] [--include-tres]
  rpoinfo    (idem)
auth: --server-id ID usa savedTokens[ID:ENV] de servers.json; o --token/--user/--password`;

async function main() {
  const argv = process.argv.slice(2).filter((x) => x !== "-v" && x !== "--verbose");
  const a = parseArgs(argv);
  resolveByName(a);
  if (!a.cmd || a.cmd === "help" || a.cmd === "--help") {
    console.log(USAGE);
    return;
  }
  if (!a.server || !a.port) throw new Error("indica --name (resuelve servers.json) o --server/--port");

  const ls = new LSClient();
  try {
    await ls.initialize();
    log("[initialize] totvsls listo");

    if (a.cmd === "validate") {
      console.log(JSON.stringify(await ls.request("$totvsserver/validation", validationParams(a)), null, 2));
    } else if (a.cmd === "connect") {
      const t = await connectAndAuth(ls, a);
      console.log(`token obtenido (${t.length} chars)`);
    } else if (a.cmd === "functions" || a.cmd === "objects") {
      const token = await connectAndAuth(ls, a);
      const res =
        a.cmd === "functions"
          ? await ls.request("$totvsserver/inspectorFunctions", {
              inspectorFunctionsInfo: { connectionToken: token, environment: a.env },
            }, 300000)
          : await ls.request("$totvsserver/inspectorObjects", {
              inspectorObjectsInfo: { connectionToken: token, environment: a.env, includeTres: a.includeTres },
            }, 300000);
      const items = res.functions || res.objects || [];
      const flt = a.filter.toUpperCase();
      const out = flt ? items.filter((i) => i.toUpperCase().includes(flt)) : items;
      log(`# ${out.length} items (de ${items.length})`);
      for (const i of out) console.log(i);
    } else if (a.cmd === "rpoinfo") {
      const token = await connectAndAuth(ls, a);
      const res = await ls.request("$totvsserver/rpoInfo", {
        rpoInfo: { connectionToken: token, environment: a.env },
      });
      console.log(JSON.stringify(res, null, 2));
    } else {
      throw new Error(`comando desconocido: ${a.cmd}`);
    }
  } finally {
    await ls.close();
  }
}

main().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
});
