// Genera la instantánea fija api/_campaign/series.json con precios mensuales en EUR desde 2006
// para la campaña de la máquina del tiempo (SBX-19).
//
// Uso:
//   node scripts/sandbox/generar-series.mjs
//
// Garantías:
//  - Lee los ETF de referencia directamente de ASSET_CLASS_PROXIES en api/history.ts.
//  - Convierte las series en USD a EUR con el cambio mensual de EURUSD=X del mismo mes.
//  - NO rellena ni interpola huecos (ej. meses previos al lanzamiento de ACWI o BIL): los deja
//    como null e informa de ellos tanto por consola como dentro del JSON.
//  - Excluye el mes en curso (vela incompleta) para guardar solo cierres mensuales cerrados.
//  - Escritura atómica (temporal + renombrado): si falla la descarga de cualquier serie o del
//    tipo de cambio, no se sobrescribe la instantánea anterior.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YahooFinance from 'yahoo-finance2';

const ROOT_DIR = fileURLToPath(new URL('../../', import.meta.url));
const HISTORY_API_PATH = path.join(ROOT_DIR, 'api', 'history.ts');
const OUTPUT_DIR = path.join(ROOT_DIR, 'api', '_campaign');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'series.json');

const START_MONTH = '2006-01';
const FX_SYMBOL = 'EURUSD=X';
const EXPECTED_ASSET_CLASSES = [
  'global_equity',
  'sp500',
  'tech',
  'bonds',
  'gold',
  'defensive_equity',
  'cash',
];

const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

