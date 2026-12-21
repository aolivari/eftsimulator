// Obtención y validación estricta de precios en EUR en el servidor para el sandbox (SBX-10).
//
// Reglas de negocio y seguridad:
//  - Solo se admiten tickers presentes en `SANDBOX_CATALOG` (SBX-02).
//  - Siempre se consulta el `yahooSymbol` exacto en bolsa europea (`.DE`, `.MI`, `.AS`, `.PA`),
//    nunca símbolos sin sufijo ni candidatos en otras divisas.
//  - Si Yahoo Finance no devuelve un precio finito > 0 o la divisa devuelta no es explícitamente `EUR`,
//    la cotización se rechaza (sin fallback a `EUR`).
//  - Con mercado cerrado se utiliza el último cierre disponible (`regularMarketPrice`) informando de
//    su fecha/hora exacta (`priceAsOf`) y del estado del mercado (`marketState`, `isMarketOpen`).
//  - El precio se normaliza a 4 decimales (`roundShares`) para coincidir con `numeric(18, 4)` en Supabase.
import YahooFinance from 'yahoo-finance2';
import { getSandboxEtf } from '../../src/data/sandboxCatalog.js';
import type { SandboxCatalogEtf } from '../../src/data/sandboxCatalog.js';
import type { BenchmarkPricePoint } from '../../src/engine/sandbox/benchmark.js';
import type { DividendEvent } from '../../src/engine/sandbox/dividends.js';
import { roundShares } from '../../src/engine/sandbox/ledger.js';
import type { CorporateSplitEvent, EUR, IsoDateTime } from '../../src/types/sandbox.js';

export interface SandboxMarketQuote {
  ticker: string;
  yahooSymbol: string;
  /** Precio por participación en EUR fijado por el servidor (máximo 4 decimales). */
  price: EUR;
  currency: 'EUR';
  /** Fecha/instante del precio en Yahoo Finance (en mercado cerrado, instante del último cierre). */
  priceAsOf: IsoDateTime;
  /** Estado del mercado reportado por Yahoo (`REGULAR`, `CLOSED`, `PRE`, `POST`...). */
  marketState: string;
  /** `true` solo cuando la bolsa europea está en sesión abierta (`REGULAR`). */
  isMarketOpen: boolean;
  exchange: string | null;
}

export interface YahooQuoteLike {
  regularMarketPrice?: unknown;
  currency?: unknown;
  regularMarketTime?: unknown;
  marketState?: unknown;
  fullExchangeName?: unknown;
  exchange?: unknown;
}

export type QuoteRejectionCode = 'unknown_ticker' | 'price_unavailable' | 'invalid_currency';

export type QuoteValidationResult =
  | { ok: true; quote: SandboxMarketQuote }
  | { ok: false; code: QuoteRejectionCode; status: 400 | 422 | 502; reason: string };

export type YahooQuoteFetcher = (yahooSymbol: string) => Promise<YahooQuoteLike | null | undefined>;

export interface SandboxQuoteProvider {
  getQuote(ticker: string, nowIso?: IsoDateTime): Promise<QuoteValidationResult>;
}

/** Convierte `regularMarketTime` de Yahoo Finance (Date, epoch en s/ms o ISO) a ISO 8601 UTC. */
export function parseYahooMarketTime(rawTime: unknown, fallbackIso: IsoDateTime): IsoDateTime {
  if (rawTime instanceof Date && !Number.isNaN(rawTime.getTime())) {
    return rawTime.toISOString();
  }
  if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
    // Segundos Unix (< año 5138 en segundos) frente a milisegundos.
    const ms = rawTime < 1e11 ? rawTime * 1000 : rawTime;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof rawTime === 'string' && rawTime.trim() !== '') {
    const trimmed = rawTime.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        const ms = num < 1e11 ? num * 1000 : num;
        const d = new Date(ms);
        if (!Number.isNaN(d.getTime())) return d.toISOString();
      }
    }
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallbackIso;
}

/**
 * Valida de forma pura la cotización devuelta por Yahoo Finance para un ETF del catálogo cerrado.
 * Rechaza cualquier ausencia de precio, precios <= 0 / no finitos o divisas distintas de `EUR`.
 */
