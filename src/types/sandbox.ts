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
  /** Puntuación obtenida al finalizar un nivel o reto de campaña (`0..3`). */
  stars?: CampaignStars | null;
  /** Resumen persistido de criterios y valores de evaluación al cerrar la campaña. */
  scoreSummary?: CampaignScoreResult | null;
  /** Instante real de finalización del nivel o reto de campaña. */
  finishedAt?: IsoDateTime | null;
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


// ─── Campaña: niveles y puntuación (SBX-20) ──────────────────────────────────
// Contratos compartidos entre la máquina del tiempo (SBX-20..24) y los retos en vivo (SBX-25..26).
// Los datos secretos de cada nivel histórico (fechas reales, nombre de la crisis e instrumentos
// subyacentes) viven solo en `api/_campaign/levels.ts` y únicamente se envían al cliente cuando la
// partida ha terminado (`status === 'finished'`).

/** Capital inicial ficticio obligatorio en todos los niveles y retos de la campaña (10.000 €). */
export const CAMPAIGN_INITIAL_CAPITAL: EUR = 10_000;

/** Aportación mensual ficticia obligatoria en los niveles históricos de la máquina del tiempo (300 €). */
export const CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION: EUR = 300;

/** Aportación mensual ficticia por defecto en los retos en vivo (0 €: capital único de 10.000 €). */
export const CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION: EUR = 0;

/**
 * Identificadores canónicos de los 5 niveles históricos, en su orden de desbloqueo.
 * Son opacos a propósito (SBX-28): viajan al navegador durante la partida y no deben revelar el
 * periodo histórico. Antes eran `2008`, `2011`, `2013-2017`, `2020` y `2022`; `supabase/schema.sql`
 * migra las filas antiguas de `sandbox_portfolios.level`.
 */
export const CAMPAIGN_HISTORY_LEVEL_IDS = ['nivel_1', 'nivel_2', 'nivel_3', 'nivel_4', 'nivel_5'] as const;

export type CampaignHistoryLevelId = (typeof CAMPAIGN_HISTORY_LEVEL_IDS)[number];

/** Identificadores reservados para los 3 retos en vivo (SBX-25: 2 semanas, 1 mes y 3 meses). */
export const CAMPAIGN_LIVE_CHALLENGE_IDS = ['live_2w', 'live_1m', 'live_3m'] as const;

export type CampaignLiveChallengeId = (typeof CAMPAIGN_LIVE_CHALLENGE_IDS)[number];

/** Identificador de cualquier nivel o reto de la campaña. */
export type CampaignLevelId = CampaignHistoryLevelId | CampaignLiveChallengeId;

/** Modalidad dentro de la campaña: máquina del tiempo (`history`) o reto con precios actuales (`live`). */
export type CampaignLevelKind = 'history' | 'live';

/** Puntuación de un nivel o reto: 0 si no se ha terminado; 1, 2 o 3 estrellas al completarlo. */
export type CampaignStars = 0 | 1 | 2 | 3;

/** Clase de activo disponible durante una partida de campaña con etiqueta anónima educativa. */
export interface CampaignAssetOption {
  assetClass: AssetClass;
  /** Etiqueta en tipo frase mostrada durante la partida (p. ej. "Bolsa mundial"). Sin emoji ni fechas. */
  label: string;
  /** Descripción breve y neutral en tipo frase, sin recomendaciones ni pistas del periodo histórico. */
  description: string;
}

/**
 * Metadatos públicos de un nivel o reto de campaña.
 * Seguros para mostrar en el mapa de niveles y durante la partida activa: no incluyen fechas reales,
 * nombre histórico del episodio ni tickers de referencia.
 */
