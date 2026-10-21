/**
 * Arranque de una invocacion de la skill.
 *
 * Resuelve el modo de acceso, confirma la identidad si hay credencial y
 * entrega el cliente ya configurado. Es el unico punto donde se decide con
 * quien habla la skill, y el unico que lee `TDN_PAT`.
 */

import { createFetchTransport } from './http.mjs';
import { createClient } from './client.mjs';
import { resolveAccessMode, verifyIdentity, createIdentity } from './access.mjs';
import { budgetFor } from './budgets.mjs';
import { createBudget } from './budget.mjs';

/** `--max-requests 40` y `--max-requests=40`, ambas formas. */
function overrideDePresupuesto(argv) {
  const i = argv.indexOf('--max-requests');
  if (i !== -1) return argv[i + 1];
  const inline = argv.find((a) => a.startsWith('--max-requests='));
  return inline ? inline.slice('--max-requests='.length) : undefined;
}

export async function openSession({
  env = process.env,
  argv = process.argv.slice(2),
  transport = createFetchTransport(),
  command = null,
  warn = undefined,
  ...opcionesDelCliente
} = {}) {
  // Antes de tocar la red: un token en argv se rechaza, no se usa.
  const acceso = resolveAccessMode({ env, argv });

  const tope = opcionesDelCliente.budget
    ?? budgetFor(command, { override: overrideDePresupuesto(argv) });

  // Un solo presupuesto y una sola cache para los dos clientes: si cada uno
  // llevara el suyo, el tope por comando dejaria de significar nada.
  const budget = createBudget(tope);
  const cache = opcionesDelCliente.cache ?? new Map();
  const comun = { transport, ...opcionesDelCliente, budget, cache };

  const identity = createIdentity(acceso);
  const client = createClient({ ...comun, identity });

  /**
   * Cliente sin credencial, para preguntarle a TDN que ve un anonimo. Es la
   * unica forma de saber si una pagina es publica: TDN no lo dice de otro modo.
   */
  const anon = createClient({ ...comun, identity: createIdentity({ mode: 'anon' }) });

  const quienSoy = await verifyIdentity(client, { identity, ...(warn ? { warn } : {}) });

  return {
    client,
    anon,
    get mode() { return identity.mode; },
    get username() { return identity.username; },
    degraded: quienSoy.degraded,
    /** Cabecera que cada comando declara. Nunca contiene la credencial. */
    banner() {
      if (identity.mode === 'pat') return `modo autenticado (${identity.username})`;
      if (quienSoy.degraded) return 'modo anónimo (degradado: TDN no reconoció TDN_PAT)';
      return 'modo anónimo';
    },
  };
}