export function validateYahooEurQuote(
  etf: SandboxCatalogEtf,
  rawQuote: YahooQuoteLike | null | undefined,
  fetchedAtIso: IsoDateTime,
): QuoteValidationResult {
  const rawPrice = rawQuote?.regularMarketPrice;
  if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice <= 0) {
    return {
      ok: false,
      code: 'price_unavailable',
      status: 502,
      reason: `No hay precio disponible en este momento para ${etf.ticker} (${etf.yahooSymbol}).`,
    };
  }

  const rawCurrency = typeof rawQuote?.currency === 'string' ? rawQuote.currency.trim().toUpperCase() : '';
  if (rawCurrency !== 'EUR') {
    return {
      ok: false,
      code: 'invalid_currency',
      status: 422,
      reason: rawCurrency
        ? `La cotización de ${etf.ticker} (${etf.yahooSymbol}) no está en euros (divisa recibida: ${rawCurrency}).`
        : `No se pudo verificar que la cotización de ${etf.ticker} (${etf.yahooSymbol}) esté en euros.`,
    };
  }

  const price = roundShares(rawPrice);
  if (!Number.isFinite(price) || price <= 0) {
    return {
      ok: false,
      code: 'price_unavailable',
      status: 502,
      reason: `El precio recibido para ${etf.ticker} (${etf.yahooSymbol}) no es válido.`,
    };
  }

  const marketState =
    typeof rawQuote?.marketState === 'string' && rawQuote.marketState.trim() !== ''
      ? rawQuote.marketState.trim().toUpperCase()
      : 'CLOSED';

  const exchange =
    typeof rawQuote?.fullExchangeName === 'string' && rawQuote.fullExchangeName.trim() !== ''
      ? rawQuote.fullExchangeName.trim()
      : typeof rawQuote?.exchange === 'string' && rawQuote.exchange.trim() !== ''
        ? rawQuote.exchange.trim()
        : null;

  return {
    ok: true,
    quote: {
      ticker: etf.ticker,
      yahooSymbol: etf.yahooSymbol,
      price,
      currency: 'EUR',
      priceAsOf: parseYahooMarketTime(rawQuote?.regularMarketTime, fetchedAtIso),
      marketState,
      isMarketOpen: marketState === 'REGULAR',
      exchange,
    },
  };
}

let defaultYfClient: InstanceType<typeof YahooFinance> | null = null;

function getYfClient(): InstanceType<typeof YahooFinance> {
  if (!defaultYfClient) {
    defaultYfClient = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
  }
  return defaultYfClient;
}

function getDefaultYahooFetcher(): YahooQuoteFetcher {
  const client = getYfClient();
  return async (yahooSymbol: string) => {
    const quote = await client.quote(yahooSymbol, {}, { validateResult: false });
    return (quote ?? null) as YahooQuoteLike | null;
  };
}

/**
 * Crea un proveedor de cotizaciones en EUR respaldado por `SANDBOX_CATALOG` y un fetcher de Yahoo
 * (inyectable en tests para simular mercados cerrados, caídas o divisas no permitidas).
 */
export function createYahooQuoteProvider(
  fetcher: YahooQuoteFetcher = getDefaultYahooFetcher(),
): SandboxQuoteProvider {
  return {
    async getQuote(rawTicker: string, nowIso: IsoDateTime = new Date().toISOString()): Promise<QuoteValidationResult> {
      const clean = typeof rawTicker === 'string' ? rawTicker.trim().toUpperCase() : '';
      if (!clean) {
        return {
          ok: false,
          code: 'unknown_ticker',
          status: 400,
          reason: 'Falta el ticker del ETF.',
        };
      }
      const etf = getSandboxEtf(clean);
      if (!etf) {
        return {
          ok: false,
          code: 'unknown_ticker',
          status: 400,
          reason: `El ETF ${clean} no pertenece al catálogo del simulador.`,
        };
      }

      try {
        const rawQuote = await fetcher(etf.yahooSymbol);
        return validateYahooEurQuote(etf, rawQuote, nowIso);
      } catch {
        return {
          ok: false,
          code: 'price_unavailable',
          status: 502,
          reason: `No se pudo consultar el precio de ${etf.ticker} (${etf.yahooSymbol}) en Yahoo Finance.`,
        };
      }
    },
  };
}

// ─── Eventos corporativos de Yahoo Finance: dividendos, splits y cierres (SBX-11) ───

export interface YahooChartDividendLike {
  date?: unknown;
  amount?: unknown;
}

export interface YahooChartSplitLike {
  date?: unknown;
  numerator?: unknown;
  denominator?: unknown;
  splitRatio?: unknown;
}

