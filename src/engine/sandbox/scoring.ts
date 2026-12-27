// Puntuación y progresión de niveles de la campaña (SBX-20).
//
// Funciones PURAS (sin React, sin red, sin fechas del sistema) compartidas por la máquina del tiempo
// (SBX-20..24) y los retos en vivo (SBX-25..26).
//
// Regla de estrellas (`0 | 1 | 2 | 3`, progresiva/acumulativa):
//  - 0 estrellas: partida no terminada (`!completed`).
//  - 1 estrella: terminar el nivel o reto (`completed`).
//  - 2 estrellas: terminar Y no superar la caída máxima del nivel (`userMaxDrawdown <= maxDrawdownLimit`).
//  - 3 estrellas: terminar, no superar la caída máxima Y al menos igualar el valor final del plan
//    automático de referencia (`userFinalValue >= benchmarkFinalValue`, con idénticos ingresos).
//
// Operar más veces NO suma ni resta puntos: la evaluación depende exclusivamente de haber terminado,
// de la caída máxima sobre la serie de rentabilidad ponderada por tiempo (TWR, SBX-08) y del valor
// final frente al plan automático.
import { getSandboxEtf } from '../../data/sandboxCatalog.js';
import type { AssetClass } from '../../types/simulation.js';
import { CAMPAIGN_HISTORY_LEVEL_IDS } from '../../types/sandbox.js';
import type {
  CampaignAssetOption,
  CampaignAttemptSummary,
  CampaignHistoryLevelId,
  CampaignLevelProgress,
  CampaignScoreDiversification,
  CampaignScoreInput,
  CampaignScoreResult,
  CampaignStars,
  EUR,
  LedgerOperation,
} from '../../types/sandbox.js';
import { deriveLedgerState, roundEur } from './ledger.js';
import { maxDrawdown, timeWeightedReturn } from './metrics.js';
import type { ValuationPoint } from './metrics.js';

/** Estrellas mínimas en el nivel N para desbloquear el nivel N+1. */
export const CAMPAIGN_UNLOCK_MIN_STARS: CampaignStars = 1;

/** Máximo de estrellas alcanzables en un único nivel o reto. */
export const CAMPAIGN_MAX_STARS_PER_LEVEL: CampaignStars = 3;

/** Tolerancia numérica para evitar falsos rechazos por ruido IEEE-754 (p. ej. `1 - 80 / 100` frente a `0.2`). */
const DRAWDOWN_EPSILON = 1e-9;

// ─── Etiquetas anónimas canónicas por clase de activo ────────────────────────

/** Etiquetas educativas en tipo frase (sin emoji ni pistas temporales) para cada clase de activo. */
export const CAMPAIGN_ASSET_LABELS: Readonly<Record<AssetClass, string>> = {
  global_equity: 'Bolsa mundial',
  sp500: 'S&P 500',
  tech: 'Tecnología',
  bonds: 'Bonos',
  gold: 'Oro',
  defensive_equity: 'Bolsa defensiva',
  cash: 'Monetario',
};

/** Tickers anónimos de la máquina del tiempo (máximo 20 caracteres para `sandbox_operations.ticker`). */
export const CAMPAIGN_ASSET_TICKERS: Readonly<Record<AssetClass, string>> = {
  global_equity: 'CMP_GLOBAL_EQUITY',
  sp500: 'CMP_SP500',
  tech: 'CMP_TECH',
  bonds: 'CMP_BONDS',
  gold: 'CMP_GOLD',
  defensive_equity: 'CMP_DEFENSIVE_EQUITY',
  cash: 'CMP_CASH',
};

/** Mapa inverso ticker anónimo de campaña -> clase de activo. */
export const ASSET_CLASS_BY_CAMPAIGN_TICKER: Readonly<Record<string, AssetClass>> = Object.fromEntries(
  Object.entries(CAMPAIGN_ASSET_TICKERS).map(([assetClass, ticker]) => [ticker, assetClass as AssetClass]),
) as Readonly<Record<string, AssetClass>>;

