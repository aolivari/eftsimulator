// Impuestos estimados sobre plusvalías y dividendos del simulador con dinero ficticio (SBX-05).
//
// Funciones PURAS (sin React, sin red, sin fecha del sistema) que estiman el IRPF del ahorro en
// España que generarían las ventas y los dividendos registrados en el libro de operaciones.
//
// Es una PROVISIÓN ESTIMADA: resta del valor neto de la cartera, nunca del efectivo (decisión de la
// épica). Es una estimación SIMPLIFICADA, no una liquidación ni asesoramiento fiscal:
//  - Coste fiscal por lotes FIFO (art. 37.2 LIRPF): las participaciones vendidas son las más
//    antiguas. El valor de adquisición incluye la comisión de compra proporcional del lote; el de
//    transmisión descuenta la comisión de venta.
//  - Imputación por año natural en hora de Madrid. Dentro de cada año, las pérdidas compensan las
//    ganancias de las ventas (art. 49.1.b LIRPF) y, si queda saldo negativo, los dividendos hasta el
//    25 % de su importe. Lo que no se compensa en el año NO se arrastra a los cuatro años siguientes.
//  - Dividendos por su importe bruto; la custodia se descuenta como gasto de administración y
//    depósito (art. 26.1.a LIRPF) solo hasta el importe de los dividendos del mismo año. La retención
//    del 19 % ya practicada se resta de la cuota; si la supera, el exceso no suma al valor neto.
//  - Escala única del ahorro vigente (`SAVINGS_TAX_BRACKETS`) para todos los años, también los de la
//    máquina del tiempo. Sin la regla antiaplicación de los dos meses (art. 33.5.f LIRPF), sin otras
//    rentas del contribuyente, sin mínimos personales ni particularidades autonómicas.
//
// Unidades: importes en euros con 2 decimales (internamente en céntimos enteros); tipos como fracción.
import type {
  EUR,
  FifoLot,
  LedgerOperation,
  RealizedGain,
  RealizedLotPart,
  SavingsTaxBracket,
  TaxEstimate,
  TaxYearSummary,
} from '../../types/sandbox.js';
import { consumeFifo, deriveLedgerState, orderAmount, roundEur } from './ledger.js';
import type { ApplyOptions, DeriveRejection } from './ledger.js';

// ─── Parámetros fiscales ─────────────────────────────────────────────────────

/**
 * Escala de gravamen de la base liquidable del ahorro (estatal + autonómica) desde el 1-1-2025.
 * Tipos combinados: 19 % hasta 6.000 €, 21 % hasta 50.000 €, 23 % hasta 200.000 €, 27 % hasta
 * 300.000 € y 30 % desde 300.000 € (cuotas acumuladas: 1.140, 10.380, 44.880 y 71.880 €).
 *
 * Fuente oficial verificada el 2026-12-21:
 *  - AEAT, Manual práctico de Renta 2025, "Gravamen de la base liquidable del ahorro":
 *    https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c15-calculo-impuesto-determinacion-cuotas-integras/gravamen-aplicable-contribuyentes-irpf-residentes-extranjero/gravamen-base-liquidable-ahorro.html
 *  - Escala estatal (9,5 / 10,5 / 11,5 / 13,5 / 15 %), arts. 66 y 76 de la Ley 35/2006 del IRPF:
 *    https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c15-calculo-impuesto-determinacion-cuotas-integras/gravamen-base-liquidable-ahorro/gravamen-estatal.html
 *
 * ÚNICO sitio donde viven los tramos. Si la ley cambia, se actualiza aquí con su nueva fuente.
 */
export const SAVINGS_TAX_BRACKETS: readonly SavingsTaxBracket[] = [
  { upTo: 6_000, rate: 0.19 },
  { upTo: 50_000, rate: 0.21 },
  { upTo: 200_000, rate: 0.23 },
  { upTo: 300_000, rate: 0.27 },
  { upTo: Infinity, rate: 0.3 },
];

/** Límite de compensación cruzada entre ganancias y rendimientos del ahorro (art. 49 LIRPF): 25 %. */
export const CROSS_COMPENSATION_LIMIT = 0.25;

/** Zona horaria que decide el año natural de cada operación. */
export const TAX_TIME_ZONE = 'Europe/Madrid';