export interface YahooChartQuoteLike {
  date?: unknown;
  close?: unknown;
}

export interface YahooChartLike {
  meta?: {
    currency?: unknown;
    symbol?: unknown;
  };
  events?: {
    dividends?: ReadonlyArray<YahooChartDividendLike> | Readonly<Record<string, YahooChartDividendLike>> | null;
    splits?: ReadonlyArray<YahooChartSplitLike> | Readonly<Record<string, YahooChartSplitLike>> | null;
  } | null;
  quotes?: ReadonlyArray<YahooChartQuoteLike> | null;
}

export interface CorporateEventsWindow {
  from: IsoDateTime;
  to: IsoDateTime;
}

export interface ValidatedCorporateEvents {
  ticker: string;
  yahooSymbol: string;
  currency: 'EUR';
  dividends: DividendEvent[];
  splits: CorporateSplitEvent[];
  closes: BenchmarkPricePoint[];
}

export type CorporateEventsRejectionCode = 'unknown_ticker' | 'invalid_currency' | 'events_unavailable';

export type CorporateEventsValidationResult =
  | { ok: true; events: ValidatedCorporateEvents }
  | { ok: false; code: CorporateEventsRejectionCode; reason: string };

export type YahooChartFetcher = (
  yahooSymbol: string,
  window: CorporateEventsWindow,
) => Promise<YahooChartLike | null | undefined>;

export interface SandboxCorporateEventsProvider {
  getCorporateEvents(
    ticker: string,
    window: CorporateEventsWindow,
  ): Promise<CorporateEventsValidationResult>;
}

/** Convierte una fecha de evento de Yahoo (Date, epoch en s/ms o ISO) a ISO 8601 UTC, o `null` si no es válida. */
export function parseYahooEventTime(rawTime: unknown): IsoDateTime | null {
  if (rawTime instanceof Date && !Number.isNaN(rawTime.getTime())) {
    return rawTime.toISOString();
  }
  if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
    const ms = rawTime < 1e11 ? rawTime * 1000 : rawTime;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof rawTime === 'string' && rawTime.trim() !== '') {
    const trimmed = rawTime.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        const ms = num < 1e11 ? num * 1000 : num;
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      }
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function normalizeEventList<T>(
  raw: ReadonlyArray<T> | Readonly<Record<string, T>> | null | undefined,
): T[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return [...raw];
  if (typeof raw === 'object') return Object.values(raw);
  return [];
}

/**
 * Valida y normaliza la respuesta de `yahooFinance.chart(..., { events: 'div,splits' })` en EUR.
 * Si Yahoo devuelve otra divisa (p. ej. USD o GBP) o no informa la divisa, rechaza el resultado
 * con motivo explícito en español sin inventar ningún tipo de cambio.
 */