export interface CampaignLevelPublicMeta {
  id: CampaignLevelId;
  kind: CampaignLevelKind;
  /** Posición en la secuencia de desbloqueo (1..5 en la máquina del tiempo). */
  order: number;
  /** Título neutro en tipo frase visible antes de terminar (p. ej. "Nivel 1"). Sin numeración "01". */
  publicTitle: string;
  /** Resumen objetivo de las condiciones del escenario sin revelar época ni dirección del mercado. */
  publicDescription: string;
  /** Capital inicial ficticio obligatorio en EUR (10.000 €). */
  initialCapital: EUR;
  /** Aportación mensual ficticia obligatoria en EUR (300 € en historia; 0 € en retos en vivo). */
  monthlyContribution: EUR;
  /** Duración en meses cerrados en la máquina del tiempo; `null` cuando el reto se mide en días. */
  durationMonths: number | null;
  /** Duración en días naturales en los retos en vivo (SBX-25); `null` en la máquina del tiempo. */
  durationDays: number | null;
  /** Caída máxima permitida sobre la serie TWR para obtener la 2.ª estrella (fracción positiva: 0.30 = 30 %). */
  maxDrawdownLimit: number;
  /** Mínimo de clases de activo distintas exigidas, si aplica (p. ej. 3 en el reto de 2 semanas de SBX-25). */
  minAssetClasses?: number;
  /** Clases de activo disponibles para operar en el escenario. */
  availableAssets: readonly CampaignAssetOption[];
}

/** Instrumento histórico real detrás de una clase de activo anónima, revelado solo al terminar. */
export interface CampaignRevealedInstrument {
  assetClass: AssetClass;
  /** Etiqueta anónima mostrada durante la partida (p. ej. "Bolsa mundial"). */
  label: string;
  /** Símbolo del ETF de referencia usado en `api/_campaign/series.json` (p. ej. "ACWI", "AGG"). */
  proxyTicker: string;
  /** Nombre descriptivo del instrumento real convertido a EUR. */
  instrumentName: string;
}

/**
 * Información histórica real de un nivel de la máquina del tiempo.
 * Vive únicamente en el servidor y SOLO se entrega al cliente al finalizar la partida.
 */
export interface CampaignLevelRevealMeta {
  /** Primer mes real del escenario (`YYYY-MM`, p. ej. `2008-03`). */
  startMonth: string;
  /** Último mes real del escenario (`YYYY-MM`, p. ej. `2009-12`). */
  endMonth: string;
  /** Periodo legible en tipo frase (p. ej. "Marzo de 2008 a diciembre de 2009"). */
  periodLabel: string;
  /** Título histórico del episodio en tipo frase (p. ej. "Crisis financiera global"). */
  historicalTitle: string;
  /** Contexto educativo basado en hechos ocurridos en el periodo, sin recomendaciones ni juicios. */
  historicalContext: string;
  /** Correspondencia entre las etiquetas anónimas jugadas y las series reales en EUR. */
  revealedInstruments: readonly CampaignRevealedInstrument[];
}

/** Definición completa en servidor de un nivel histórico de la máquina del tiempo. */
export interface CampaignHistoryLevelDefinition extends CampaignLevelPublicMeta {
  id: CampaignHistoryLevelId;
  kind: 'history';
  durationMonths: number;
  durationDays: null;
  /** Primer mes incluido en `api/_campaign/series.json` (`YYYY-MM`). */
  startMonth: string;
  /** Último mes incluido en `api/_campaign/series.json` (`YYYY-MM`). */
  endMonth: string;
  /** Datos históricos reservados hasta el cierre de la partida. */
  reveal: CampaignLevelRevealMeta;
}

/** Definición de un reto en vivo de campaña (`live_2w`, `live_1m`, `live_3m`). */
export interface CampaignLiveChallengeDefinition extends CampaignLevelPublicMeta {
  id: CampaignLiveChallengeId;
  kind: 'live';
  durationMonths: null;
  /** Duración del reto en días naturales (14, 30 o 90). */
  durationDays: number;
  /** Mínimo de clases de activo distintas al cierre, si aplica (3 en `live_2w`). */
  minAssetClasses?: number;
}

