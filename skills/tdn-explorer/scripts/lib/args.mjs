/**
 * Parseo de la linea de comandos.
 *
 * Comandos y banderas en ingles, mensajes en espanol. Una bandera que no se
 * reconoce es un error, no algo que ignorar: tragarsela en silencio hace que
 * el usuario crea que pidio algo que no pidio.
 */

import { TokenInArgvError } from './access.mjs';

const BOOLEANAS = {
  '--anon': 'anon',
  '--include-internal': 'includeInternal',
  '--brief': 'brief',
  '--code-only': 'codeOnly',
  '--all': 'all',
  '--urls': 'urls',
  '--help': 'help',
  '-h': 'help',
};

/** Banderas que apagan algo que por defecto esta encendido. */
const NEGATIVAS = { '--no-excerpt': 'excerpt' };

const CON_VALOR = {
  '--limit': ['limit', 'entero'],
  '-l': ['limit', 'entero'],
  '--start': ['start', 'entero'],
  '--depth': ['depth', 'entero'],
  '--days': ['days', 'entero'],
  '--max-requests': ['maxRequests', 'entero'],
  '--space': ['space', 'texto'],
  '-s': ['space', 'texto'],
  '--ext': ['ext', 'texto'],
  '--out': ['out', 'texto'],
  '--capture': ['capture', 'texto'],
  '--markdown': ['markdown', 'texto'],
  '--view': ['view', 'texto'],
  '--format': ['format', 'formato'],
};

const FORMATOS = new Set(['markdown', 'json']);
const TOKEN_FLAGS = ['--pat', '--token', '--bearer', '--auth'];

const POR_DEFECTO = { excerpt: true, format: 'markdown' };

export function parseArgs(argv) {
  const flags = { ...POR_DEFECTO };
  const positional = [];
  let soloPosicionales = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (soloPosicionales) { positional.push(arg); continue; }
    if (arg === '--') { soloPosicionales = true; continue; }

    if (!arg.startsWith('-') || arg === '-') { positional.push(arg); continue; }

    const tokenFlag = TOKEN_FLAGS.find((f) => arg === f || arg.startsWith(`${f}=`));
    if (tokenFlag) throw new TokenInArgvError(tokenFlag);

    const [nombre, valorPegado] = partir(arg);

    if (BOOLEANAS[nombre]) { flags[BOOLEANAS[nombre]] = true; continue; }
    if (NEGATIVAS[nombre]) { flags[NEGATIVAS[nombre]] = false; continue; }

    const definicion = CON_VALOR[nombre];
    if (!definicion) throw new ArgError(`Opción desconocida: ${nombre}`);

    const [clave, tipo] = definicion;
    const valor = valorPegado ?? argv[++i];
    if (valor === undefined) throw new ArgError(`${nombre} necesita un valor.`);
    flags[clave] = interpretar(nombre, tipo, valor);
  }

  return { command: positional.shift() ?? null, positional, flags };
}

export class ArgError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ArgError';
    this.code = 'BAD_ARGS';
  }
}

function partir(arg) {
  const igual = arg.indexOf('=');
  return igual === -1 ? [arg, undefined] : [arg.slice(0, igual), arg.slice(igual + 1)];
}

function interpretar(nombre, tipo, valor) {
  if (tipo === 'entero') {
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 0) {
      throw new ArgError(`${nombre} espera un entero no negativo, recibió: ${valor}`);
    }
    return n;
  }
  if (tipo === 'formato') {
    if (!FORMATOS.has(valor)) {
      throw new ArgError(`${nombre} solo admite ${[...FORMATOS].join(' o ')}, recibió: ${valor}`);
    }
    return valor;
  }
  return valor;
}
