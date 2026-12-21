// Tipos y contratos del libro de operaciones del simulador con dinero ficticio (épica simulador-sandbox).
//
// CONVENCIONES NUMÉRICAS (obligatorias para motor, API e interfaz):
//  - Importes en euros (`EUR`): número con 2 decimales. Se redondean al céntimo en cada operación.
//  - Participaciones (`Shares`): fraccionadas, con 4 decimales.
//  - Precios (`price`): euros por participación; se guardan tal cual los fija el servidor (hasta 4 decimales).
//  - Los pesos y porcentajes NO se usan aquí; las tasas (p. ej. retención) son fracciones: 0.19 = 19 %.
//
// FUENTE DE VERDAD: solo las operaciones (`LedgerOperation[]`). El efectivo, las posiciones y los lotes
// (`LedgerState`) se DERIVAN siempre de ellas y nunca se guardan como dato original.
import type { AssetClass, DividendPolicy } from './simulation';

/** Importe en euros con 2 decimales. */
export type EUR = number;
/** Participaciones con 4 decimales. */
export type Shares = number;
/** Fecha y hora ISO 8601 (UTC), p. ej. `2026-03-12T10:15:00.000Z`. */
export type IsoDateTime = string;

/** Decimales de los importes en euros. */
export const EUR_DECIMALS = 2;
/** Decimales de las participaciones. */
export const SHARES_DECIMALS = 4;

export type PortfolioMode = 'sandbox' | 'campaign_history' | 'campaign_live';
export type PortfolioStatus = 'active' | 'finished' | 'archived';

export interface SandboxPortfolio {
  id: string;
  /** Dueño; lo fija el servidor a partir del token, nunca la petición. */
  userId: string;
  mode: PortfolioMode;
  /** Id de bróker de `BROKER_CONFIGS` (p. ej. `traderepublic`). */
  brokerId: string;
  /** Capital inicial ficticio (se registra además como operación `deposit`). */
  initialCapital: EUR;
  /** Aportación mensual ficticia; 0 si no hay. */
  monthlyContribution: EUR;
  /** Nivel de campaña; `null` en el sandbox. */
  level: string | null;
  /** Mes simulado en la máquina del tiempo (1 = primer mes); `null` fuera de ella. */
  simulatedMonth: number | null;
  status: PortfolioStatus;
  createdAt: IsoDateTime;
}

export type OperationType = 'deposit' | 'buy' | 'sell' | 'fee' | 'custody' | 'dividend';

/** Campos comunes de toda operación. Las operaciones son inmutables y solo se añaden. */
interface OperationBase {
  id: string;
  portfolioId: string;
  /** Fecha real de la operación (en el devengo, la fecha vencida, no la de apertura). */
  executedAt: IsoDateTime;
  /** Clave de idempotencia: repetir la misma clave no duplica la operación. */
  idempotencyKey: string;
}

/** Ingreso de efectivo (capital inicial o aportación mensual). */
export interface DepositOperation extends OperationBase {
  type: 'deposit';
  amount: EUR; // > 0
}

/** Compra de un ETF. `amount` es el importe bruto (shares × price); la comisión va en `fee`. */
export interface BuyOperation extends OperationBase {
  type: 'buy';
  ticker: string;
  shares: Shares; // > 0
  /** Precio por participación fijado por el servidor. */
  price: EUR;
  amount: EUR; // > 0
  /** Comisión de la orden incluida en esta operación (ya cobrada del efectivo). */
  fee: EUR; // >= 0
}

/** Venta de un ETF. Consume lotes FIFO. `amount` es el importe bruto; la comisión va en `fee`. */
export interface SellOperation extends OperationBase {
  type: 'sell';
  ticker: string;
  shares: Shares; // > 0
  price: EUR;
  amount: EUR; // > 0
  fee: EUR; // >= 0
}

/** Comisión suelta del bróker no ligada a una orden. */
export interface FeeOperation extends OperationBase {
  type: 'fee';
  amount: EUR; // > 0, sale del efectivo
}

/** Custodia trimestral del bróker. */
export interface CustodyOperation extends OperationBase {
  type: 'custody';
  amount: EUR; // > 0, sale del efectivo
}

/** Dividendo cobrado de un ETF de distribución. */
export interface DividendOperation extends OperationBase {
  type: 'dividend';
  ticker: string;
  /** Importe bruto, antes de retención. */
  amount: EUR; // > 0
  /** Retención en origen como fracción (0.19 = 19 %); dato para el cálculo de impuestos. */
  withholding: number;
  /** Importe neto que entra en el efectivo (`amount` menos retención). */
  netAmount: EUR;
  /** Fecha ex-dividendo; identifica el evento para no cobrarlo dos veces. */
  exDate: IsoDateTime;
}

export type LedgerOperation =
  | DepositOperation
  | BuyOperation
  | SellOperation
  | FeeOperation
  | CustodyOperation
  | DividendOperation;

/** Lote FIFO: compra aún no vendida (total o parcialmente). */
export interface FifoLot {
  /** Id de la operación `buy` de origen. */
  operationId: string;
  ticker: string;
  acquiredAt: IsoDateTime;
  /** Participaciones que quedan en el lote. */
  shares: Shares;
  /** Precio de compra por participación. */
  price: EUR;
  /** Comisión de compra que corresponde a las participaciones restantes (parte del coste fiscal). */
  fee: EUR;
}