/** Desglose de criterios individuales evaluados al puntuar un nivel o reto. */
export interface CampaignScoreCriteria {
  /** El jugador completó todos los meses o llegó a la fecha de cierre del reto. */
  completed: boolean;
  /** La caída máxima TWR no superó `maxDrawdownLimit` (exige haber terminado). */
  withinDrawdownLimit: boolean;
  /** El valor final de la cartera igualó o superó al del plan automático (exige haber terminado). */
  beatBenchmark: boolean;
  /** Cumplió el mínimo de clases de activo distintas al cierre (presente solo cuando el reto lo exige). */
  diversificationMet?: boolean;
}

/** Detalle de la condición de diversificación por clases de activo al cierre del reto (SBX-25). */
export interface CampaignScoreDiversification {
  requiredAssetClasses: number;
  actualAssetClasses: number;
  assetClasses: AssetClass[];
  met: boolean;
}

/** Entrada pura para evaluar las estrellas de un nivel histórico o reto en vivo. */
export interface CampaignScoreInput {
  /** `true` únicamente cuando la partida ha llegado a su mes o fecha final. */
  completed: boolean;
  /** Valor total final de la cartera del usuario en EUR (efectivo + posiciones a mercado). */
  userFinalValue: EUR;
  /** Valor total final del plan automático de referencia en EUR con idénticos ingresos y fechas. */
  benchmarkFinalValue: EUR;
  /** Profundidad de la caída máxima sobre la serie TWR del usuario (fracción positiva: 0.25 = −25 %). */
  userMaxDrawdown: number;
  /** Límite de caída máxima del nivel o reto (fracción positiva: 0.30 = 30 %). */
  maxDrawdownLimit: number;
  /** Mínimo de clases de activo distintas exigidas al cierre (p. ej. `3` en `live_2w`). */
  minAssetClasses?: number;
  /** Número de clases de activo distintas en cartera al cierre (cuando aplica `minAssetClasses`). */
  actualAssetClasses?: number;
  /** Lista de clases de activo distintas mantenidas al cierre (cuando aplica `minAssetClasses`). */
  heldAssetClasses?: readonly AssetClass[];
}

/**
 * Resultado de puntuar una partida de campaña.
 *
 * Regla de estrellas (progresiva/acumulativa, idéntica en historia y retos en vivo):
 *  - `0`: partida no terminada (`!completed`) o no cumple la regla obligatoria de diversificación del reto (`minAssetClasses`).
 *  - `1`: partida terminada (`completed`) cumpliendo las reglas del reto, pero `userMaxDrawdown > maxDrawdownLimit`.
 *  - `2`: partida terminada cumpliendo reglas y `userMaxDrawdown <= maxDrawdownLimit`, pero `userFinalValue < benchmarkFinalValue`.
 *  - `3`: partida terminada cumpliendo reglas, `userMaxDrawdown <= maxDrawdownLimit` y `userFinalValue >= benchmarkFinalValue`.
 *
 * El número de operaciones realizadas no suma ni resta puntos.
 */
export interface CampaignScoreResult {
  stars: CampaignStars;
  criteria: CampaignScoreCriteria;
  userMaxDrawdown: number;
  maxDrawdownLimit: number;
  /** Margen respecto al límite de caída (`maxDrawdownLimit - userMaxDrawdown`; >= 0 si cumple). */
  drawdownMargin: number;
  userFinalValue: EUR;
  benchmarkFinalValue: EUR;
  /** Diferencia en EUR frente al plan automático (`userFinalValue - benchmarkFinalValue`). */
  excessValue: EUR;
  /** Detalle de diversificación cuando el reto exige `minAssetClasses` (p. ej. `live_2w`). */
  diversification?: CampaignScoreDiversification;
}

/** Resumen mínimo de un intento de campaña para calcular mejores puntuaciones y desbloqueos. */
export interface CampaignAttemptSummary {
  levelId: string;
  stars: CampaignStars;
}

