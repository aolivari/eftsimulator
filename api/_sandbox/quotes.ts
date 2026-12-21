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
import { roundShares } from '../../src/engine/sandbox/ledger.js';
import type { EUR, IsoDateTime } from '../../src/types/sandbox.js';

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

function getDefaultYahooFetcher(): YahooQuoteFetcher {
  if (!defaultYfClient) {
    defaultYfClient = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
  }
  const client = defaultYfClient;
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