/** Texto para la interfaz: deja claro que es una estimación simplificada. */
export const TAX_ESTIMATE_NOTE =
  'Impuestos estimados: cálculo simplificado del IRPF del ahorro (lotes FIFO, escala estatal y autonómica vigente, ' +
  'compensación de pérdidas solo dentro del mismo año). Es una provisión educativa sobre dinero ficticio que resta del valor neto, no del efectivo. ' +
  'No es una liquidación oficial, no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).';

// ─── Utilidades ──────────────────────────────────────────────────────────────

const toCents = (value: number): number => Math.round(value * 100);
const fromCents = (cents: number): EUR => cents / 100;

const YEAR_FORMAT = new Intl.DateTimeFormat('en-US', { timeZone: TAX_TIME_ZONE, year: 'numeric' });

/** Año natural (hora de Madrid) de una fecha ISO. Lanza un error si la fecha no es válida. */
export function taxYear(isoDate: string): number {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) throw new Error(`taxYear: fecha no válida (${isoDate}).`);
  return Number(YEAR_FORMAT.format(date));
}

/** Cuota en céntimos de una base en céntimos según la escala del ahorro. */
function savingsTaxCents(baseCents: number): number {
  if (baseCents <= 0) return 0;
  let lower = 0;
  let tax = 0;
  for (const bracket of SAVINGS_TAX_BRACKETS) {
    const upper = bracket.upTo === Infinity ? Infinity : toCents(bracket.upTo);
    const portion = Math.min(baseCents, upper) - lower;
    if (portion <= 0) break;
    tax += portion * bracket.rate;
    lower = upper;
  }
  return Math.round(tax);
}

/** Cuota estimada de una base liquidable del ahorro en euros (escala `SAVINGS_TAX_BRACKETS`). */
export function savingsTax(base: EUR): EUR {
  return fromCents(savingsTaxCents(toCents(base)));
}

/** Coste fiscal de una parte de lote: participaciones × precio (al céntimo) + comisión. */
function lotPartCostCents(lot: FifoLot): number {
  return toCents(orderAmount(lot.shares, lot.price)) + toCents(lot.fee);
}

// ─── Cálculo ─────────────────────────────────────────────────────────────────

interface YearAccumulator {
  gainsCents: number;
  lossesCents: number;
  dividendsCents: number;
  withholdingsCents: number;
  custodyCents: number;
}

function emptyYear(): YearAccumulator {
  return { gainsCents: 0, lossesCents: 0, dividendsCents: 0, withholdingsCents: 0, custodyCents: 0 };
}

function summarizeYear(year: number, acc: YearAccumulator): TaxYearSummary {
  let netGainsCents = acc.gainsCents - acc.lossesCents;
  const custodyDeductedCents = Math.min(acc.custodyCents, acc.dividendsCents);
  let capitalIncomeCents = acc.dividendsCents - custodyDeductedCents;

  // Saldo negativo de ganancias y pérdidas: compensa dividendos hasta el 25 %; el resto se pierde.
  let offsetCents = 0;
  let uncompensatedCents = 0;
  if (netGainsCents < 0) {
    offsetCents = Math.min(-netGainsCents, Math.floor(capitalIncomeCents * CROSS_COMPENSATION_LIMIT));
    uncompensatedCents = -netGainsCents - offsetCents;
  }
  const reportedNetGains = netGainsCents;
  const reportedCapitalIncome = capitalIncomeCents;
  capitalIncomeCents -= offsetCents;
  netGainsCents = Math.max(0, netGainsCents);

  const taxableBaseCents = netGainsCents + capitalIncomeCents;
  const taxCents = savingsTaxCents(taxableBaseCents);
  const provisionCents = Math.max(0, taxCents - acc.withholdingsCents);
  const excessCents = Math.max(0, acc.withholdingsCents - taxCents);

  return {
    year,
    gains: fromCents(acc.gainsCents),
    losses: fromCents(acc.lossesCents),
    netGains: fromCents(reportedNetGains),
    dividendsGross: fromCents(acc.dividendsCents),
    custodyDeducted: fromCents(custodyDeductedCents),
    capitalIncome: fromCents(reportedCapitalIncome),
    lossesOffsetAgainstIncome: fromCents(offsetCents),
    uncompensatedLosses: fromCents(uncompensatedCents),
    taxableBase: fromCents(taxableBaseCents),
    tax: fromCents(taxCents),
    withholdings: fromCents(acc.withholdingsCents),
    provision: fromCents(provisionCents),
    excessWithholdings: fromCents(excessCents),
  };
}