/** Estado de desbloqueo y mejor puntuación de un nivel en la progresión del jugador. */
export interface CampaignLevelProgress<TId extends string = CampaignHistoryLevelId> {
  levelId: TId;
  order: number;
  /** `true` en el nivel 1 de inicio, y en el nivel N+1 si todos los niveles 1..N tienen al menos 1 estrella. */
  unlocked: boolean;
  /** Mejor puntuación histórica del usuario en este nivel (`0..3`). */
  bestStars: CampaignStars;
  /** `true` si el usuario ya obtuvo al menos 1 estrella en este nivel. */
  completed: boolean;
}

// ─── Campaña: API de la máquina del tiempo (SBX-21) ──────────────────────────

/** Resumen de la partida activa de campaña para que el mapa (SBX-22) permita continuarla. */
export interface CampaignActiveGameSummary {
  portfolioId: string;
  levelId: CampaignHistoryLevelId;
  publicTitle: string;
  brokerId: string;
  simulatedMonth: number;
  totalMonths: number;
  createdAt: IsoDateTime;
}

/** Estado anónimo de una clase de activo en el mes actual de la máquina del tiempo. */
export interface CampaignAssetSnapshot {
  assetClass: AssetClass;
  /** Ticker anónimo de campaña (p. ej. `CMP_GLOBAL_EQUITY`). Nunca el ticker real mientras esté activa. */
  ticker: string;
  label: string;
  description: string;
  /** Precio normalizado en base 100 (`Mes 1 = 100.0000`) en el `simulatedMonth` actual. */
  currentPrice: EUR;
  /** Precio normalizado del mes inmediatamente anterior (`null` en el Mes 1). */
  previousPrice: EUR | null;
  /** Variación porcentual acumulada desde el Mes 1 (`0` en el Mes 1). */
  changeSinceStartPct: number;
  /** Variación porcentual respecto al mes anterior (`null` en el Mes 1). */
  changeMonthPct: number | null;
}

/** Punto mensual de precios normalizados base 100; solo contiene meses `1..simulatedMonth`. */
export interface CampaignPricePoint {
  month: number;
  monthLabel: string;
  /** Marca temporal sintética UTC (nunca la fecha histórica real mientras esté activa). */
  date: IsoDateTime;
  /** Mapa `ticker anónimo -> precio base 100` en ese mes. */
  prices: Record<string, EUR>;
}

/** Punto mensual de valoración de la cartera del jugador hasta `simulatedMonth`. */
export interface CampaignValuationPoint {
  month: number;
  monthLabel: string;
  date: IsoDateTime;
  value: EUR;
  cash: EUR;
  positionsValue: EUR;
  totalDeposited: EUR;
}

/** Punto comparativo mensual revelado al finalizar el nivel (usuario vs plan automático). */
export interface CampaignComparisonPoint {
  month: number;
  monthLabel: string;
  /** Mes histórico real (`YYYY-MM`), revelado únicamente con `status === 'finished'`. */
  realMonth: string;
  date: IsoDateTime;
  userValue: EUR;
  benchmarkValue: EUR;
  totalDeposited: EUR;
}

/** Hecho objetivo de una compra o venta ejecutada durante la partida, para el cierre educativo (SBX-24). */
export interface CampaignTradeFact {
  operationId: string;
  type: 'buy' | 'sell';
  month: number;
  monthLabel: string;
  realMonth: string;
  ticker: string;
  assetClass: AssetClass;
  label: string;
  proxyTicker: string;
  shares: Shares;
  price: EUR;
  amount: EUR;
  fee: EUR;
  finalPrice: EUR;
  priceChangeToEndPct: number;
  nextMonthPrice: EUR | null;
  priceChangeNextMonthPct: number | null;
  /** Descripción neutral basada en hechos ocurridos, sin recomendaciones ni juicios. */
  summary: string;
}

