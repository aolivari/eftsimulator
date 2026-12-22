// Definición en servidor de los niveles históricos de la campaña (SBX-20).
//
// IMPORTANTE (arquitectura y seguridad):
//  - Este archivo vive en `api/_campaign/` (carpeta con guion bajo): Vercel no lo despliega como
//    función serverless independiente y Vite no lo incluye en el bundle del navegador.
//  - Ningún módulo de `src/` debe importar desde `api/_campaign/`.
//  - Mientras una partida esté activa (`status === 'active'`), la API (SBX-21) solo debe enviar al
//    cliente el resultado de `toPublicCampaignLevel(level)`. Los campos `startMonth`, `endMonth` y
//    `reveal` se entregan únicamente cuando la partida ha finalizado (`status === 'finished'`).
//
// NOTA SOBRE DATOS HISTÓRICOS (`api/_campaign/series.json`, contrato SBX-19):
//  - `global_equity` (`ACWI`) empieza en `2008-03` (los meses `2006-01..2008-02` son `null`).
//  - `cash` (`BIL`) empieza en `2007-05` (los meses `2006-01..2007-04` son `null`).
//  - Por política de cero relleno, el nivel `2008` arranca en `2008-03` (`2008-03..2009-12`, 22 meses),
//    garantizando 0 valores `null` en las 7 clases de activo y capturando al completo el máximo previo
//    de mayo de 2008, la quiebra de Lehman Brothers en otoño de 2008, el suelo bursátil de febrero-marzo
//    de 2009 y el primer tramo de recuperación hasta finales de 2009.
import type { AssetClass } from '../../src/types/simulation.js';
import {
  CAMPAIGN_HISTORY_LEVEL_IDS,
  CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION,
  CAMPAIGN_INITIAL_CAPITAL,
  CAMPAIGN_LIVE_CHALLENGE_IDS,
  CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION,
} from '../../src/types/sandbox.js';
import type {
  CampaignAssetOption,
  CampaignHistoryLevelDefinition,
  CampaignHistoryLevelId,
  CampaignLevelPublicMeta,
  CampaignLiveChallengeDefinition,
  CampaignLiveChallengeId,
  CampaignRevealedInstrument,
} from '../../src/types/sandbox.js';
import { CAMPAIGN_ASSET_LABELS, CAMPAIGN_ASSET_OPTIONS } from '../../src/engine/sandbox/scoring.js';

const MONTH_KEY_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * Calcula cuántos meses cerrados consecutivos hay entre `startMonth` y `endMonth` (ambos incluidos),
 * en formato `YYYY-MM`. Lanza un error si el formato es inválido o si `endMonth < startMonth`.
 */
export function countInclusiveMonths(startMonth: string, endMonth: string): number {
  const startMatch = MONTH_KEY_REGEX.exec(startMonth);
  const endMatch = MONTH_KEY_REGEX.exec(endMonth);
  if (!startMatch || !endMatch) {
    throw new Error(`levels: rango mensual inválido (${startMonth}..${endMonth}).`);
  }
  const startIndex = Number(startMatch[1]) * 12 + (Number(startMatch[2]) - 1);
  const endIndex = Number(endMatch[1]) * 12 + (Number(endMatch[2]) - 1);
  if (endIndex < startIndex) {
    throw new Error(`levels: el mes final (${endMonth}) es anterior al inicial (${startMonth}).`);
  }
  return endIndex - startIndex + 1;
}

/** Orden canónico de las 7 clases de activo disponibles en la máquina del tiempo. */
export const ALL_CAMPAIGN_ASSET_CLASSES: readonly AssetClass[] = [
  'global_equity',
  'sp500',
  'tech',
  'bonds',
  'gold',
  'defensive_equity',
  'cash',
];

/** Instrumentos reales en `api/_campaign/series.json`, revelados únicamente al terminar el nivel. */
export const CAMPAIGN_REVEALED_INSTRUMENTS_BY_CLASS: Readonly<
  Record<AssetClass, CampaignRevealedInstrument>