export type TaxEstimateResult = { ok: true; estimate: TaxEstimate } | DeriveRejection;

/**
 * Estima los impuestos del ahorro de un libro de operaciones (en orden de alta).
 * Primero valida el libro con `deriveLedgerState`: si alguna operación es inválida, devuelve ese
 * mismo rechazo en lugar de estimar sobre datos incoherentes.
 */
export function estimateTaxes(operations: readonly LedgerOperation[], options: ApplyOptions = {}): TaxEstimateResult {
  const derived = deriveLedgerState(operations, options);
  if (!derived.ok) return derived;

  const lotsByTicker = new Map<string, FifoLot[]>();
  const years = new Map<number, YearAccumulator>();
  const realized: RealizedGain[] = [];
  const yearOf = (iso: string): YearAccumulator => {
    const year = taxYear(iso);
    let acc = years.get(year);
    if (!acc) {
      acc = emptyYear();
      years.set(year, acc);
    }
    return acc;
  };

  for (const op of operations) {
    switch (op.type) {
      case 'buy': {
        const lots = lotsByTicker.get(op.ticker) ?? [];
        lots.push({
          operationId: op.id,
          ticker: op.ticker,
          acquiredAt: op.executedAt,
          shares: op.shares,
          price: op.price,
          fee: op.fee,
        });
        lotsByTicker.set(op.ticker, lots);
        break;
      }
      case 'sell': {
        const { consumed, remaining } = consumeFifo(lotsByTicker.get(op.ticker) ?? [], op.shares);
        lotsByTicker.set(op.ticker, remaining);
        const lots: RealizedLotPart[] = consumed.map((lot) => ({
          buyOperationId: lot.operationId,
          acquiredAt: lot.acquiredAt,
          shares: lot.shares,
          acquisitionCost: fromCents(lotPartCostCents(lot)),
        }));
        const acquisitionCents = consumed.reduce((sum, lot) => sum + lotPartCostCents(lot), 0);
        const transmissionCents = toCents(op.amount) - toCents(op.fee);
        const gainCents = transmissionCents - acquisitionCents;
        const acc = yearOf(op.executedAt);
        if (gainCents >= 0) acc.gainsCents += gainCents;
        else acc.lossesCents += -gainCents;
        realized.push({
          operationId: op.id,
          ticker: op.ticker,
          soldAt: op.executedAt,
          year: taxYear(op.executedAt),
          shares: op.shares,
          transmissionValue: fromCents(transmissionCents),
          acquisitionCost: fromCents(acquisitionCents),
          gain: fromCents(gainCents),
          lots,
        });
        break;
      }
      case 'dividend': {
        const acc = yearOf(op.executedAt);
        acc.dividendsCents += toCents(op.amount);
        acc.withholdingsCents += toCents(op.amount) - toCents(op.netAmount);
        break;
      }
      case 'custody': {
        yearOf(op.executedAt).custodyCents += toCents(op.amount);
        break;
      }
      default:
        // `deposit` y `fee` suelta no tienen efecto fiscal en esta estimación.
        break;
    }
  }

  const summaries = [...years.entries()].sort(([a], [b]) => a - b).map(([year, acc]) => summarizeYear(year, acc));
  const sum = (pick: (y: TaxYearSummary) => number): EUR =>
    fromCents(summaries.reduce((total, y) => total + toCents(pick(y)), 0));

  return {
    ok: true,
    estimate: {
      realized,
      years: summaries,
      totalTax: sum((y) => y.tax),
      totalWithholdings: sum((y) => y.withholdings),
      provision: sum((y) => y.provision),
    },
  };
}

/** Valor neto de la cartera tras la provisión de impuestos estimados (el efectivo no cambia). */
export function netValueAfterTaxes(totalValue: EUR, estimate: Pick<TaxEstimate, 'provision'>): EUR {
  return roundEur(totalValue - estimate.provision);
}