/** Devuelve el ticker anónimo de campaña correspondiente a una clase de activo. */
export function getCampaignAssetTicker(assetClass: AssetClass): string {
  if (!Object.prototype.hasOwnProperty.call(CAMPAIGN_ASSET_TICKERS, assetClass)) {
    throw new Error(`scoring: clase de activo desconocida (${String(assetClass)}).`);
  }
  return CAMPAIGN_ASSET_TICKERS[assetClass];
}

/** Devuelve la clase de activo asociada a un ticker anónimo de campaña, o `undefined`. */
export function getAssetClassFromCampaignTicker(ticker: string): AssetClass | undefined {
  const key = ticker.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(ASSET_CLASS_BY_CAMPAIGN_TICKER, key)
    ? ASSET_CLASS_BY_CAMPAIGN_TICKER[key]
    : undefined;
}

/**
 * Nombre en pantalla de un ticker anónimo de campaña (`CMP_GOLD` -> `Oro`), para los avisos.
 * Nunca devuelve el ticker recibido: es un código interno.
 */
export function getCampaignTickerLabel(ticker: string): string {
  const assetClass = getAssetClassFromCampaignTicker(ticker);
  return assetClass ? CAMPAIGN_ASSET_LABELS[assetClass] : 'Instrumento desconocido';
}

/** Comprueba si un ticker corresponde a uno de los instrumentos anónimos de campaña (`CMP_*`). */
export function isCampaignAssetTicker(ticker: string): boolean {
  return getAssetClassFromCampaignTicker(ticker) !== undefined;
}

/** Definiciones públicas canónicas de las 7 clases de activo para niveles y retos de campaña. */
export const CAMPAIGN_ASSET_OPTIONS: Readonly<Record<AssetClass, CampaignAssetOption>> = {
  global_equity: {
    assetClass: 'global_equity',
    label: CAMPAIGN_ASSET_LABELS.global_equity,
    description: 'Empresas de gran y mediana capitalización de países desarrollados y emergentes.',
  },
  sp500: {
    assetClass: 'sp500',
    label: CAMPAIGN_ASSET_LABELS.sp500,
    description: 'Las 500 mayores empresas cotizadas de Estados Unidos.',
  },
  tech: {
    assetClass: 'tech',
    label: CAMPAIGN_ASSET_LABELS.tech,
    description: 'Grandes empresas del sector tecnológico y de servicios digitales.',
  },
  bonds: {
    assetClass: 'bonds',
    label: CAMPAIGN_ASSET_LABELS.bonds,
    description: 'Renta fija gubernamental y corporativa con grado de inversión.',
  },
  gold: {
    assetClass: 'gold',
    label: CAMPAIGN_ASSET_LABELS.gold,
    description: 'Materia prima cotizada respaldada por lingotes de oro físico.',
  },
  defensive_equity: {
    assetClass: 'defensive_equity',
    label: CAMPAIGN_ASSET_LABELS.defensive_equity,
    description: 'Empresas de consumo básico, alimentación y productos de uso cotidiano.',
  },
  cash: {
    assetClass: 'cash',
    label: CAMPAIGN_ASSET_LABELS.cash,
    description: 'Deuda pública a muy corto plazo de baja volatilidad.',
  },
};

// ─── Validaciones internas ───────────────────────────────────────────────────

function assertNonNegativeFinite(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`scoring: ${label} no válido (${String(value)}).`);
  }
}

function assertValidStars(stars: number): asserts stars is CampaignStars {
  if (stars !== 0 && stars !== 1 && stars !== 2 && stars !== 3) {
    throw new Error(`scoring: número de estrellas no válido (${String(stars)}).`);
  }
}

function parseTimestamp(iso: string): number {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) {
    throw new Error(`scoring: fecha de valoración no válida (${iso}).`);
  }
  return time;
}

/** Resuelve la clase de activo de cualquier ticker del catálogo sandbox o anónimo de campaña. */
export function resolveCampaignOrCatalogAssetClass(ticker: string): AssetClass | undefined {
  return getSandboxEtf(ticker)?.assetClass ?? getAssetClassFromCampaignTicker(ticker);
}