/** Convierte una fecha en clave mensual 'YYYY-MM' (ajuste +12h igual que api/history.ts). */
function monthKey(dateInput) {
  const adjusted = new Date(new Date(dateInput).getTime() + 12 * 3600 * 1000);
  return `${adjusted.getUTCFullYear()}-${String(adjusted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Genera la lista consecutiva de meses 'YYYY-MM' entre desde y hasta (ambos incluidos). */
function buildMonthRange(fromMonth, toMonth) {
  const [startY, startM] = fromMonth.split('-').map(Number);
  const [endY, endM] = toMonth.split('-').map(Number);
  const out = [];
  let y = startY;
  let m = startM;
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Devuelve el mes anterior a la clave 'YYYY-MM'. */
function previousMonth(key) {
  const [y, m] = key.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Agrupa una lista ordenada de meses 'YYYY-MM' en rangos legibles ('2006-01..2008-02'). */
function compressMonthRanges(months) {
  if (months.length === 0) return [];
  const sorted = Array.from(new Set(months)).sort();
  const ranges = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    if (previousMonth(curr) === prev) {
      prev = curr;
      continue;
    }
    ranges.push(start === prev ? start : `${start}..${prev}`);
    start = curr;
    prev = curr;
  }
  ranges.push(start === prev ? start : `${start}..${prev}`);
  return ranges;
}

/** Redondea con decimales fijos para mantener el JSON compacto y auditable. */
function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Extrae el mapa ASSET_CLASS_PROXIES definido en api/history.ts como fuente única de verdad. */
async function readAssetClassProxies() {
  const source = await readFile(HISTORY_API_PATH, 'utf8');
  const match = source.match(/const\s+ASSET_CLASS_PROXIES[^=]*=\s*\{([\s\S]*?)\};/);
  if (!match) {
    throw new Error('No se encontró ASSET_CLASS_PROXIES en api/history.ts');
  }

  const proxies = {};
  for (const entry of match[1].matchAll(/([a-z0-9_]+)\s*:\s*'([^']+)'/gi)) {
    proxies[entry[1]] = entry[2].toUpperCase();
  }

  const missing = EXPECTED_ASSET_CLASSES.filter((cls) => !proxies[cls]);
  if (missing.length > 0) {
    throw new Error(`Faltan clases de activo en ASSET_CLASS_PROXIES: ${missing.join(', ')}`);
  }

  return proxies;
}

/**
 * Descarga velas mensuales cerradas de Yahoo Finance indexadas por 'YYYY-MM'.
 * Si usa `preferAdjClose = true`, toma adjclose (rentabilidad total) y avisa si algún mes
 * tuviera que usar close como respaldo.
 */
async function fetchMonthlyCloses(symbol, endMonth, { preferAdjClose }) {
  const chart = await yf.chart(
    symbol,
    { period1: `${START_MONTH}-01`, interval: '1mo' },
    { validateResult: false }
  );

  const currency = typeof chart?.meta?.currency === 'string'
    ? chart.meta.currency.trim().toUpperCase()
    : null;
  if (!currency) {
    throw new Error(`Yahoo Finance no devolvió divisa para ${symbol}`);
  }

  const quotes = Array.isArray(chart?.quotes) ? chart.quotes : [];
  if (quotes.length === 0) {
    throw new Error(`Yahoo Finance no devolvió velas mensuales para ${symbol}`);
  }

  const byMonth = new Map();
  const duplicateMonths = [];
  const invalidMonths = [];
  const closeFallbackMonths = [];

  for (const q of quotes) {
    if (!q?.date) continue;
    const key = monthKey(q.date);
    if (key < START_MONTH || key > endMonth) continue;

    const hasAdj = typeof q.adjclose === 'number' && Number.isFinite(q.adjclose) && q.adjclose > 0;
    const hasClose = typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0;
    const px = preferAdjClose ? (hasAdj ? q.adjclose : hasClose ? q.close : null) : (hasClose ? q.close : null);

    if (px === null) {
      invalidMonths.push(key);
      continue;
    }

    const ts = new Date(q.date).getTime();
    const prev = byMonth.get(key);
    if (prev) {
      duplicateMonths.push(key);
      if (ts < prev.ts) continue;
    }

    if (preferAdjClose && !hasAdj && hasClose) {
      closeFallbackMonths.push(key);
    }

    byMonth.set(key, { px, ts });
  }

  const closes = new Map();
  for (const [k, v] of byMonth.entries()) {
    closes.set(k, v.px);
  }

  return {
    symbol,
    currency,
    closes,
    duplicateMonths: Array.from(new Set(duplicateMonths)).sort(),
    invalidMonths: Array.from(new Set(invalidMonths)).sort(),
    closeFallbackMonths: Array.from(new Set(closeFallbackMonths)).sort(),
  };
}

async function main() {
  const now = new Date();
  const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const endMonth = previousMonth(currentMonth);
  const months = buildMonthRange(START_MONTH, endMonth);
  const snapshotDate = now.toISOString().slice(0, 10);

  const proxies = await readAssetClassProxies();
  console.log(`Generando instantánea de series (${START_MONTH} .. ${endMonth}, ${months.length} meses cerrados)...`);

  // 1. Descarga del tipo de cambio mensual EUR/USD (USD por 1 EUR).
  const fx = await fetchMonthlyCloses(FX_SYMBOL, endMonth, { preferAdjClose: false });
  if (fx.currency !== 'USD') {
    throw new Error(`Se esperaba divisa USD en ${FX_SYMBOL} y llegó ${fx.currency}`);
  }
  const cambioEurUsd = months.map((m) => {
    const rate = fx.closes.get(m);
    return typeof rate === 'number' ? roundTo(rate, 6) : null;
  });
  const fxGaps = months.filter((_, i) => cambioEurUsd[i] === null);

  // 2. Descarga y conversión a EUR de cada clase de activo.
  const series = {};
  const resumenHuecosSeries = {};
  let totalAvisos = 0;

  for (const assetClass of EXPECTED_ASSET_CLASSES) {
    const ticker = proxies[assetClass];
    const data = await fetchMonthlyCloses(ticker, endMonth, { preferAdjClose: true });

    if (data.currency !== 'USD' && data.currency !== 'EUR') {
      throw new Error(`Divisa no soportada para ${assetClass} (${ticker}): ${data.currency}`);
    }

    const huecosPorEtf = [];
    const huecosPorCambio = [];
    const preciosEur = months.map((m, i) => {
      const px = data.closes.get(m);
      if (typeof px !== 'number') {
        huecosPorEtf.push(m);
        return null;
      }
      if (data.currency === 'EUR') {
        return roundTo(px, 4);
      }
      const rate = fx.closes.get(m);
      if (typeof rate !== 'number' || rate <= 0) {
        huecosPorCambio.push(m);
        return null;
      }
      return roundTo(px / rate, 4);
    });

    const huecos = months.filter((_, i) => preciosEur[i] === null);
    const mesesConDato = months.filter((_, i) => preciosEur[i] !== null);
    const primerMesConDato = mesesConDato.length > 0 ? mesesConDato[0] : null;
    const ultimoMesConDato = mesesConDato.length > 0 ? mesesConDato[mesesConDato.length - 1] : null;

    series[assetClass] = {
      ticker,
      divisaOrigen: data.currency,
      tipoPrecio: data.closeFallbackMonths.length === 0 ? 'adjclose' : 'adjclose (con respaldo a close)',
      primerMesConDato,
      ultimoMesConDato,
      mesesConDato: mesesConDato.length,
      huecos,
      ...(huecosPorCambio.length > 0 ? { huecosPorCambio } : {}),
      ...(data.closeFallbackMonths.length > 0 ? { mesesRespaldoClose: data.closeFallbackMonths } : {}),
      ...(data.duplicateMonths.length > 0 ? { mesesDuplicadosEnFuente: data.duplicateMonths } : {}),
      ...(data.invalidMonths.length > 0 ? { mesesInvalidosEnFuente: data.invalidMonths } : {}),
      preciosEur,
    };

    if (huecos.length > 0) {
      resumenHuecosSeries[assetClass] = {
        ticker,
        total: huecos.length,
        rangos: compressMonthRanges(huecos),
        ...(huecosPorCambio.length > 0 ? { porCambioEurUsd: huecosPorCambio.length } : {}),
      };
      totalAvisos += huecos.length;
    }

    const rangosTxt = huecos.length > 0 ? compressMonthRanges(huecos).join(', ') : 'sin huecos';
    console.log(
      `  - ${assetClass.padEnd(16)} (${ticker}, ${data.currency}): ` +
      `${mesesConDato.length}/${months.length} meses [${primerMesConDato ?? '—'} .. ${ultimoMesConDato ?? '—'}] | ` +
      `huecos: ${huecos.length} (${rangosTxt})`
    );
    if (huecosPorCambio.length > 0) {
      console.warn(`    ! ${assetClass}: ${huecosPorCambio.length} meses sin cambio EUR/USD: ${compressMonthRanges(huecosPorCambio).join(', ')}`);
    }
    if (data.closeFallbackMonths.length > 0) {
      console.warn(`    ! ${assetClass}: ${data.closeFallbackMonths.length} meses usaron close por ausencia de adjclose.`);
    }
    if (data.duplicateMonths.length > 0) {
      console.warn(`    ! ${assetClass}: velas duplicadas en fuente (${data.duplicateMonths.join(', ')}), se tomó la más reciente.`);
    }
    if (data.invalidMonths.length > 0) {
      console.warn(`    ! ${assetClass}: velas con precio nulo o no positivo (${data.invalidMonths.join(', ')}).`);
    }
  }

  console.log(
    `  - ${FX_SYMBOL.padEnd(16)} (USD por 1 EUR): ` +
    `${months.length - fxGaps.length}/${months.length} meses | ` +
    `huecos: ${fxGaps.length} (${fxGaps.length > 0 ? compressMonthRanges(fxGaps).join(', ') : 'sin huecos'})`
  );

  const snapshot = {
    generado: now.toISOString(),
    fechaInstantanea: snapshotDate,
    fuente: {
      nombre: 'yahoo-finance2',
      metodo: 'chart (interval=1mo, precio ajustado adjclose con respaldo a close si falta)',
      referenciaEtf: 'ASSET_CLASS_PROXIES en api/history.ts',
      divisaObjetivo: 'EUR',
      simboloCambioUsdEur: FX_SYMBOL,
      formulaConversion: 'precioEur = precioUsd / eurusdDelMes',
      notas: [
        'Las claves YYYY-MM corresponden al cierre del mes indicado (mismo ajuste +12h que api/history.ts).',
        'El mes en curso se excluye para almacenar únicamente cierres mensuales cerrados.',
        'Los huecos se conservan como null y no se rellenan ni se interpolan.',
        'En EURUSD=X Yahoo Finance publica el cierre de fin de mes (ocasionalmente del penúltimo día hábil).',
        'Los precios ajustados (adjclose) reflejan dividendos y splits del ETF de referencia; no incluyen comisiones ni impuestos.',
      ],
    },
    rango: {
      desde: START_MONTH,
      hasta: endMonth,
      totalMeses: months.length,
    },
    resumenHuecos: {
      politica: 'sin_relleno',
      cambioEurUsd: {
        simbolo: FX_SYMBOL,
        total: fxGaps.length,
        rangos: compressMonthRanges(fxGaps),
      },
      seriesConHuecos: resumenHuecosSeries,
    },
    meses: months,
    cambioEurUsd,
    series,
  };

  await mkdir(OUTPUT_DIR, { recursive: true });
  const tmpPath = `${OUTPUT_PATH}.tmp`;
  await writeFile(tmpPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  await rename(tmpPath, OUTPUT_PATH);

  const { size } = await stat(OUTPUT_PATH);
  console.log(`Instantánea escrita en ${path.relative(ROOT_DIR, OUTPUT_PATH)} (${(size / 1024).toFixed(1)} KB).`);
  if (totalAvisos > 0 || fxGaps.length > 0) {
    console.log('Nota: los huecos indicados se han mantenido como null (sin relleno ni interpolación).');
  }
}

main().catch((err) => {
  console.error('Error generando api/_campaign/series.json:', err);
  process.exitCode = 1;
});