> = {
  global_equity: {
    assetClass: 'global_equity',
    label: CAMPAIGN_ASSET_LABELS.global_equity,
    proxyTicker: 'ACWI',
    instrumentName: 'iShares MSCI ACWI ETF (convertido a EUR)',
  },
  sp500: {
    assetClass: 'sp500',
    label: CAMPAIGN_ASSET_LABELS.sp500,
    proxyTicker: 'SPY',
    instrumentName: 'SPDR S&P 500 ETF Trust (convertido a EUR)',
  },
  tech: {
    assetClass: 'tech',
    label: CAMPAIGN_ASSET_LABELS.tech,
    proxyTicker: 'QQQ',
    instrumentName: 'Invesco QQQ Trust Nasdaq-100 (convertido a EUR)',
  },
  bonds: {
    assetClass: 'bonds',
    label: CAMPAIGN_ASSET_LABELS.bonds,
    proxyTicker: 'AGG',
    instrumentName: 'iShares Core U.S. Aggregate Bond ETF (convertido a EUR)',
  },
  gold: {
    assetClass: 'gold',
    label: CAMPAIGN_ASSET_LABELS.gold,
    proxyTicker: 'GLD',
    instrumentName: 'SPDR Gold Shares (convertido a EUR)',
  },
  defensive_equity: {
    assetClass: 'defensive_equity',
    label: CAMPAIGN_ASSET_LABELS.defensive_equity,
    proxyTicker: 'XLP',
    instrumentName: 'Consumer Staples Select Sector SPDR Fund (convertido a EUR)',
  },
  cash: {
    assetClass: 'cash',
    label: CAMPAIGN_ASSET_LABELS.cash,
    proxyTicker: 'BIL',
    instrumentName: 'SPDR Bloomberg 1-3 Month T-Bill ETF (convertido a EUR)',
  },
};

function buildAvailableAssets(classes: readonly AssetClass[]): readonly CampaignAssetOption[] {
  return classes.map((assetClass) => ({ ...CAMPAIGN_ASSET_OPTIONS[assetClass] }));
}

function buildRevealedInstruments(
  classes: readonly AssetClass[],
): readonly CampaignRevealedInstrument[] {
  return classes.map((assetClass) => ({ ...CAMPAIGN_REVEALED_INSTRUMENTS_BY_CLASS[assetClass] }));
}

interface RawHistoryLevelSeed {
  id: CampaignHistoryLevelId;
  order: number;
  publicTitle: string;
  publicDescription: string;
  startMonth: string;
  endMonth: string;
  maxDrawdownLimit: number;
  assetClasses: readonly AssetClass[];
  periodLabel: string;
  historicalTitle: string;
  historicalContext: string;
}

function defineHistoryLevel(seed: RawHistoryLevelSeed): CampaignHistoryLevelDefinition {
  const durationMonths = countInclusiveMonths(seed.startMonth, seed.endMonth);
  return {
    id: seed.id,
    kind: 'history',
    order: seed.order,
    publicTitle: seed.publicTitle,
    publicDescription: seed.publicDescription,
    initialCapital: CAMPAIGN_INITIAL_CAPITAL,
    monthlyContribution: CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION,
    durationMonths,
    durationDays: null,
    maxDrawdownLimit: seed.maxDrawdownLimit,
    availableAssets: buildAvailableAssets(seed.assetClasses),
    startMonth: seed.startMonth,
    endMonth: seed.endMonth,
    reveal: {
      startMonth: seed.startMonth,
      endMonth: seed.endMonth,
      periodLabel: seed.periodLabel,
      historicalTitle: seed.historicalTitle,
      historicalContext: seed.historicalContext,
      revealedInstruments: buildRevealedInstruments(seed.assetClasses),
    },
  };
}

/**
 * Los 5 niveles históricos de la máquina del tiempo, en orden estricto de desbloqueo:
 *  1. `2008` (`2008-03..2009-12`, 22 meses, límite de caída 30 %; bolsa mundial cayó ~40,7 % en EUR).
 *  2. `2011` (`2011-01..2012-12`, 24 meses, límite de caída 15 %; bolsa mundial cayó ~18,0 % en EUR).
 *  3. `2013-2017` (`2013-01..2017-12`, 60 meses, límite de caída 16 %; expansión con caída puntual ~13,9 %).
 *  4. `2020` (`2020-01..2021-12`, 24 meses, límite de caída 20 %; caída mensual del ~19,9 % y rápido rebote).
 *  5. `2022` (`2022-01..2023-12`, 24 meses, límite de caída 11 %; caída conjunta de bolsa ~11,7 %, bonos ~11,4 % y tecnología ~23,2 %).
 */