export function validateYahooCorporateEvents(
  etf: SandboxCatalogEtf,
  rawChart: YahooChartLike | null | undefined,
): CorporateEventsValidationResult {
  if (!rawChart || typeof rawChart !== 'object') {
    return {
      ok: false,
      code: 'events_unavailable',
      reason: `No se pudieron obtener los eventos corporativos de ${etf.ticker} (${etf.yahooSymbol}) en Yahoo Finance.`,
    };
  }

  const rawCurrency =
    typeof rawChart.meta?.currency === 'string' ? rawChart.meta.currency.trim().toUpperCase() : '';
  if (rawCurrency !== 'EUR') {
    return {
      ok: false,
      code: 'invalid_currency',
      reason: rawCurrency
        ? `Se omitieron los dividendos y eventos corporativos de ${etf.ticker} (${etf.yahooSymbol}) porque Yahoo Finance devolvió la divisa ${rawCurrency} en lugar de EUR.`
        : `Se omitieron los dividendos y eventos corporativos de ${etf.ticker} (${etf.yahooSymbol}) porque Yahoo Finance no confirmó que estén en EUR.`,
    };
  }

  const dividendsByExIso = new Map<string, DividendEvent>();
  for (const item of normalizeEventList(rawChart.events?.dividends)) {
    const exDate = parseYahooEventTime(item?.date);
    const amount = item?.amount;
    if (!exDate || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      continue;
    }
    dividendsByExIso.set(exDate, {
      ticker: etf.ticker,
      exDate,
      amountPerShare: amount,
    });
  }
  const dividends = [...dividendsByExIso.values()].sort(
    (a, b) => Date.parse(a.exDate) - Date.parse(b.exDate),
  );

  const splitsByKey = new Map<string, CorporateSplitEvent>();
  for (const item of normalizeEventList(rawChart.events?.splits)) {
    const date = parseYahooEventTime(item?.date);
    const numerator = item?.numerator;
    const denominator = item?.denominator;
    if (
      !date ||
      typeof numerator !== 'number' ||
      typeof denominator !== 'number' ||
      !Number.isFinite(numerator) ||
      !Number.isFinite(denominator) ||
      numerator <= 0 ||
      denominator <= 0
    ) {
      continue;
    }
    const ratio = numerator / denominator;
    if (Math.abs(ratio - 1) <= 1e-9) continue;

    const splitRatio =
      typeof item?.splitRatio === 'string' && item.splitRatio.trim() !== ''
        ? item.splitRatio.trim()
        : `${numerator}:${denominator}`;

    splitsByKey.set(`${date}|${numerator}:${denominator}`, {
      date,
      numerator,
      denominator,
      ratio,
      splitRatio,
    });
  }
  const splits = [...splitsByKey.values()].sort(
    (a, b) => Date.parse(a.date) - Date.parse(b.date),
  );

  const closes: BenchmarkPricePoint[] = [];
  if (Array.isArray(rawChart.quotes)) {
    for (const q of rawChart.quotes) {
      const date = parseYahooEventTime(q?.date);
      const rawClose = q?.close;
      if (!date || typeof rawClose !== 'number' || !Number.isFinite(rawClose) || rawClose <= 0) {
        continue;
      }
      const price = roundShares(rawClose);
      if (price > 0) {
        closes.push({ date, price });
      }
    }
  }
  closes.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  return {
    ok: true,
    events: {
      ticker: etf.ticker,
      yahooSymbol: etf.yahooSymbol,
      currency: 'EUR',
      dividends,
      splits,
      closes,
    },
  };
}

function getDefaultYahooChartFetcher(): YahooChartFetcher {
  const client = getYfClient();
  return async (yahooSymbol: string, window: CorporateEventsWindow) => {
    const rawFromMs = Date.parse(window.from);
    const rawToMs = Date.parse(window.to);
    const fromMs = Number.isFinite(rawFromMs) ? rawFromMs : 0;
    // `yahooFinance.chart()` lanza error si `Math.floor(period1/1000) === Math.floor(period2/1000)`.
    const toMs = Number.isFinite(rawToMs) ? Math.max(rawToMs, fromMs + 60_000) : fromMs + 60_000;

    const chart = await client.chart(
      yahooSymbol,
      {
        period1: new Date(fromMs),
        period2: new Date(toMs),
        interval: '1d',
        events: 'div,splits',
      },
      { validateResult: false },
    );
    return (chart ?? null) as YahooChartLike | null;
  };
}

/**
 * Crea el proveedor de eventos corporativos (dividendos, splits y cierres diarios) en EUR
 * respaldado por `yahooFinance.chart(yahooSymbol, { period1, period2, events: 'div,splits' })`.
 */
export function createYahooCorporateEventsProvider(
  chartFetcher: YahooChartFetcher = getDefaultYahooChartFetcher(),
): SandboxCorporateEventsProvider {
  return {
    async getCorporateEvents(
      rawTicker: string,
      window: CorporateEventsWindow,
    ): Promise<CorporateEventsValidationResult> {
      const clean = typeof rawTicker === 'string' ? rawTicker.trim().toUpperCase() : '';
      if (!clean) {
        return {
          ok: false,
          code: 'unknown_ticker',
          reason: 'Falta el ticker del ETF al consultar eventos corporativos.',
        };
      }
      const etf = getSandboxEtf(clean);
      if (!etf) {
        return {
          ok: false,
          code: 'unknown_ticker',
          reason: `El ETF ${clean} no pertenece al catálogo del simulador.`,
        };
      }

      try {
        const rawChart = await chartFetcher(etf.yahooSymbol, window);
        return validateYahooCorporateEvents(etf, rawChart);
      } catch {
        return {
          ok: false,
          code: 'events_unavailable',
          reason: `No se pudieron consultar los eventos corporativos de ${etf.ticker} (${etf.yahooSymbol}) en Yahoo Finance; se reintentará en la próxima apertura.`,
        };
      }
    },
  };
}