/** Posición agregada de un ETF (derivada de sus lotes). */
export interface Position {
  ticker: string;
  assetClass?: AssetClass;
  dividendPolicy?: DividendPolicy;
  shares: Shares;
  /** Coste total de los lotes vivos (precio × participaciones + comisiones). */
  cost: EUR;
  /** Precio medio de compra = coste / participaciones. */
  averagePrice: EUR;
  lots: FifoLot[];
}

/** Estado DERIVADO de las operaciones. Nunca es fuente de verdad ni se persiste como tal. */
export interface LedgerState {
  cash: EUR;
  positions: Position[];
  totalDeposited: EUR;
  totalFees: EUR; // comisiones de órdenes + sueltas
  totalCustody: EUR;
  totalDividendsNet: EUR;
}

/** Motivo de rechazo de una operación (mensaje en español para la interfaz). */
export type LedgerRejectionCode =
  | 'invalid_amount'
  | 'invalid_shares'
  | 'insufficient_cash'
  | 'insufficient_shares'
  | 'unknown_ticker'
  | 'duplicate';

/** Resultado de intentar aplicar una operación: o se acepta con el nuevo estado, o se rechaza con motivo. */
export type ApplyOperationResult =
  | { ok: true; state: LedgerState }
  | { ok: false; code: LedgerRejectionCode; reason: string };

// ─── Impuestos estimados (SBX-05) ────────────────────────────────────────────
// Estimación SIMPLIFICADA del IRPF del ahorro que generarían las ventas y los dividendos.
// Es una provisión: resta del valor neto de la cartera, nunca del efectivo.

/** Tramo de la escala del ahorro: se aplica `rate` a la parte de la base hasta `upTo` euros. */
export interface SavingsTaxBracket {
  /** Límite superior del tramo en euros (`Infinity` en el último). */
  upTo: number;
  /** Tipo como fracción (0.19 = 19 %). */
  rate: number;
}

/** Parte de un lote FIFO que se vende en una operación `sell`. */
export interface RealizedLotPart {
  /** Id de la compra de origen. */
  buyOperationId: string;
  acquiredAt: IsoDateTime;
  shares: Shares;
  /** Coste fiscal de esta parte: participaciones × precio de compra + comisión proporcional. */
  acquisitionCost: EUR;
}

/** Ganancia o pérdida patrimonial de una venta, con el detalle de los lotes FIFO consumidos. */
export interface RealizedGain {
  /** Id de la operación `sell`. */
  operationId: string;
  ticker: string;
  soldAt: IsoDateTime;
  /** Año natural (hora de Madrid) al que se imputa. */
  year: number;
  shares: Shares;
  /** Valor de transmisión: importe bruto menos la comisión de venta. */
  transmissionValue: EUR;
  /** Valor de adquisición de los lotes consumidos (comisiones de compra incluidas). */
  acquisitionCost: EUR;
  /** `transmissionValue − acquisitionCost`; negativo si es pérdida. */
  gain: EUR;
  lots: RealizedLotPart[];
}

/** Liquidación estimada de un año natural. */
export interface TaxYearSummary {
  year: number;
  /** Suma de las ganancias de las ventas con resultado positivo. */
  gains: EUR;
  /** Suma de las pérdidas de las ventas con resultado negativo (en positivo). */
  losses: EUR;
  /** Saldo de ganancias y pérdidas del año (`gains − losses`); negativo si dominan las pérdidas. */
  netGains: EUR;
  /** Dividendos brutos cobrados en el año. */
  dividendsGross: EUR;
  /** Custodia descontada de los dividendos como gasto deducible (como mucho, los dividendos del año). */
  custodyDeducted: EUR;
  /** Rendimiento del capital mobiliario: `dividendsGross − custodyDeducted` (≥ 0). */
  capitalIncome: EUR;
  /** Pérdida neta compensada con dividendos (hasta el 25 % de `capitalIncome`). */
  lossesOffsetAgainstIncome: EUR;
  /** Pérdida neta que no se ha podido compensar este año (la estimación no la arrastra). */
  uncompensatedLosses: EUR;
  /** Base liquidable del ahorro estimada. */
  taxableBase: EUR;
  /** Cuota íntegra estimada aplicando la escala del ahorro. */
  tax: EUR;
  /** Retenciones ya practicadas sobre los dividendos del año. */
  withholdings: EUR;
  /** Pendiente de pagar: `max(0, tax − withholdings)`. Es la provisión del año. */
  provision: EUR;
  /** Retenciones que excederían la cuota (`max(0, withholdings − tax)`). No suma al valor neto. */
  excessWithholdings: EUR;
}

/** Resultado del cálculo de impuestos estimados de una cartera. */
export interface TaxEstimate {
  /** Ventas en orden de ejecución, con su resultado fiscal. */
  realized: RealizedGain[];
  /** Un resumen por año natural con ventas o dividendos, en orden ascendente. */
  years: TaxYearSummary[];
  /** Suma de las cuotas estimadas de todos los años. */
  totalTax: EUR;
  /** Suma de las retenciones de todos los años. */
  totalWithholdings: EUR;
  /** Provisión total: suma de `provision` de cada año. Resta del valor neto, no del efectivo. */
  provision: EUR;
}