export const CAMPAIGN_HISTORY_LEVELS: readonly CampaignHistoryLevelDefinition[] = [
  defineHistoryLevel({
    id: 'nivel_1',
    order: 1,
    publicTitle: 'Nivel 1',
    publicDescription:
      'Escenario de 22 meses con 10.000 € iniciales y 300 € al mes. Para lograr la segunda estrella la caída máxima no debe superar el 30 %.',
    startMonth: '2008-03',
    endMonth: '2009-12',
    maxDrawdownLimit: 0.3,
    assetClasses: ALL_CAMPAIGN_ASSET_CLASSES,
    periodLabel: 'Marzo de 2008 a diciembre de 2009',
    historicalTitle: 'Crisis financiera global',
    historicalContext:
      'La crisis hipotecaria en Estados Unidos y la quiebra de Lehman Brothers en septiembre de 2008 paralizaron el crédito mundial. Entre mayo de 2008 y febrero de 2009 la bolsa mundial medida en euros cayó cerca de un 41 %, mientras los bonos con grado de inversión y el oro cerraron el periodo al alza antes del inicio de la recuperación bursátil en la primavera de 2009.',
  }),
  defineHistoryLevel({
    id: 'nivel_2',
    order: 2,
    publicTitle: 'Nivel 2',
    publicDescription:
      'Escenario de 24 meses con 10.000 € iniciales y 300 € al mes. Para lograr la segunda estrella la caída máxima no debe superar el 15 %.',
    startMonth: '2011-01',
    endMonth: '2012-12',
    maxDrawdownLimit: 0.15,
    assetClasses: ALL_CAMPAIGN_ASSET_CLASSES,
    periodLabel: 'Enero de 2011 a diciembre de 2012',
    historicalTitle: 'Crisis de deuda de la eurozona',
    historicalContext:
      'Las dudas sobre la solvencia de varios países europeos y la rebaja de calificación de la deuda estadounidense provocaron una caída del 18 % en la bolsa mundial en euros durante el verano de 2011. La tensión en las primas de riesgo se moderó en julio de 2012 tras el compromiso del Banco Central Europeo de respaldar al euro, dando paso a una recuperación gradual.',
  }),
  defineHistoryLevel({
    id: 'nivel_3',
    order: 3,
    publicTitle: 'Nivel 3',
    publicDescription:
      'Escenario de 60 meses con 10.000 € iniciales y 300 € al mes. Para lograr la segunda estrella la caída máxima no debe superar el 16 %.',
    startMonth: '2013-01',
    endMonth: '2017-12',
    maxDrawdownLimit: 0.16,
    assetClasses: ALL_CAMPAIGN_ASSET_CLASSES,
    periodLabel: 'Enero de 2013 a diciembre de 2017',
    historicalTitle: 'Expansión tranquila',
    historicalContext:
      'Cinco años de crecimiento económico moderado, tipos de interés cercanos a cero y baja volatilidad. La bolsa mundial en euros acumuló una subida superior al 80 % con una única corrección destacada cercana al 14 % en el verano de 2015, mientras la liquidez apenas rindió y el oro retrocedió tras las subidas de la década anterior.',
  }),
  defineHistoryLevel({
    id: 'nivel_4',
    order: 4,
    publicTitle: 'Nivel 4',
    publicDescription:
      'Escenario de 24 meses con 10.000 € iniciales y 300 € al mes. Para lograr la segunda estrella la caída máxima no debe superar el 20 %.',
    startMonth: '2020-01',
    endMonth: '2021-12',
    maxDrawdownLimit: 0.2,
    assetClasses: ALL_CAMPAIGN_ASSET_CLASSES,
    periodLabel: 'Enero de 2020 a diciembre de 2021',
    historicalTitle: 'Desplome y rebote de la pandemia',
    historicalContext:
      'Los confinamientos por la pandemia de COVID-19 provocaron en febrero y marzo de 2020 una caída cercana al 20 % en cierres mensuales de la bolsa mundial en euros. Los estímulos fiscales y monetarios impulsaron una recuperación rápida desde abril de 2020, encabezada por el sector tecnológico y la renta variable estadounidense durante 2020 y 2021.',
  }),
  defineHistoryLevel({
    id: 'nivel_5',
    order: 5,
    publicTitle: 'Nivel 5',
    publicDescription:
      'Escenario de 24 meses con 10.000 € iniciales y 300 € al mes. Para lograr la segunda estrella la caída máxima no debe superar el 11 %.',
    startMonth: '2022-01',
    endMonth: '2023-12',
    maxDrawdownLimit: 0.11,
    assetClasses: ALL_CAMPAIGN_ASSET_CLASSES,
    periodLabel: 'Enero de 2022 a diciembre de 2023',
    historicalTitle: 'Subida global de inflación y tipos',
    historicalContext:
      'El repunte de la inflación tras la reapertura económica y la crisis energética en Europa llevó a los bancos centrales a subir los tipos de interés al ritmo más rápido en cuatro décadas. En 2022 cayeron al mismo tiempo las acciones y los bonos —con descensos superiores al 23 % en tecnología en euros—, mientras el dólar fuerte y el oro amortiguaron parte del ajuste antes del rebote bursátil de 2023.',
  }),
];