/** Resultado completo revelado exclusivamente cuando la partida alcanza `status === 'finished'`. */
export interface CampaignFinishedResult {
  score: CampaignScoreResult;
  reveal: CampaignLevelRevealMeta;
  benchmarkAssetClass: AssetClass;
  benchmarkTicker: string;
  benchmarkMetrics: {
    totalReturn: number;
    maxDrawdown: number;
    fees: EUR;
    custody: EUR;
    finalValue: EUR;
  };
  userMetrics: {
    totalReturn: number;
    maxDrawdown: number;
    fees: EUR;
    custody: EUR;
    estimatedTaxes: EUR;
    finalValue: EUR;
    netValue: EUR;
  };
  comparisonSeries: CampaignComparisonPoint[];
  tradeFacts: CampaignTradeFact[];
  finishedAt: IsoDateTime;
}

/** Instantánea completa de una partida de máquina del tiempo (activa o finalizada). */
export interface CampaignStateSnapshot {
  portfolio: SandboxPortfolio;
  level: CampaignLevelPublicMeta;
  simulatedMonth: number;
  totalMonths: number;
  monthLabel: string;
  canAdvance: boolean;
  canFinish: boolean;
  assets: CampaignAssetSnapshot[];
  priceHistory: CampaignPricePoint[];
  valuationHistory: CampaignValuationPoint[];
  operations: LedgerOperation[];
  state: LedgerState;
  valuation: {
    positionsValue: EUR;
    totalValue: EUR;
    netValue: EUR;
    missingPrices: string[];
    asOf: IsoDateTime;
  };
  taxes: TaxEstimate;
  taxNote: string;
  deferredCustody: EUR;
  /** `null` mientras la partida siga `active` o `archived`; presente solo con `status === 'finished'`. */
  result: CampaignFinishedResult | null;
}

export interface CampaignLevelsResponseBody {
  ok: true;
  levels: CampaignLevelPublicMeta[];
  progress: CampaignLevelProgress[];
  bestStars: Partial<Record<string, CampaignStars>>;
  totalStars: { earned: number; maxPossible: number };
  nextUnlockedLevelId: CampaignHistoryLevelId | null;
  activePortfolioId: string | null;
  activeGame: CampaignActiveGameSummary | null;
}

export type CampaignStateResponseBody =
  | ({ ok: true } & CampaignStateSnapshot)
  | {
      ok: true;
      portfolio: null;
      level: null;
      simulatedMonth: null;
      totalMonths: null;
      monthLabel: null;
      canAdvance: false;
      canFinish: false;
      assets: [];
      priceHistory: [];
      valuationHistory: [];
      operations: [];
      state: null;
      valuation: null;
      taxes: null;
      taxNote: string;
      deferredCustody: 0;
      result: null;
    };

export interface CampaignStartResponseBody extends CampaignStateSnapshot {
  ok: true;
  created: boolean;
}

export interface CampaignOrderResponseBody extends CampaignStateSnapshot {
  ok: true;
  duplicate: boolean;
  operation: BuyOperation | SellOperation;
  priceInfo: {
    ticker: string;
    price: EUR;
    currency: 'EUR';
    month: number;
    monthLabel: string;
    priceAsOf: IsoDateTime;
  };
}

export interface CampaignAdvanceResponseBody extends CampaignStateSnapshot {
  ok: true;
  finished: boolean;
}

// ─── Campaña: API de retos en vivo (SBX-25 / SBX-26) ─────────────────────────

/** Cotización validada en EUR de un ETF del catálogo cerrado. */
export interface LiveChallengeMarketQuote {
  ticker: string;
  yahooSymbol: string;
  price: EUR;
  currency: 'EUR';
  priceAsOf: IsoDateTime;
  marketState: string;
  isMarketOpen: boolean;
  exchange: string | null;
}

/** Resumen de un reto en vivo actualmente abierto para el usuario. */
export interface LiveChallengeActiveSummary {
  portfolioId: string;
  challengeId: CampaignLiveChallengeId;
  publicTitle: string;
  brokerId: string;
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  /** Días naturales restantes (0 si `now >= endsAt`, redondeado hacia arriba mientras quede tiempo). */
  daysRemaining: number;
  remainingMs: number;
  hasEnded: boolean;
  createdAt: IsoDateTime;
}

