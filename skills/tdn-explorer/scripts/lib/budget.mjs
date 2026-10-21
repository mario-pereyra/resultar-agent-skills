/**
 * Presupuesto de peticiones por invocacion.
 *
 * Regla innegociable del proyecto: nunca truncar en silencio. Alcanzar el tope
 * no recorta el resultado, lo aborta diciendo exactamente que quedo sin pedir.
 */

import { TdnError } from './errors.mjs';

export class BudgetExceededError extends TdnError {
  constructor({ limit, spent, pending }) {
    super(
      `Presupuesto de peticiones agotado: ${spent}/${limit}.\n` +
      `Quedó sin pedir: ${pending}\n` +
      `El resultado está incompleto y por eso se aborta en vez de entregarse recortado.\n` +
      `Sube el tope con --max-requests si de verdad quieres pagar el recorrido completo.`,
      { code: 'BUDGET_EXCEEDED', retryable: false, limit, spent, pending },
    );
  }
}

export function createBudget(limit = Infinity) {
  let spent = 0;
  return {
    /** Reserva una peticion o aborta. `pending` describe lo que se iba a pedir. */
    charge(pending) {
      if (spent >= limit) throw new BudgetExceededError({ limit, spent, pending });
      spent += 1;
    },
    get spent() { return spent; },
    get limit() { return limit; },
  };
}
