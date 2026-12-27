import { useMemo } from 'react';
import { AlertTriangle, ArrowRight, Info } from 'lucide-react';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { getSandboxEtf } from '../../../data/sandboxCatalog';
import { roundEur } from '../../../engine/sandbox/ledger';
import { summarizeCosts } from '../../../engine/sandbox/metrics';
import { Badge, Button, Card, GlossaryPanel, HelpTooltip, ViewTemplate } from '../../../shared/ui';
import { NUMBER_LOCALE } from '../../../shared/utils';
import { SHARES_DECIMALS } from '../../../types';
import { SANDBOX_GLOSSARY_ITEMS, SANDBOX_HELP } from '../constants/helpTexts';
import type { SandboxPortfolioPanelProps } from '../types';

const PRICE_DATE_FORMAT = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function cleanZero(value: number, epsilon = 0.005): number {
  return Math.abs(value) < epsilon ? 0 : value;
}

function formatEur(value: number): string {
  const clean = cleanZero(value);
  return clean.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatSignedEur(value: number): string {
  const clean = cleanZero(value);
  if (clean === 0) return `${formatEur(0)} €`;
  const sign = clean > 0 ? '+' : '−';
  return `${sign}${formatEur(Math.abs(clean))} €`;
}

function formatSignedPercent(value: number): string {
  const clean = cleanZero(value);
  if (clean === 0) {
    return `${(0).toLocaleString(NUMBER_LOCALE, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} %`;
  }
  const sign = clean > 0 ? '+' : '−';
  const formatted = Math.abs(clean).toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${formatted} %`;
}

function formatPriceEur(value: number): string {
  return value.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

function formatShares(value: number): string {
  return value.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: SHARES_DECIMALS,
    maximumFractionDigits: SHARES_DECIMALS,
  });
}

/** `23 dic 2026, 17:35`. Si no cabe en una línea baja la hora; la fecha no se parte. */
function formatDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return PRICE_DATE_FORMAT.format(parsed).replace(/ (?=.*,)/g, '\u00a0');
}

function formatDateOnly(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return SHORT_DATE_FORMAT.format(parsed);
}

function resultToneOnDark(value: number): string {
  const clean = cleanZero(value);
  if (clean > 0) return 'text-[#5b9bff]';
  if (clean < 0) return 'text-[#ff8a80]';
  return 'text-slate-400';
}

function resultToneOnLight(value: number): string {
  const clean = cleanZero(value);
  if (clean > 0) return 'text-emerald-700';
  if (clean < 0) return 'text-rose-700';
  return 'text-slate-500';
}

export function SandboxPortfolioPanel({
  snapshot,
  onNavigateSection,
  chartSlot,
}: SandboxPortfolioPanelProps) {
  const { portfolio, operations, state, valuation, taxes, taxNote } = snapshot;

  const brokerName = useMemo(
    () => BROKER_CONFIGS.find((b) => b.id === portfolio.brokerId)?.name ?? portfolio.brokerId,
    [portfolio.brokerId],
  );

  const costs = useMemo(
    () => summarizeCosts(operations, taxes.provision),
    [operations, taxes.provision],
  );

  const globalResult = roundEur(valuation.totalValue - state.totalDeposited);
  const globalResultPct =
    state.totalDeposited > 0 ? (globalResult / state.totalDeposited) * 100 : 0;

  const missingSet = useMemo(
    () => new Set(valuation.missingPrices.map((t) => t.toUpperCase())),
    [valuation.missingPrices],
  );

  const positionRows = useMemo(() => {
    return state.positions.map((pos) => {
      const catalogEtf = getSandboxEtf(pos.ticker);
      const quote = valuation.quotes[pos.ticker];
      const isMissingPrice =
        missingSet.has(pos.ticker.toUpperCase()) ||
        !quote ||
        !Number.isFinite(quote.price) ||
        quote.price <= 0;

      const avgPrice = pos.shares > 0 ? pos.cost / pos.shares : pos.averagePrice;
      const marketValue = isMissingPrice ? pos.cost : roundEur(pos.shares * quote.price);
      const gain = isMissingPrice ? null : roundEur(marketValue - pos.cost);
      const gainPct =
        gain !== null && pos.cost > 0 ? (gain / pos.cost) * 100 : null;

      return {
        pos,
        name: catalogEtf?.name ?? pos.ticker,
        quote: isMissingPrice ? undefined : quote,
        isMissingPrice,
        avgPrice,
        marketValue,
        gain,
        gainPct,
      };
    });
  }, [state.positions, valuation.quotes, missingSet]);

  return (
    <div id="sandbox-portfolio-panel" className="space-y-3">
      {/* Respuesta principal: única tarjeta negra de la pantalla */}
      <section
        aria-labelledby="sandbox-total-value-label"
        className="overflow-hidden rounded-lg bg-[#0a0a0a] text-white"
      >
        <div className="px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p id="sandbox-total-value-label" className="text-sm text-white/60">
                Valor total de la cartera
              </p>
              <p
                id="sandbox-total-value"
                className="num mt-1 text-[36px] sm:text-[44px] font-semibold leading-none tracking-[-0.03em]"
              >
                {formatEur(valuation.totalValue)}
                <span className="ml-1 text-[0.55em] font-normal text-white/50">€</span>
              </p>
              <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-white/70">
                <span>Resultado frente a lo aportado:</span>
                <span className={`num font-medium ${resultToneOnDark(globalResult)}`}>
                  {formatSignedEur(globalResult)}
                </span>
                <span className={`num font-medium ${resultToneOnDark(globalResult)}`}>
                  ({formatSignedPercent(globalResultPct)})
                </span>
              </p>
            </div>

            <div className="text-xs text-white/60 space-y-0.5 sm:text-right">
              <p>
                {brokerName} · Desde {formatDateOnly(portfolio.createdAt)}
              </p>
              <p>Valorado el {formatDateTime(valuation.asOf)}</p>
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#262626] border-t border-[#262626]">
          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="flex items-center gap-1.5 text-xs text-white/60">
              <span>Valor neto tras impuestos</span>
              <HelpTooltip {...SANDBOX_HELP.fifoAndTaxes} tone="dark" />
            </dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatEur(valuation.netValue)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              {taxes.provision > 0 ? (
                <>
                  Descuenta <span className="num">{formatEur(taxes.provision)} €</span> de provisión
                </>
              ) : (
                'Sin provisión fiscal acumulada'
              )}
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Efectivo disponible</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatEur(state.cash)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              En ETFs: <span className="num">{formatEur(valuation.positionsValue)} €</span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Aportado acumulado</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatEur(state.totalDeposited)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              {portfolio.monthlyContribution > 0 ? (
                <>
                  Aportación mensual:{' '}
                  <span className="num">{formatEur(portfolio.monthlyContribution)} €/mes</span>
                </>
              ) : (
                'Sin aportación mensual programada'
              )}
            </dd>
          </div>
        </dl>
      </section>

      {/* Aviso si algún ETF no devolvió cotización y se valora temporalmente a coste */}
      {valuation.missingPrices.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
          <div className="space-y-0.5 leading-relaxed">
            <p className="font-semibold">
              Cotización no disponible temporalmente para{' '}
              <span className="num">{valuation.missingPrices.join(', ')}</span>
            </p>
            <p>
              Estas posiciones se valoran provisionalmente a su coste de adquisición hasta disponer de un precio válido en euros.
            </p>
          </div>
        </div>
      )}

      {/* Hueco limpio para la gráfica comparativa frente al plan automático (SBX-16) */}
      {chartSlot}

      {/* Posiciones abiertas */}
      <ViewTemplate.Section id="sandbox-positions" variant="card">
        <Card.Header>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">Posiciones abiertas</h3>
              <Badge tone="slate">
                <span className="num">{positionRows.length}</span>{' '}
                {positionRows.length === 1 ? 'ETF' : 'ETFs'}
              </Badge>
            </div>
            <p className="mt-0.5 text-sm text-slate-600">
              Detalle por instrumento con precio medio de adquisición, último precio disponible en euros y resultado latente.
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => onNavigateSection('market')}
          >
            Ir al mercado
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
        </Card.Header>

        {positionRows.length === 0 ? (
          <Card.Body>
            <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-6 text-center space-y-2.5">
              <p className="text-sm font-semibold text-slate-900">
                Todavía no tienes posiciones abiertas
              </p>
              <p className="mx-auto max-w-md text-xs text-slate-600 leading-relaxed">
                Tu efectivo ficticio de{' '}
                <span className="num font-medium text-slate-900">{formatEur(state.cash)} €</span>{' '}
                está disponible. Puedes explorar los ETFs en euros del catálogo y sus cotizaciones en la pestaña Mercado.
              </p>
              <div className="pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onNavigateSection('market')}
                >
                  Explorar catálogo en Mercado
                </Button>
              </div>
            </div>
          </Card.Body>
        ) : (
          <>
            {/* Vista móvil apilada (< md, cómoda a 375 px sin desplazamiento horizontal) */}
            <div className="divide-y divide-slate-100 md:hidden">
              {positionRows.map(({ pos, name, quote, isMissingPrice, avgPrice, marketValue, gain, gainPct }) => (
                <article key={pos.ticker} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="num text-sm font-semibold text-slate-900">{pos.ticker}</span>
                        {isMissingPrice && <Badge tone="amber">Valorado a coste</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 leading-snug">{name}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="num text-sm font-semibold text-slate-900">
                        {formatEur(marketValue)} €
                      </p>
                      <p className="text-[11px] text-slate-500">Valor actual</p>
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-slate-100 pt-2.5 text-xs">
                    <div>
                      <dt className="text-slate-600">Participaciones</dt>
                      <dd className="num mt-0.5 font-medium text-slate-900">
                        {formatShares(pos.shares)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600">Precio medio</dt>
                      <dd className="num mt-0.5 font-medium text-slate-900">
                        {formatPriceEur(avgPrice)} €
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600">Precio actual</dt>
                      <dd className="num mt-0.5 font-medium text-slate-900">
                        {quote ? `${formatPriceEur(quote.price)} €` : 'No disponible'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600">Resultado</dt>
                      <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
                        {gain !== null && gainPct !== null ? (
                          <>
                            <span className={`num font-semibold ${resultToneOnLight(gain)}`}>
                              {formatSignedEur(gain)}
                            </span>
                            <span className={`num text-[11px] ${resultToneOnLight(gain)}`}>
                              ({formatSignedPercent(gainPct)})
                            </span>
                          </>
                        ) : (
                          <span className="text-slate-500">Sin cotización</span>
                        )}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-600">Fecha del precio</dt>
                      <dd className="mt-0.5 text-slate-700 leading-snug">
                        {quote ? (
                          <>
                            {formatDateTime(quote.priceAsOf)} ·{' '}
                            {quote.isMarketOpen ? 'Mercado abierto' : 'Último cierre (mercado cerrado)'}
                          </>
                        ) : (
                          'Valoración provisional a coste de compra'
                        )}
                      </dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>

            {/* Vista escritorio en tabla (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-y border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="px-5 py-2.5 font-normal sm:px-6">ETF</th>
                    <th className="px-2 xl:px-3 py-2.5 text-right font-normal">Participaciones</th>
                    <th className="px-2 xl:px-3 py-2.5 text-right font-normal">Precio medio</th>
                    <th className="px-2 xl:px-3 py-2.5 text-right font-normal">Precio actual</th>
                    <th className="px-2 xl:px-3 py-2.5 font-normal">Fecha del precio</th>
                    <th className="px-2 xl:px-3 py-2.5 text-right font-normal">Valor</th>
                    <th className="px-5 py-2.5 text-right font-normal sm:px-6">Resultado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {positionRows.map(({ pos, name, quote, isMissingPrice, avgPrice, marketValue, gain, gainPct }) => (
                    <tr key={pos.ticker} className="hover:bg-slate-50">
                      <td className="px-5 py-3.5 align-top sm:px-6">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="num font-semibold text-slate-900">{pos.ticker}</span>
                          {isMissingPrice && <Badge tone="amber">A coste</Badge>}
                        </div>
                        <p className="mt-0.5 max-w-xs text-xs text-slate-600 leading-snug">{name}</p>
                      </td>
                      <td className="num px-2 xl:px-3 py-3.5 text-right align-top text-slate-900">
                        {formatShares(pos.shares)}
                      </td>
                      <td className="num px-2 xl:px-3 py-3.5 text-right align-top text-slate-900">
                        {formatPriceEur(avgPrice)} €
                      </td>
                      <td className="num px-2 xl:px-3 py-3.5 text-right align-top text-slate-900">
                        {quote ? `${formatPriceEur(quote.price)} €` : '—'}
                      </td>
                      <td className="px-2 xl:px-3 py-3.5 align-top text-xs text-slate-600">
                        {quote ? (
                          <div>
                            <p className="text-slate-900">{formatDateTime(quote.priceAsOf)}</p>
                            <p className="mt-0.5 text-slate-500">
                              {quote.isMarketOpen ? 'Mercado abierto' : 'Último cierre (mercado cerrado)'}
                            </p>
                          </div>
                        ) : (
                          <span className="text-amber-800">Sin cotización en vivo</span>
                        )}
                      </td>
                      <td className="num px-2 xl:px-3 py-3.5 text-right align-top font-semibold text-slate-900">
                        {formatEur(marketValue)} €
                      </td>
                      <td className="px-5 py-3.5 text-right align-top sm:px-6">
                        {gain !== null && gainPct !== null ? (
                          <div>
                            <span className={`num font-semibold ${resultToneOnLight(gain)}`}>
                              {formatSignedEur(gain)}
                            </span>
                            <span className={`num block text-xs ${resultToneOnLight(gain)}`}>
                              {formatSignedPercent(gainPct)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">Valorado a coste</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </ViewTemplate.Section>

      {/* Métricas de rendimiento simple y costes acumulados */}
      <ViewTemplate.Section id="sandbox-costs-and-metrics" variant="card">
        <Card.Header>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900">
              Costes, impuestos estimados y métricas
            </h3>
            <p className="mt-0.5 text-sm text-slate-600">
              Desglose acumulado desde la creación de la cartera, sin recomendaciones ni ajuste de tiempos de aportación.
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs text-slate-600">Costes + provisión fiscal</p>
            <p className={`num text-base font-semibold ${costs.total === 0 ? 'text-slate-500' : 'text-slate-900'}`}>
              {formatEur(costs.total)} €
            </p>
          </div>
        </Card.Header>

        <Card.Body className="space-y-4">
          <ViewTemplate.Grid cols={4}>
            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>Comisiones de órdenes</span>
                <HelpTooltip {...SANDBOX_HELP.orderFee} />
              </p>
              <p className={`num mt-1 text-lg font-semibold ${costs.fees === 0 ? 'text-slate-500' : 'text-slate-900'}`}>
                {formatEur(costs.fees)} €
              </p>
              <p className="mt-0.5 text-xs text-slate-500">Compras, ventas y otros cargos</p>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>Custodia acumulada</span>
                <HelpTooltip {...SANDBOX_HELP.custody} />
              </p>
              <p className={`num mt-1 text-lg font-semibold ${costs.custody === 0 ? 'text-slate-500' : 'text-slate-900'}`}>
                {formatEur(costs.custody)} €
              </p>
              <p className="mt-0.5 text-xs text-slate-500">Descontada del efectivo</p>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>Retenciones de dividendos</span>
                <HelpTooltip {...SANDBOX_HELP.dividendWithholding} />
              </p>
              <p
                className={`num mt-1 text-lg font-semibold ${
                  costs.dividendWithholding === 0 ? 'text-slate-500' : 'text-slate-900'
                }`}
              >
                {formatEur(costs.dividendWithholding)} €
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Dividendos netos: <span className="num">{formatEur(state.totalDividendsNet)} €</span>
              </p>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>Impuestos estimados</span>
                <HelpTooltip {...SANDBOX_HELP.fifoAndTaxes} />
              </p>
              <p
                className={`num mt-1 text-lg font-semibold ${
                  costs.estimatedTaxes === 0 ? 'text-slate-500' : 'text-slate-900'
                }`}
              >
                {formatEur(costs.estimatedTaxes)} €
              </p>
              <p className="mt-0.5 text-xs text-slate-500">Provisión sobre ventas y dividendos</p>
            </div>
          </ViewTemplate.Grid>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="text-xs text-slate-600">Resultado simple sobre lo aportado</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className={`num text-base font-semibold ${resultToneOnLight(globalResult)}`}>
                  {formatSignedEur(globalResult)}
                </span>
                <span className={`num text-xs font-medium ${resultToneOnLight(globalResult)}`}>
                  ({formatSignedPercent(globalResultPct)})
                </span>
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Valor total actual menos capital inicial y aportaciones acumuladas.
              </p>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="text-xs text-slate-600">Composición actual</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-slate-900">
                <span className="num">{formatEur(valuation.positionsValue)} €</span>
                <span className="text-xs font-normal text-slate-600">en ETFs</span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="num">{formatEur(state.cash)} €</span>
                <span className="text-xs font-normal text-slate-600">en efectivo</span>
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Operaciones registradas en el libro: <span className="num">{operations.length}</span>
              </p>
            </div>
          </div>

          <div
            role="note"
            className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600"
          >
            <Info className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
            <p className="leading-relaxed">
              {taxNote}
            </p>
          </div>
        </Card.Body>
      </ViewTemplate.Section>

      {/* Glosario desplegable de los 6 conceptos clave */}
      <GlossaryPanel
        id="sandbox-glossary"
        title="Conceptos clave del simulador"
        description="Definiciones rápidas de comisiones, custodia, dividendos, regla FIFO, caída máxima y plan automático de referencia."
        items={SANDBOX_GLOSSARY_ITEMS}
        defaultExpanded={false}
      />
    </div>
  );
}