/** Diccionario indexado por identificador de nivel histórico (`nivel_1`..`nivel_5`; opacos para no revelar el periodo histórico, SBX-28). */
export const CAMPAIGN_HISTORY_LEVELS_BY_ID: Readonly<
  Record<CampaignHistoryLevelId, CampaignHistoryLevelDefinition>
> = Object.fromEntries(CAMPAIGN_HISTORY_LEVELS.map((level) => [level.id, level])) as Record<
  CampaignHistoryLevelId,
  CampaignHistoryLevelDefinition
>;

const HISTORY_ID_SET = new Set<string>(CAMPAIGN_HISTORY_LEVEL_IDS);

/** Comprueba si una cadena corresponde a uno de los 5 niveles históricos de campaña. */
export function isCampaignHistoryLevelId(value: string): value is CampaignHistoryLevelId {
  return HISTORY_ID_SET.has(value);
}

/** Obtiene la definición completa en servidor de un nivel histórico por su identificador. */
export function getCampaignHistoryLevel(id: string): CampaignHistoryLevelDefinition | undefined {
  return isCampaignHistoryLevelId(id) ? CAMPAIGN_HISTORY_LEVELS_BY_ID[id] : undefined;
}

/**
 * Extrae únicamente los metadatos públicos seguros antes y durante la partida, descartando fechas
 * reales (`startMonth`, `endMonth`) y el bloque `reveal`.
 */
export function toPublicCampaignLevel(
  level: CampaignHistoryLevelDefinition | CampaignLiveChallengeDefinition,
): CampaignLevelPublicMeta {
  const base: CampaignLevelPublicMeta = {
    id: level.id,
    kind: level.kind,
    order: level.order,
    publicTitle: level.publicTitle,
    publicDescription: level.publicDescription,
    initialCapital: level.initialCapital,
    monthlyContribution: level.monthlyContribution,
    durationMonths: level.durationMonths,
    durationDays: level.durationDays,
    maxDrawdownLimit: level.maxDrawdownLimit,
    availableAssets: level.availableAssets.map((asset) => ({ ...asset })),
  };
  if (level.minAssetClasses !== undefined) {
    base.minAssetClasses = level.minAssetClasses;
  }
  return base;
}

/** Devuelve la lista ordenada de los 5 niveles históricos con solo sus metadatos públicos. */
export function listPublicCampaignHistoryLevels(): CampaignLevelPublicMeta[] {
  return CAMPAIGN_HISTORY_LEVELS.map(toPublicCampaignLevel);
}

// ─── Retos en vivo (SBX-25) ──────────────────────────────────────────────────