/** Resumen de un reto en vivo ya finalizado y evaluado. */
export interface LiveChallengeFinishedSummary {
  portfolioId: string;
  challengeId: CampaignLiveChallengeId;
  publicTitle: string;
  brokerId: string;
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  finishedAt: IsoDateTime;
  stars: CampaignStars;
  scoreSummary: CampaignScoreResult | null;
}

/** Estado agregado de uno de los 3 tipos de reto en vivo (`live_2w`, `live_1m`, `live_3m`). */
export interface LiveChallengeSummary {
  challenge: CampaignLevelPublicMeta;
  bestStars: CampaignStars;
  completedCount: number;
  activeAttempt: LiveChallengeActiveSummary | null;
}

/** Progreso actual de diversificación por clases de activo en un reto en vivo. */
export interface LiveChallengeDiversificationProgress {
  requiredAssetClasses: number | null;
  heldAssetClasses: AssetClass[];
  heldCount: number;
  met: boolean;
}

/** Punto diario de la serie comparada al cerrar un reto en vivo (`startedAt..endsAt`). */
export interface LiveChallengeComparisonPoint {
  /** Día natural UTC (`YYYY-MM-DD`). */
  date: string;
  userValue: EUR;
  benchmarkValue: EUR;
  totalDeposited: EUR;
}

/** Resultado completo de un reto en vivo al alcanzar `endsAt`, congelado con cierres `<= endsAt`. */
export interface LiveChallengeFinishedResult {
  score: CampaignScoreResult;
  benchmarkTicker: 'VWCE';
  benchmarkMetrics: {
    totalReturn: number;
    maxDrawdown: number;
    fees: EUR;
    custody: EUR;
    finalValue: EUR;
  };
  userMetrics: {
    totalReturn: number;
    maxDrawdown: number;
    fees: EUR;
    custody: EUR;
    estimatedTaxes: EUR;
    finalValue: EUR;
    netValue: EUR;
  };
  comparisonSeries: LiveChallengeComparisonPoint[];
  hasMissingPrices: boolean;
  finishedAt: IsoDateTime;
}

/** Instantánea completa de un reto en vivo (activo, finalizado o archivado). */
export interface LiveChallengeStateSnapshot {
  portfolio: SandboxPortfolio;
  challenge: CampaignLevelPublicMeta;
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  daysRemaining: number;
  remainingMs: number;
  hasEnded: boolean;
  canTrade: boolean;
  diversification: LiveChallengeDiversificationProgress;
  operations: LedgerOperation[];
  state: LedgerState;
  valuation: {
    positionsValue: EUR;
    totalValue: EUR;
    netValue: EUR;
    missingPrices: string[];
    quotes: Record<string, LiveChallengeMarketQuote>;
    quoteErrors: Record<string, string>;
    splitWarnings: SplitWarning[];
    asOf: IsoDateTime;
  };
  taxes: TaxEstimate;
  taxNote: string;
  deferredCustody: EUR;
  accrualWarnings: string[];
  /** `null` mientras el reto siga `active` o `archived`; presente solo cuando `status === 'finished'`. */
  result: LiveChallengeFinishedResult | null;
}

export interface LiveChallengesResponseBody {
  ok: true;
  challenges: LiveChallengeSummary[];
  activeChallenges: LiveChallengeActiveSummary[];
  recentFinished: LiveChallengeFinishedSummary[];
  bestStars: Partial<Record<CampaignLiveChallengeId, CampaignStars>>;
  totalStars: { earned: number; maxPossible: number };
}

export interface LiveChallengeStartResponseBody extends LiveChallengeStateSnapshot {
  ok: true;
  created: boolean;
}