/**
 * Devuelve las clases de activo distintas mantenidas actualmente en posiciones abiertas (`shares > 0`)
 * según el libro de operaciones proporcionado.
 */
export function getHeldAssetClasses(
  operations: readonly LedgerOperation[],
  resolveAssetClass: (ticker: string) => AssetClass | undefined = resolveCampaignOrCatalogAssetClass,
): AssetClass[] {
  const derived = deriveLedgerState(operations);
  if (!derived.ok) {
    throw new Error(`scoring: libro de operaciones inválido al comprobar diversificación (${derived.reason}).`);
  }
  const classes = new Set<AssetClass>();
  for (const pos of derived.state.positions) {
    if (pos.shares <= 0) continue;
    const assetClass = resolveAssetClass(pos.ticker);
    if (assetClass) {
      classes.add(assetClass);
    }
  }
  return [...classes];
}

// ─── Evaluación de estrellas ─────────────────────────────────────────────────

/**
 * Evalúa las estrellas (`0 | 1 | 2 | 3`) y los criterios individuales de una partida de campaña.
 *
 * - Si `completed` es `false`, devuelve `0` estrellas y todas las banderas en `false`.
 * - Si `completed` es `true`:
 *   - Si el reto exige `minAssetClasses` (p. ej. `3` en `live_2w`) y `actualAssetClasses < minAssetClasses`,
 *     devuelve `0` estrellas porque no se cumplió la regla obligatoria de diversificación al cierre.
 *   - `1` estrella por terminar el escenario cumpliendo sus reglas.
 *   - `2` estrellas si además `userMaxDrawdown <= maxDrawdownLimit`.
 *   - `3` estrellas si además `userMaxDrawdown <= maxDrawdownLimit` y `userFinalValue >= benchmarkFinalValue`.
 *   - Si supera `maxDrawdownLimit` pero bate al plan automático, `stars` se queda en `1` (porque no
 *     superó el control de caída del nivel), dejando `criteria.beatBenchmark = true` como dato objetivo.
 */
export function evaluateCampaignScore(input: CampaignScoreInput): CampaignScoreResult {
  assertNonNegativeFinite(input.userFinalValue, 'valor final del usuario');
  assertNonNegativeFinite(input.benchmarkFinalValue, 'valor final del plan automático');
  assertNonNegativeFinite(input.userMaxDrawdown, 'caída máxima del usuario');
  assertNonNegativeFinite(input.maxDrawdownLimit, 'límite de caída máxima del nivel');

  const userFinalValue = roundEur(input.userFinalValue);
  const benchmarkFinalValue = roundEur(input.benchmarkFinalValue);
  const excessValue = roundEur(userFinalValue - benchmarkFinalValue);
  const drawdownMargin = input.maxDrawdownLimit - input.userMaxDrawdown;

  let diversification: CampaignScoreDiversification | undefined;
  if (input.minAssetClasses !== undefined) {
    if (!Number.isInteger(input.minAssetClasses) || input.minAssetClasses < 1) {
      throw new Error(`scoring: minAssetClasses no válido (${String(input.minAssetClasses)}).`);
    }
    const heldList = input.heldAssetClasses ? [...new Set(input.heldAssetClasses)] : [];
    const actualAssetClasses =
      input.actualAssetClasses !== undefined ? input.actualAssetClasses : heldList.length;
    if (!Number.isInteger(actualAssetClasses) || actualAssetClasses < 0) {
      throw new Error(`scoring: actualAssetClasses no válido (${String(actualAssetClasses)}).`);
    }
    const met = input.completed && actualAssetClasses >= input.minAssetClasses;
    diversification = {
      requiredAssetClasses: input.minAssetClasses,
      actualAssetClasses,
      assetClasses: heldList,
      met,
    };
  }

  if (!input.completed) {
    const result: CampaignScoreResult = {
      stars: 0,
      criteria: {
        completed: false,
        withinDrawdownLimit: false,
        beatBenchmark: false,
        ...(diversification ? { diversificationMet: false } : {}),
      },
      userMaxDrawdown: input.userMaxDrawdown,
      maxDrawdownLimit: input.maxDrawdownLimit,
      drawdownMargin,
      userFinalValue,
      benchmarkFinalValue,
      excessValue,
    };
    if (diversification) {
      result.diversification = diversification;
    }
    return result;
  }

  const withinDrawdownLimit = input.userMaxDrawdown <= input.maxDrawdownLimit + DRAWDOWN_EPSILON;
  const beatBenchmark = userFinalValue >= benchmarkFinalValue;
  const diversificationMet = diversification ? diversification.met : true;

  let stars: CampaignStars = 0;
  if (diversificationMet) {
    stars = 1;
    if (withinDrawdownLimit) {
      stars = beatBenchmark ? 3 : 2;
    }
  }

  const result: CampaignScoreResult = {
    stars,
    criteria: {
      completed: true,
      withinDrawdownLimit,
      beatBenchmark,
      ...(diversification ? { diversificationMet } : {}),
    },
    userMaxDrawdown: input.userMaxDrawdown,
    maxDrawdownLimit: input.maxDrawdownLimit,
    drawdownMargin,
    userFinalValue,
    benchmarkFinalValue,
    excessValue,
  };
  if (diversification) {
    result.diversification = diversification;
  }
  return result;
}

