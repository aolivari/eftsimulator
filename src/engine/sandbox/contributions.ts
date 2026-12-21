// Aportaciones mensuales periódicas del simulador con dinero ficticio (SBX-07).
//
// Funciones PURAS (sin React, sin red, sin reloj del sistema) que calculan los vencimientos
// mensuales entre la fecha de inicio de una cartera (`startedAt`) y una fecha de corte (`asOf`),
// generando operaciones `deposit` deterministas e idempotentes.
//
// REGLAS:
//  - El capital inicial en `startedAt` corresponde a `initial-deposit` (creado en SBX-09), no a
//    una aportación mensual. La primera aportación mensual vence exactamente 1 mes después de
//    `startedAt` (`monthIndex = 1`), la segunda a los 2 meses (`monthIndex = 2`), y así
//    sucesivamente mientras `dueAt <= asOf`.
//  - Aritmética de calendario en UTC anclada al día y hora de `startedAt`: si `startedAt` cae en
//    día 29, 30 o 31 y un mes destino tiene menos días (p. ej. febrero de 28 o 29 días, o abril
//    de 30), ese vencimiento se ajusta al último día de ese mes sin arrastrar el recorte a los
//    meses siguientes (31 ene → 28/29 feb → 31 mar → 30 abr → 31 may).
//  - Cada mes vencido recibe una clave de idempotencia determinista `contribution:YYYY-MM` y su
//    `executedAt` real igual a la fecha de vencimiento (`dueAt`), aunque la cartera lleve meses
//    sin abrirse.
//  - Si `monthlyContribution <= 0`, no se genera ninguna aportación.
import type { DepositOperation, EUR, IsoDateTime, LedgerOperation, SandboxPortfolio } from '../../types/sandbox.js';
import { roundEur } from './ledger.js';

/** Clave de idempotencia del ingreso inicial fijada en `sandbox_create_portfolio` (SBX-09). */
export const INITIAL_DEPOSIT_KEY = 'initial-deposit';

/** Prefijo de las claves de idempotencia de las aportaciones mensuales. */
export const CONTRIBUTION_KEY_PREFIX = 'contribution:';

/** Límite defensivo de meses (200 años) para rechazar fechas corruptas sin bucles largos. */
const MAX_SCHEDULE_MONTHS = 2400;

/** Tolerancia para ruido de coma flotante al comprobar importes con 2 decimales. */
const EUR_TOLERANCE = 1e-6;

export interface DueContribution {
  /** Índice de mes vencido desde `startedAt` (1 = primer aniversario mensual). */
  monthIndex: number;
  /** Periodo mensual en UTC (`YYYY-MM`). Biyección 1:1 con `monthIndex`. */
  period: string;
  /** Instante exacto del vencimiento en formato ISO 8601 UTC. */
  dueAt: IsoDateTime;
  /** Clave determinista (`contribution:YYYY-MM`). */
  idempotencyKey: string;
}

export interface ContributionScheduleInput {
  /** Fecha de inicio efectiva de la cartera (ISO 8601). */
  startedAt: IsoDateTime;
  /** Fecha hasta la que se evalúan los vencimientos, inclusiva (ISO 8601). */
  asOf: IsoDateTime;
}

export interface PlanContributionsInput extends ContributionScheduleInput {
  portfolioId: string;
  /** Importe mensual ficticio en EUR; si es `<= 0`, no genera operaciones. */
  monthlyContribution: EUR;
  /** Operaciones ya registradas en el libro: las claves ya presentes se omiten. */
  existingOperations?: readonly LedgerOperation[];
}

export interface ContributionPlan {
  /** Nuevas operaciones `deposit` ordenadas cronológicamente, listas para `appendOperation`. */
  operations: DepositOperation[];
  /** Claves `contribution:YYYY-MM` vencidas que ya estaban en `existingOperations`. */
  skippedKeys: string[];
  /** Total de meses vencidos en `(startedAt, asOf]` (`operations.length + skippedKeys.length`). */
  dueCount: number;
}

