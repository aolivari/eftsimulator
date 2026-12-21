// Comisiones del bróker en el simulador con dinero ficticio (SBX-04).
//
// Funciones PURAS que aplican las reglas de `BROKER_CONFIGS` (src/data/brokers.ts) a las operaciones
// del sandbox: comisión de una orden manual de compra o venta y custodia por trimestre natural.
// No modifica `brokers.ts` ni `simulation.ts`, así que `runSimulation` no cambia.
//
// Convenciones: importes en euros redondeados al céntimo; trimestres naturales en UTC.
import { BROKER_CONFIGS } from '../../data/brokers.js';
import type { BrokerRule, EUR, LedgerOperation } from '../../types/index.js';

export type OrderSide = 'buy' | 'sell';

/** Comisión fija de una orden manual en Trade Republic (el plan de ahorro programado es gratis). */
export const TRADE_REPUBLIC_MANUAL_ORDER_FEE: EUR = 1;

export interface OrderFeeOptions {
  /**
   * Solo ING y solo en compras: el ETF está en la lista de ETF sin comisión de compra.
   * Las ventas nunca son promocionales.
   */
  isPromoEligible?: boolean;
}

function roundCents(value: number): EUR {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Devuelve las reglas del bróker o lanza un error en español si el id no existe. */
export function getBrokerRule(brokerId: string): BrokerRule {
  const rule = BROKER_CONFIGS.find((b) => b.id === brokerId);
  if (!rule) throw new Error(`Bróker desconocido: ${brokerId}`);
  return rule;
}

/**
 * Comisión de una orden manual (compra o venta) de importe bruto `amount`.
 * - ING: 3 € + 0,1 %; 0 € en compras de ETF promocionados. La venta siempre paga.
 * - MyInvestor: 0,12 % en compra y en venta.
 * - Trade Republic: 1 € por orden manual.
 * - Banca tradicional: 12 € por operación.
 */
export function calculateOrderFee(
  brokerId: string,
  side: OrderSide,
  amount: EUR,
  options: OrderFeeOptions = {},
): EUR {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('El importe de la orden debe ser mayor que 0');
  }
  const rule = getBrokerRule(brokerId);
  if (brokerId === 'traderepublic') return TRADE_REPUBLIC_MANUAL_ORDER_FEE;
  const isPromo = side === 'buy' && options.isPromoEligible === true;
  return roundCents(rule.calculateBuyFee(amount, isPromo));
}

// ─── Trimestres naturales ────────────────────────────────────────────────

export interface CalendarQuarter {
  year: number;
  /** 1 a 4 (T1 = enero-marzo). */
  quarter: 1 | 2 | 3 | 4;
  /** Inicio inclusivo, ISO UTC. */
  start: string;
  /** Fin exclusivo (inicio del trimestre siguiente), ISO UTC. */
  end: string;
}

/** Trimestre natural (UTC) que contiene la fecha ISO dada. */
export function calendarQuarterOf(isoDate: string): CalendarQuarter {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) throw new Error(`Fecha no válida: ${isoDate}`);
  return calendarQuarter(d.getUTCFullYear(), (Math.floor(d.getUTCMonth() / 3) + 1) as 1 | 2 | 3 | 4);
}

export function calendarQuarter(year: number, quarter: 1 | 2 | 3 | 4): CalendarQuarter {
  const start = new Date(Date.UTC(year, (quarter - 1) * 3, 1));
  const end = new Date(Date.UTC(year, quarter * 3, 1));
  return { year, quarter, start: start.toISOString(), end: end.toISOString() };
}

/** Trimestre natural inmediatamente anterior. */
export function previousQuarter(q: CalendarQuarter): CalendarQuarter {
  return q.quarter === 1 ? calendarQuarter(q.year - 1, 4) : calendarQuarter(q.year, (q.quarter - 1) as 1 | 2 | 3);
}

/** `true` si la fecha cae dentro del trimestre (inicio incluido, fin excluido). */
export function isInQuarter(isoDate: string, q: CalendarQuarter): boolean {
  const t = new Date(isoDate).getTime();
  return t >= new Date(q.start).getTime() && t < new Date(q.end).getTime();
}

/**
 * Condición de actividad de ING: al menos una compra o venta (no cuentan ingresos, dividendos,
 * comisiones ni custodia) ejecutada dentro del trimestre natural.
 */
export function operatedInQuarter(operations: readonly LedgerOperation[], q: CalendarQuarter): boolean {
  return operations.some((op) => (op.type === 'buy' || op.type === 'sell') && isInQuarter(op.executedAt, q));
}

// ─── Custodia ────────────────────────────────────────────────────────────

export interface CustodyInput {
  brokerId: string;
  quarter: CalendarQuarter;
  /** Operaciones de la cartera (se mira cuáles caen en el trimestre). */
  operations: readonly LedgerOperation[];
  /** Valor de la cartera a cierre de trimestre (posiciones + efectivo, como en `runSimulation`). */
  portfolioValue: EUR;
  /** ETF distintos con participaciones a cierre de trimestre. */
  etfCount: number;
}

/**
 * Custodia de un trimestre natural. ING Plan Activo no cobra si operó en el trimestre; si no operó
 * paga 4,84 € por ETF. La banca tradicional cobra el 0,20 % anual (mínimo 5 €) entre 4.
 * Una cartera sin ETF no paga custodia por ETF.
 */
export function calculateCustodyForQuarter(input: CustodyInput): EUR {
  const { brokerId, quarter, operations, portfolioValue, etfCount } = input;
  if (!Number.isFinite(portfolioValue) || portfolioValue < 0) throw new Error('Valor de cartera no válido');
  if (!Number.isInteger(etfCount) || etfCount < 0) throw new Error('Número de ETF no válido');
  const rule = getBrokerRule(brokerId);
  // `ing_inactive` modela el escenario sin actividad: nunca cumple la condición.
  const operated = brokerId === 'ing_inactive' ? false : operatedInQuarter(operations, quarter);
  return roundCents(rule.calculateCustodyFee({ portfolioValue, operatedInQuarter: operated, etfCount }));
}

export interface CustodyCharge {
  /** Importe que se puede cobrar ahora sin dejar el efectivo en negativo. */
  charge: EUR;
  /** Parte que no cabe en el efectivo y queda aplazada al siguiente cobro. */
  deferred: EUR;
}

/**
 * El libro no admite efectivo negativo (SBX-03): cobra como máximo el efectivo disponible y
 * devuelve el resto como aplazado, para que el llamador lo sume al siguiente trimestre.
 */
export function limitCustodyToCash(amount: EUR, cash: EUR): CustodyCharge {
  const available = Math.max(0, cash);
  const charge = roundCents(Math.min(amount, available));
  return { charge, deferred: roundCents(amount - charge) };
}
