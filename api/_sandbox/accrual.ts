// Orquestador en servidor del devengo al abrir (`accrueOnOpen`, SBX-11).
//
// Conecta el motor puro `src/engine/sandbox/accrual.ts` con:
//  - El proveedor de eventos corporativos de Yahoo Finance (`SandboxCorporateEventsProvider`),
//    consultando únicamente los ETFs relevantes de la cartera con divisa EUR verificada.
//  - La persistencia atómica `store.appendOperations` (`sandbox_append_operations` con `FOR UPDATE`),
//    guardando todas las operaciones vencidas (aportaciones, dividendos y custodia) en un solo lote
//    en orden cronológico real.
import { getSandboxEtf, isSandboxTicker } from '../../src/data/sandboxCatalog.js';
import {
  closedQuartersBetween,
  custodyIdempotencyKey,
  planPortfolioAccrual,
  shouldAccruePortfolio,
} from '../../src/engine/sandbox/accrual.js';
import type { TickerCorporateEvents } from '../../src/engine/sandbox/accrual.js';
import { resolvePortfolioStartedAt } from '../../src/engine/sandbox/contributions.js';
import { deriveLedgerState } from '../../src/engine/sandbox/ledger.js';
import type { IsoDateTime, LedgerOperation, SandboxPortfolio } from '../../src/types/sandbox.js';
import type { SandboxCorporateEventsProvider } from './quotes.js';
import type { AccrualContext, AccrualSummary } from './service.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export interface CorporateEventsLookupTarget {
  ticker: string;
  /** Primera fecha de compra del ETF en la cartera (se consulta Yahoo desde 1 día antes hasta `now`). */
  from: IsoDateTime;
}

/**
 * Determina qué tickers del libro necesitan consulta de eventos corporativos en Yahoo Finance:
 *  - ETFs de distribución (`dividendPolicy === 'dist'`) comprados alguna vez (para dividendos).
 *  - ETFs con posición actualmente abierta (para detectar splits sobre lotes vivos).
 *  - En `traditional_bank`, ETFs comprados cuando existen trimestres cerrados pendientes de custodia
 *    (para valorar la cartera a cierre de trimestre con cierres históricos en EUR).
 */
export function selectTickersForCorporateEvents(
  portfolio: SandboxPortfolio,
  operations: readonly LedgerOperation[],
  now: IsoDateTime,
  options: { allowCampaignLive?: boolean } = {},
): CorporateEventsLookupTarget[] {
  const isEligible =
    shouldAccruePortfolio(portfolio) ||
    (options.allowCampaignLive === true &&
      portfolio.mode === 'campaign_live' &&
      portfolio.status === 'active');
  if (!isEligible) return [];

  const derived = deriveLedgerState(operations, { isKnownTicker: isSandboxTicker });
  const openTickers = new Set<string>(
    derived.ok ? derived.state.positions.map((p) => p.ticker) : [],
  );

  const startedAt = resolvePortfolioStartedAt(portfolio, operations);
  const closedQuarters = closedQuartersBetween(startedAt, now);
  const existingKeys = new Set(operations.map((op) => op.idempotencyKey));
  const needsHistoricalClosesForCustody =
    portfolio.brokerId === 'traditional_bank' &&
    closedQuarters.some((q) => !existingKeys.has(custodyIdempotencyKey(q)));

  const earliestBuyMsByTicker = new Map<string, number>();
  for (const op of operations) {
    if (op.type !== 'buy') continue;
    const ms = Date.parse(op.executedAt);
    if (!Number.isFinite(ms)) continue;
    const prev = earliestBuyMsByTicker.get(op.ticker);
    if (prev === undefined || ms < prev) {
      earliestBuyMsByTicker.set(op.ticker, ms);
    }
  }

  const targets: CorporateEventsLookupTarget[] = [];
  for (const [ticker, firstBuyMs] of earliestBuyMsByTicker.entries()) {
    const etf = getSandboxEtf(ticker);
    if (!etf) continue;

    const isDist = etf.dividendPolicy === 'dist';
    const isOpen = openTickers.has(ticker);
    if (!isDist && !isOpen && !needsHistoricalClosesForCustody) continue;

    const paddedFromIso = new Date(Math.max(0, firstBuyMs - ONE_DAY_MS)).toISOString();
    targets.push({ ticker, from: paddedFromIso });
  }

  return targets;
}

/**
 * Ejecuta el devengo automático al abrir o antes de operar sobre una cartera activa del sandbox.
 * Es estrictamente idempotente: dos llamadas seguidas con el mismo reloj devuelven `appliedCount: 0`
 * en la segunda y exactamente el mismo estado al céntimo.
 */
export async function accrueSandboxPortfolioOnOpen(
  ctx: AccrualContext,
): Promise<{ operations: LedgerOperation[]; accrual: AccrualSummary }> {
  if (!shouldAccruePortfolio(ctx.portfolio)) {
    return {
      operations: ctx.operations,
      accrual: {
        appliedCount: 0,
        deferredCustody: 0,
        warnings: [],
        splitWarnings: [],
      },
    };
  }

  const corporateEventsByTicker: Record<string, TickerCorporateEvents> = {};
  const providerWarnings: string[] = [];

  const eventsProvider: SandboxCorporateEventsProvider | undefined = ctx.events;
  if (eventsProvider) {
    const targets = selectTickersForCorporateEvents(ctx.portfolio, ctx.operations, ctx.now);
    await Promise.all(
      targets.map(async (target) => {
        const res = await eventsProvider.getCorporateEvents(target.ticker, {
          from: target.from,
          to: ctx.now,
        });
        if (res.ok) {
          corporateEventsByTicker[target.ticker] = {
            ticker: res.events.ticker,
            dividends: res.events.dividends,
            splits: res.events.splits,
            closes: res.events.closes,
          };
        } else {
          providerWarnings.push(res.reason);
        }
      }),
    );
  }

  const plan = planPortfolioAccrual({
    portfolio: ctx.portfolio,
    existingOperations: ctx.operations,
    now: ctx.now,
    corporateEventsByTicker,
    initialWarnings: providerWarnings,
  });

  if (plan.newOperations.length === 0) {
    return {
      operations: ctx.operations,
      accrual: {
        appliedCount: 0,
        deferredCustody: plan.deferredCustody,
        warnings: plan.warnings,
        splitWarnings: plan.splitWarnings,
      },
    };
  }

  // Persistencia atómica en un único llamado a `store.appendOperations` (`FOR UPDATE` en Supabase).
  const appendRes = await ctx.store.appendOperations({
    userId: ctx.userId,
    portfolioId: ctx.portfolio.id,
    operations: plan.newOperations,
  });

  if (!appendRes.ok) {
    if (appendRes.code === 'portfolio_not_active') {
      return {
        operations: ctx.operations,
        accrual: {
          appliedCount: 0,
          deferredCustody: 0,
          warnings: [...plan.warnings, appendRes.reason],
          splitWarnings: plan.splitWarnings,
        },
      };
    }
    throw new Error(`No se pudo guardar el devengo de la cartera: ${appendRes.reason}`);
  }

  const updatedOperations = await ctx.store.listOperations(ctx.userId, ctx.portfolio.id);

  return {
    operations: updatedOperations,
    accrual: {
      appliedCount: appendRes.inserted.length,
      deferredCustody: plan.deferredCustody,
      warnings: plan.warnings,
      splitWarnings: plan.splitWarnings,
    },
  };
}