function parseIsoMs(value: IsoDateTime, label: string): number {
  if (typeof value !== 'string') {
    throw new Error(`contributions: ${label} no es una fecha válida.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`contributions: ${label} no es una fecha ISO válida (${value}).`);
  }
  return ms;
}

/** Número de días de un mes UTC (`monthZeroBased` de 0 = enero a 11 = diciembre). */
function daysInUtcMonth(year: number, monthZeroBased: number): number {
  return new Date(Date.UTC(year, monthZeroBased + 1, 0)).getUTCDate();
}

/** Formatea `YYYY-MM` en UTC a partir de año y mes base 0. */
function formatUtcPeriod(year: number, monthZeroBased: number): string {
  const yyyy = String(year).padStart(4, '0');
  const mm = String(monthZeroBased + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

/** Periodo `YYYY-MM` en UTC correspondiente a una fecha ISO 8601. */
export function contributionPeriod(isoDate: IsoDateTime): string {
  const d = new Date(parseIsoMs(isoDate, 'fecha'));
  return formatUtcPeriod(d.getUTCFullYear(), d.getUTCMonth());
}

/** Clave de idempotencia determinista de la aportación mensual de un periodo `YYYY-MM`. */
export function contributionIdempotencyKey(period: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new Error(`contributions: periodo mensual no válido (${period}); se esperaba YYYY-MM.`);
  }
  return `${CONTRIBUTION_KEY_PREFIX}${period}`;
}

/**
 * Calcula en UTC la fecha de vencimiento del mes `monthIndex` (`>= 1`) desde `startedAt`.
 * Respeta año bisiesto y fin de mes anclando siempre al día de `startedAt`.
 */
export function contributionDueDate(startedAt: IsoDateTime, monthIndex: number): IsoDateTime {
  if (!Number.isInteger(monthIndex) || monthIndex < 1) {
    throw new Error(`contributions: el índice de mes debe ser un entero >= 1 (recibido: ${String(monthIndex)}).`);
  }
  const start = new Date(parseIsoMs(startedAt, 'startedAt'));
  const totalMonths = start.getUTCFullYear() * 12 + start.getUTCMonth() + monthIndex;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12;
  const clampedDay = Math.min(start.getUTCDate(), daysInUtcMonth(targetYear, targetMonth));

  const dueMs = Date.UTC(
    targetYear,
    targetMonth,
    clampedDay,
    start.getUTCHours(),
    start.getUTCMinutes(),
    start.getUTCSeconds(),
    start.getUTCMilliseconds(),
  );
  return new Date(dueMs).toISOString();
}

/**
 * Resuelve la fecha de inicio efectiva de una cartera:
 * 1. `executedAt` del ingreso inicial (`idempotencyKey === 'initial-deposit'`) si existe (cubre
 *    tanto el sandbox como la fecha simulada de la máquina del tiempo en `sandbox_create_portfolio`).
 * 2. Si no hay `initial-deposit` (p. ej. capital inicial 0) pero hay operaciones, la menor `executedAt`
 *    de un ingreso o `portfolio.createdAt` si es anterior.
 * 3. `portfolio.createdAt` normalizado a ISO UTC.
 */
export function resolvePortfolioStartedAt(
  portfolio: Pick<SandboxPortfolio, 'createdAt'>,
  operations: readonly LedgerOperation[] = [],
): IsoDateTime {
  const initialOp = operations.find((op) => op.idempotencyKey === INITIAL_DEPOSIT_KEY);
  if (initialOp) {
    return new Date(parseIsoMs(initialOp.executedAt, 'initial-deposit.executedAt')).toISOString();
  }
  return new Date(parseIsoMs(portfolio.createdAt, 'portfolio.createdAt')).toISOString();
}

/**
 * Devuelve todos los vencimientos mensuales comprendidos en `(startedAt, asOf]`, en orden
 * cronológico estricto. Si `asOf` es anterior al primer aniversario mensual, devuelve `[]`.
 */
export function dueContributionSchedule(input: ContributionScheduleInput): DueContribution[] {
  const startMs = parseIsoMs(input.startedAt, 'startedAt');
  const asOfMs = parseIsoMs(input.asOf, 'asOf');
  if (asOfMs <= startMs) return [];

  const start = new Date(startMs);
  const end = new Date(asOfMs);
  const approxMonths = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth());
  if (approxMonths > MAX_SCHEDULE_MONTHS) {
    throw new Error(`contributions: el rango entre ${input.startedAt} y ${input.asOf} supera el límite permitido.`);
  }

  const normalizedStart = start.toISOString();
  const schedule: DueContribution[] = [];

  for (let monthIndex = 1; monthIndex <= approxMonths + 1; monthIndex++) {
    const dueAt = contributionDueDate(normalizedStart, monthIndex);
    if (Date.parse(dueAt) > asOfMs) break;
    const period = contributionPeriod(dueAt);
    schedule.push({
      monthIndex,
      period,
      dueAt,
      idempotencyKey: contributionIdempotencyKey(period),
    });
  }

  return schedule;
}

/**
 * Planifica las operaciones `deposit` de aportaciones mensuales vencidas entre `startedAt` y `asOf`.
 *
 * - Si `monthlyContribution <= 0`, devuelve `{ operations: [], skippedKeys: [], dueCount: 0 }`.
 * - Es idempotente: omite cualquier vencimiento cuya `idempotencyKey` ya figure en `existingOperations`.
 * - Cada operación lleva `executedAt` en su fecha real de vencimiento (no en `asOf`).
 */
export function planContributions(input: PlanContributionsInput): ContributionPlan {
  const { portfolioId, startedAt, asOf, monthlyContribution, existingOperations = [] } = input;

  if (typeof portfolioId !== 'string' || portfolioId.trim() === '') {
    throw new Error('contributions: falta portfolioId.');
  }
  if (typeof monthlyContribution !== 'number' || !Number.isFinite(monthlyContribution)) {
    throw new Error(`contributions: la aportación mensual no es un número válido (${String(monthlyContribution)}).`);
  }

  // Valida siempre las fechas aunque monthlyContribution <= 0 para detectar entradas corruptas.
  parseIsoMs(startedAt, 'startedAt');
  parseIsoMs(asOf, 'asOf');

  if (monthlyContribution <= 0) {
    return { operations: [], skippedKeys: [], dueCount: 0 };
  }

  const amount = roundEur(monthlyContribution);
  if (Math.abs(monthlyContribution - amount) > EUR_TOLERANCE || amount <= 0) {
    throw new Error(
      `contributions: la aportación mensual debe expresarse en euros con como máximo 2 decimales (recibido: ${monthlyContribution}).`,
    );
  }

  const dueList = dueContributionSchedule({ startedAt, asOf });
  const existingKeys = new Set(existingOperations.map((op) => op.idempotencyKey));

  const operations: DepositOperation[] = [];
  const skippedKeys: string[] = [];

  for (const due of dueList) {
    if (existingKeys.has(due.idempotencyKey)) {
      skippedKeys.push(due.idempotencyKey);
      continue;
    }
    operations.push({
      id: due.idempotencyKey,
      portfolioId,
      executedAt: due.dueAt,
      idempotencyKey: due.idempotencyKey,
      type: 'deposit',
      amount,
    });
  }

  return {
    operations,
    skippedKeys,
    dueCount: dueList.length,
  };
}
