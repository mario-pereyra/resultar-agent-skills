#!/usr/bin/env node
/**
 * tdn — explorador de TOTVS Developer Network.
 *
 * Solo Node, sin dependencias. Toda la logica vive en `lib/`; esto es la
 * cascara: ejecuta, imprime y traduce el fallo a un codigo de salida.
 *
 *   node tdn.mjs search "DBSeek" -s tec
 *   node tdn.mjs get 6063453
 */

import { ejecutar } from './lib/comandos.mjs';

/** Codigo de salida por tipo de fallo, para que un script pueda distinguirlos. */
const SALIDA = {
  BAD_ARGS: 2,
  TOKEN_IN_ARGV: 2,
  NOT_FOUND: 3,
  RESTRICTED: 4,
  FORBIDDEN_ROUTE: 5,
  WAF_BLOCKED: 5,
  BUDGET_EXCEEDED: 6,
  PAGINATION_TRUNCATED: 6,
  UPSTREAM_UNAVAILABLE: 7,
  NETWORK_ERROR: 7,
};

try {
  const salida = await ejecutar(process.argv.slice(2));
  process.stdout.write(`${salida}\n`);
} catch (error) {
  // El mensaje ya explica que pasó y qué hacer: la taxonomía de errores se
  // escribió para leerse, no para depurarse con una traza.
  process.stderr.write(`${error.message}\n`);
  if (!error.code) process.stderr.write(`${error.stack}\n`);
  process.exitCode = SALIDA[error.code] ?? 1;
}