/**
 * Los 3 retos en vivo con precios reales de mercado en EUR (`SANDBOX_CATALOG`), capital único de
 * `10.000 €` y sin aportación mensual (`monthlyContribution = 0`):
 *  1. `live_2w`: 14 días naturales, exige al menos 3 clases de activo distintas al cierre, límite de caída 5 %.
 *  2. `live_1m`: 30 días naturales, límite de caída 8 %.
 *  3. `live_3m`: 90 días naturales, límite de caída 12 %.
 */
export const CAMPAIGN_LIVE_CHALLENGES: readonly CampaignLiveChallengeDefinition[] = [
  {
    id: 'live_2w',
    kind: 'live',
    order: 1,
    publicTitle: 'Reto de 2 semanas',
    publicDescription:
      'Reto en vivo de 14 días naturales con 10.000 € iniciales. Al cierre debes mantener al menos 3 clases de activo distintas en cartera y no superar una caída máxima del 5 % para lograr la segunda estrella.',
    initialCapital: CAMPAIGN_INITIAL_CAPITAL,
    monthlyContribution: CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION,
    durationMonths: null,
    durationDays: 14,
    maxDrawdownLimit: 0.05,
    minAssetClasses: 3,
    availableAssets: buildAvailableAssets(ALL_CAMPAIGN_ASSET_CLASSES),
  },
  {
    id: 'live_1m',
    kind: 'live',
    order: 2,
    publicTitle: 'Reto de 1 mes',
    publicDescription:
      'Reto en vivo de 30 días naturales con 10.000 € iniciales. Para lograr la segunda estrella la caída máxima no debe superar el 8 %.',
    initialCapital: CAMPAIGN_INITIAL_CAPITAL,
    monthlyContribution: CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION,
    durationMonths: null,
    durationDays: 30,
    maxDrawdownLimit: 0.08,
    availableAssets: buildAvailableAssets(ALL_CAMPAIGN_ASSET_CLASSES),
  },
  {
    id: 'live_3m',
    kind: 'live',
    order: 3,
    publicTitle: 'Reto de 3 meses',
    publicDescription:
      'Reto en vivo de 90 días naturales con 10.000 € iniciales. Para lograr la segunda estrella la caída máxima no debe superar el 12 %.',
    initialCapital: CAMPAIGN_INITIAL_CAPITAL,
    monthlyContribution: CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION,
    durationMonths: null,
    durationDays: 90,
    maxDrawdownLimit: 0.12,
    availableAssets: buildAvailableAssets(ALL_CAMPAIGN_ASSET_CLASSES),
  },
];

/** Diccionario indexado por identificador de reto en vivo (`live_2w`, `live_1m`, `live_3m`). */
export const CAMPAIGN_LIVE_CHALLENGES_BY_ID: Readonly<
  Record<CampaignLiveChallengeId, CampaignLiveChallengeDefinition>
> = Object.fromEntries(CAMPAIGN_LIVE_CHALLENGES.map((challenge) => [challenge.id, challenge])) as Record<
  CampaignLiveChallengeId,
  CampaignLiveChallengeDefinition
>;

const LIVE_CHALLENGE_ID_SET = new Set<string>(CAMPAIGN_LIVE_CHALLENGE_IDS);

/** Comprueba si una cadena corresponde a uno de los 3 retos en vivo (`live_2w`, `live_1m`, `live_3m`). */
export function isCampaignLiveChallengeId(value: string): value is CampaignLiveChallengeId {
  return LIVE_CHALLENGE_ID_SET.has(value);
}

/** Obtiene la definición de un reto en vivo por su identificador. */
export function getCampaignLiveChallenge(id: string): CampaignLiveChallengeDefinition | undefined {
  return isCampaignLiveChallengeId(id) ? CAMPAIGN_LIVE_CHALLENGES_BY_ID[id] : undefined;
}

/** Devuelve la lista ordenada de los 3 retos en vivo con sus metadatos públicos. */
export function listPublicCampaignLiveChallenges(): CampaignLevelPublicMeta[] {
  return CAMPAIGN_LIVE_CHALLENGES.map(toPublicCampaignLevel);
}
