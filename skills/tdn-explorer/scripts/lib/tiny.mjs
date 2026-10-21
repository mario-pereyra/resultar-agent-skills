// Enlaces cortos de Confluence (`/x/<código>`): el código es el pageId en
// little-endian, en base64 con el alfabeto de URL de Confluence y sin relleno.
// Una sola implementación para la CLI y el MCP.

/**
 * Decodifica el código de un `/x/<código>` a su pageId (cadena decimal), o
 * null si no es un código válido. No hace peticiones.
 */
export function decodeTinyId(codigo) {
  if (!/^[A-Za-z0-9_-]+$/.test(codigo ?? '')) return null;
  // Mapeo de Confluence: `-` es `/` y `_` es `+` (al revés que base64url).
  let base64 = codigo.replace(/-/g, '/').replace(/_/g, '+');
  base64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, 'A');
  const bytes = Buffer.from(base64, 'base64');
  let id = 0n;
  for (let i = 0; i < bytes.length; i += 1) id |= BigInt(bytes[i]) << BigInt(i * 8);
  return id.toString();
}

/** El pageId de una URL con `/x/<código>`, o null si no tiene esa forma. */
export function tinyIdFromUrl(url) {
  const m = /\/x\/([A-Za-z0-9_-]+)/.exec(url);
  return m ? decodeTinyId(m[1]) : null;
}