export interface ScoreCampaignPortfolioParams {
  /** `true` cuando la partida ha alcanzado el último mes o la fecha de cierre del reto. */
  completed: boolean;
  /** Operaciones del libro del jugador. El número de compras/ventas NO afecta a la puntuación. */
  operations: readonly LedgerOperation[];
  /** Serie de valoraciones (efectivo + posiciones a mercado) de la cartera del jugador. */
  valuations: readonly ValuationPoint[];
  /** Valor final de la cartera sombra (plan automático con idénticos ingresos y fechas). */
  benchmarkFinalValue: EUR;
  /** Límite de caída máxima del nivel o reto (fracción positiva). */
  maxDrawdownLimit: number;
  /** Mínimo de clases de activo distintas exigidas al cierre (p. ej. `3` en `live_2w`). */
  minAssetClasses?: number;
  /** Resolvedor opcional de clase de activo por ticker. */
  resolveAssetClass?: (ticker: string) => AssetClass | undefined;
}

/**
 * Puntúa directamente una cartera de campaña a partir de su libro de operaciones y sus valoraciones,
 * calculando la caída máxima sobre el índice TWR de `metrics.ts`.
 */
export function scoreCampaignPortfolio(params: ScoreCampaignPortfolioParams): CampaignScoreResult {
  if (params.valuations.length === 0) {
    throw new Error('scoring: se necesita al menos una valoración para puntuar la cartera.');
  }

  const returns = timeWeightedReturn(params.operations, params.valuations);
  const drawdown = maxDrawdown(returns.series);

  let latestValuation = params.valuations[0];
  let latestTime = parseTimestamp(latestValuation.date);
  for (let i = 1; i < params.valuations.length; i++) {
    const candidate = params.valuations[i];
    const candidateTime = parseTimestamp(candidate.date);
    if (candidateTime >= latestTime) {
      latestValuation = candidate;
      latestTime = candidateTime;
    }
  }

  const heldAssetClasses =
    params.minAssetClasses !== undefined
      ? getHeldAssetClasses(params.operations, params.resolveAssetClass)
      : undefined;

  return evaluateCampaignScore({
    completed: params.completed,
    userFinalValue: latestValuation.value,
    benchmarkFinalValue: params.benchmarkFinalValue,
    userMaxDrawdown: drawdown.depth,
    maxDrawdownLimit: params.maxDrawdownLimit,
    ...(params.minAssetClasses !== undefined && heldAssetClasses !== undefined
      ? {
          minAssetClasses: params.minAssetClasses,
          actualAssetClasses: heldAssetClasses.length,
          heldAssetClasses,
        }
      : {}),
  });
}

// ─── Progresión y desbloqueo secuencial ──────────────────────────────────────

/**
 * Consolida el historial de intentos del usuario devolviendo la mejor puntuación (`0..3`) obtenida
 * en cada identificador de nivel o reto.
 */