export interface LiveChallengeStateResponseBody extends LiveChallengeStateSnapshot {
  ok: true;
  /** `true` si esta consulta acaba de evaluar y cerrar el reto al cumplirse `endsAt`. */
  justFinished: boolean;
}

export interface LiveChallengeOrderResponseBody extends LiveChallengeStateSnapshot {
  ok: true;
  duplicate: boolean;
  operation: BuyOperation | SellOperation;
  priceInfo: LiveChallengeMarketQuote;
}

export interface LiveChallengeAbandonResponseBody {
  ok: true;
  archivedPortfolioId: string;
  portfolio: SandboxPortfolio;
}

// ─── Devengo al abrir y eventos corporativos (SBX-11) ────────────────────────

/** Split o contrasplit reportado por Yahoo Finance (`numerator / denominator !== 1`). */
export interface CorporateSplitEvent {
  /** Fecha efectiva del split en ISO 8601 UTC. */
  date: IsoDateTime;
  numerator: number;
  denominator: number;
  /** Factor multiplicador de participaciones (`numerator / denominator`, p. ej. `4` en `4:1`). */
  ratio: number;
  /** Relación legible reportada por el mercado (p. ej. `"4:1"` o `"1:5"`). */
  splitRatio: string;
}

/**
 * Aviso y factor de ajuste de valoración para una posición abierta con lotes adquiridos antes de
 * uno o varios splits. Como `sandbox_operations` es inmutable en base de datos, las participaciones
 * originales del libro no se reescriben; la valoración multiplica cada lote afectado por su factor
 * acumulado y expone esta marca para que la interfaz (SBX-13) lo muestre explícitamente.
 */
export interface SplitWarning {
  ticker: string;
  /** Participaciones registradas en los lotes inmutables del libro (`LedgerState`). */
  recordedShares: Shares;
  /** Participaciones equivalentes tras aplicar los splits posteriores a cada lote abierto. */
  adjustedShares: Shares;
  /** Factor efectivo agregado sobre la posición abierta (`adjustedShares / recordedShares`). */
  factor: number;
  /** Splits posteriores a algún lote abierto del ETF, en orden cronológico. */
  splits: CorporateSplitEvent[];
  /** Mensaje explicativo en español (hecho objetivo, sin recomendación). */
  message: string;
}

// ─── Comparativa diaria frente al plan automático (SBX-16) ───────────────────

/** Punto diario de la serie comparada: tu cartera frente al plan automático en VWCE. */
export interface SandboxComparisonPoint {
  /** Día natural UTC (`YYYY-MM-DD`). */
  date: string;
  /** Valor total de la cartera del usuario (efectivo + posiciones a mercado). */
  portfolioValue: EUR;
  /** Valor total del plan automático en VWCE con los mismos ingresos y el mismo bróker. */
  benchmarkValue: EUR;
  /** Capital aportado acumulado hasta esa fecha. */
  totalDeposited: EUR;
}

/** Resumen de métricas de la comparativa diaria frente al plan automático. */
export interface SandboxComparisonSummary {
  portfolioValue: EUR;
  benchmarkValue: EUR;
  totalDeposited: EUR;
  /** Diferencia en EUR frente al plan automático (`portfolioValue - benchmarkValue`). */
  differenceEur: EUR;
  /** Diferencia porcentual frente al plan automático (`5.25` = +5,25 %). */
  differencePct: number;
  /** Rentabilidad ponderada por tiempo de la cartera (fracción: `0.07` = 7 %). */
  portfolioTwr: number;
  /** Caída máxima sobre el TWR de la cartera (fracción positiva: `0.12` = −12 %). */
  portfolioMaxDrawdown: number;
  /** Rentabilidad ponderada por tiempo del plan automático (fracción). */
  benchmarkTwr: number;
  /** Caída máxima sobre el TWR del plan automático (fracción positiva). */
  benchmarkMaxDrawdown: number;
  /** `true` si en algún día faltó el cierre de mercado de alguna posición o de VWCE. */
  hasMissingPrices: boolean;
}