export function bestStarsByLevel(
  attempts: readonly CampaignAttemptSummary[],
): Partial<Record<string, CampaignStars>> {
  const out: Partial<Record<string, CampaignStars>> = {};
  for (const attempt of attempts) {
    if (!attempt.levelId) continue;
    assertValidStars(attempt.stars);
    const prev = Object.prototype.hasOwnProperty.call(out, attempt.levelId) ? out[attempt.levelId] : undefined;
    if (prev === undefined || attempt.stars > prev) {
      out[attempt.levelId] = attempt.stars;
    }
  }
  return out;
}

/**
 * Construye el estado de desbloqueo secuencial de una cadena de niveles (por defecto los 5 niveles
 * históricos: `2008`, `2011`, `2013-2017`, `2020`, `2022`).
 *
 * - El primer nivel está siempre desbloqueado de inicio.
 * - El nivel `N+1` se desbloquea únicamente si el nivel `N` está desbloqueado y cuenta con al menos
 *   `CAMPAIGN_UNLOCK_MIN_STARS` (1 estrella). Así el desbloqueo forma siempre un prefijo contiguo sin saltos.
 */
export function buildCampaignProgress<TId extends string = CampaignHistoryLevelId>(
  bestStars: Readonly<Partial<Record<string, CampaignStars>>>,
  orderedLevelIds: readonly TId[] = CAMPAIGN_HISTORY_LEVEL_IDS as unknown as readonly TId[],
): CampaignLevelProgress<TId>[] {
  const progress: CampaignLevelProgress<TId>[] = [];
  let canUnlockNext = true;

  orderedLevelIds.forEach((levelId, index) => {
    const rawStars = Object.prototype.hasOwnProperty.call(bestStars, levelId) ? (bestStars[levelId] ?? 0) : 0;
    assertValidStars(rawStars);
    const unlocked = index === 0 ? true : canUnlockNext;
    const completed = rawStars >= CAMPAIGN_UNLOCK_MIN_STARS;

    progress.push({
      levelId,
      order: index + 1,
      unlocked,
      bestStars: rawStars,
      completed,
    });

    canUnlockNext = unlocked && completed;
  });

  return progress;
}

/** Comprueba si un nivel concreto está desbloqueado para el usuario según sus mejores estrellas. */
export function isCampaignLevelUnlocked(
  levelId: string,
  bestStars: Readonly<Partial<Record<string, CampaignStars>>>,
  orderedLevelIds: readonly string[] = CAMPAIGN_HISTORY_LEVEL_IDS,
): boolean {
  const entry = buildCampaignProgress(bestStars, orderedLevelIds).find((item) => item.levelId === levelId);
  return entry ? entry.unlocked : false;
}

/**
 * Devuelve el siguiente nivel desbloqueado pendiente de completar (`bestStars === 0`), o `null` si
 * el jugador ya ha completado todos los niveles de la secuencia con al menos 1 estrella.
 */
export function nextUnlockedCampaignLevel<TId extends string = CampaignHistoryLevelId>(
  bestStars: Readonly<Partial<Record<string, CampaignStars>>>,
  orderedLevelIds: readonly TId[] = CAMPAIGN_HISTORY_LEVEL_IDS as unknown as readonly TId[],
): TId | null {
  const next = buildCampaignProgress(bestStars, orderedLevelIds).find(
    (item) => item.unlocked && !item.completed,
  );
  return next ? next.levelId : null;
}

/** Suma las mejores estrellas conseguidas sobre el total posible de la secuencia (`3 × niveles`). */
export function totalCampaignStars(
  bestStars: Readonly<Partial<Record<string, CampaignStars>>>,
  orderedLevelIds: readonly string[] = CAMPAIGN_HISTORY_LEVEL_IDS,
): { earned: number; maxPossible: number } {
  const progress = buildCampaignProgress(bestStars, orderedLevelIds);
  const earned = progress.reduce((sum, item) => sum + item.bestStars, 0);
  return {
    earned,
    maxPossible: progress.length * CAMPAIGN_MAX_STARS_PER_LEVEL,
  };
}
