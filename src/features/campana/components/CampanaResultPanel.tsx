import { useMemo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Info,
  Layers,
  Loader2,
  MinusCircle,
  RotateCcw,
  Star,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { roundEur } from '../../../engine/sandbox/ledger';
import { Badge, Button, Card, GlossaryPanel, HelpTooltip, ViewTemplate } from '../../../shared/ui';
import { NUMBER_LOCALE, formatCurrency, formatPercent } from '../../../shared/utils';
import { SHARES_DECIMALS } from '../../../types';
import type { CampaignComparisonPoint, CampaignHistoryLevelId } from '../../../types';
import { CAMPANA_GLOSSARY_ITEMS, CAMPANA_HELP } from '../constants/helpTexts';
import type { CampanaResultProps } from '../types';

const ZERO_EPSILON = 0.005;

const priceFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const shares4Fmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: SHARES_DECIMALS,
  maximumFractionDigits: SHARES_DECIMALS,
});

function cleanZero(value: number, epsilon = ZERO_EPSILON): number {
  return Math.abs(value) < epsilon ? 0 : value;
}

function formatEurExact(value: number): string {
  return `${formatCurrency(cleanZero(value), 2)} €`;
}

function formatSignedEur(value: number): string {
  const clean = cleanZero(value);
  if (clean === 0) return `${formatCurrency(0, 2)} €`;
  const sign = clean > 0 ? '+' : '−';
  return `${sign}${formatCurrency(Math.abs(clean), 2)} €`;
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

function formatUnsignedPct(value: number, digits = 2): string {
  const clean = cleanZero(value);
  return `${Math.abs(clean).toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} %`;
}

function formatDrawdownPct(fraction: number): string {
  const pct = Math.abs(fraction) * 100;
  if (cleanZero(pct) === 0) return formatUnsignedPct(0, 2);
  return `−${formatUnsignedPct(pct, 2)}`;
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

function formatYAxisTick(val: number): string {
  if (val === 0) return '0';
  if (Math.abs(val) >= 1000) {
    return `${(val / 1000).toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 1 })}k`;
  }
  return val.toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 0 });
}

function computeYAxisScale(points: readonly CampaignComparisonPoint[]): {
  domain: [number, number];
  ticks: number[];
} {
  if (points.length === 0) {
    return { domain: [0, 1000], ticks: [0, 250, 500, 750, 1000] };
  }

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const pt of points) {
    for (const v of [pt.userValue, pt.benchmarkValue, pt.totalDeposited]) {
      if (Number.isFinite(v)) {
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
    }
  }

  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    return { domain: [0, 1000], ticks: [0, 250, 500, 750, 1000] };
  }

  const span = Math.max(maxVal - minVal, maxVal * 0.02, 1);
  const rawStep = span / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((candidate) => candidate >= rawStep) ??
    10 * magnitude;

  const minTick = Math.max(0, Math.floor((minVal - step * 0.25) / step) * step);
  let maxTick = Math.ceil((maxVal + step * 0.25) / step) * step;
  if (maxTick <= minTick) {
    maxTick = minTick + step;
  }

  const ticks: number[] = [];
  for (let current = minTick; current <= maxTick + step * 1e-6; current += step) {
    ticks.push(Number(current.toFixed(4)));
  }

  return {
    domain: [minTick, maxTick],
    ticks,
  };
}

interface ComparisonTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{
    payload?: CampaignComparisonPoint;
  }>;
  benchmarkLabel: string;
}

function ComparisonTooltip({ active, payload, benchmarkLabel }: ComparisonTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const diffEur = point.userValue - point.benchmarkValue;
  const diffPct = point.benchmarkValue > 0 ? (diffEur / point.benchmarkValue) * 100 : 0;

  return (
    <div className="rounded-md border border-slate-200 bg-white p-3 shadow-md text-xs space-y-2 sm:min-w-[235px]">
      <p className="num font-semibold text-slate-900 border-b border-slate-100 pb-1.5">
        {point.realMonth} · {point.monthLabel}
      </p>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span className="flex items-center gap-1.5 text-slate-700">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#1d5fbf]" aria-hidden="true" />
            Tu cartera
          </span>
          <span className="num ml-auto font-semibold text-slate-900">
            {formatEurExact(point.userValue)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#8a8a8a]" aria-hidden="true" />
            {benchmarkLabel}
          </span>
          <span className="num ml-auto font-medium text-slate-900">
            {formatEurExact(point.benchmarkValue)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span className="flex items-center gap-1.5 text-slate-600">
            <span
              className="inline-block w-3 shrink-0 border-t-2 border-dashed border-[#141414]"
              aria-hidden="true"
            />
            Capital aportado
          </span>
          <span className="num ml-auto text-slate-900">{formatEurExact(point.totalDeposited)}</span>
        </div>
      </div>

      <div className="border-t border-slate-100 pt-1.5 flex flex-wrap items-center justify-between gap-x-4">
        <span className="text-slate-600">Diferencia</span>
        <span className={`ml-auto text-right font-semibold ${resultToneOnLight(diffEur)}`}>
          <span className="num">{formatSignedEur(diffEur)}</span>{' '}
          <span className="num">({formatSignedPercent(diffPct)})</span>
        </span>
      </div>
    </div>
  );
}

export function CampanaResultPanel({
  snapshot,
  result,
  onBackToMap,
  onReplayLevel,
  replaying = false,
  nextLevel = null,
  onNextLevel,
  startingNextLevel = false,
}: CampanaResultProps) {
  const levelId = snapshot.level.id as CampaignHistoryLevelId;
  const isBusy = replaying || startingNextLevel;

  const brokerName = useMemo(
    () =>
      BROKER_CONFIGS.find((b) => b.id === snapshot.portfolio.brokerId)?.name ??
      snapshot.portfolio.brokerId,
    [snapshot.portfolio.brokerId],
  );

  const benchmarkInstrument = useMemo(
    () =>
      result.reveal.revealedInstruments.find(
        (item) => item.assetClass === result.benchmarkAssetClass,
      ) ?? null,
    [result.reveal.revealedInstruments, result.benchmarkAssetClass],
  );

  const benchmarkShortLabel = benchmarkInstrument
    ? `Plan automático (${benchmarkInstrument.proxyTicker})`
    : 'Plan automático';

  const lastPoint =
    result.comparisonSeries.length > 0
      ? result.comparisonSeries[result.comparisonSeries.length - 1]
      : null;

  const totalDeposited = lastPoint ? lastPoint.totalDeposited : snapshot.state.totalDeposited;
  const userFinal = result.userMetrics.finalValue;
  const benchmarkFinal = result.benchmarkMetrics.finalValue;
  const diffEur = result.score.excessValue;
  const diffPct = benchmarkFinal > 0 ? (diffEur / benchmarkFinal) * 100 : 0;
  const grossGainOverDeposited = roundEur(userFinal - totalDeposited);
  const totalUserCosts = roundEur(
    result.userMetrics.fees + result.userMetrics.custody + result.userMetrics.estimatedTaxes,
  );

  const yAxisConfig = useMemo(
    () => computeYAxisScale(result.comparisonSeries),
    [result.comparisonSeries],
  );

  const isSinglePoint = result.comparisonSeries.length <= 1;

  const drawdownMarginPts = Math.abs(result.score.drawdownMargin) * 100;
  const { criteria } = result.score;

  const buyFactsCount = result.tradeFacts.filter((f) => f.type === 'buy').length;
  const sellFactsCount = result.tradeFacts.filter((f) => f.type === 'sell').length;

  return (
    <div id="campana-result-panel" className="space-y-4">
      {/* 1. Revelación histórica completa: episodio, fechas reales e instrumentos */}
      <ViewTemplate.Section id="campana-result-reveal" variant="card">
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="emerald">Nivel completado</Badge>
                <Badge tone="slate">{snapshot.level.publicTitle}</Badge>
                <Badge tone="slate">{brokerName}</Badge>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                  <span>
                    {result.reveal.periodLabel}{' '}
                    <span className="text-slate-500">
                      (<span className="num">{result.reveal.startMonth}</span> –{' '}
                      <span className="num">{result.reveal.endMonth}</span> ·{' '}
                      <span className="num">{snapshot.totalMonths} meses</span>)
                    </span>
                  </span>
                </span>
              </div>

              <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
                {result.reveal.historicalTitle}
              </h3>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3.5 space-y-1.5">
                <p className="text-xs font-semibold text-slate-900">
                  Contexto histórico del periodo jugado
                </p>
                <p className="text-sm text-slate-700 leading-relaxed">
                  {result.reveal.historicalContext}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Resumen informativo del episodio real entre{' '}
                  <span className="num">{result.reveal.startMonth}</span> y{' '}
                  <span className="num">{result.reveal.endMonth}</span>, con fines exclusivamente educativos.
                </p>
              </div>
            </div>
          </div>

          {/* Equivalencia entre etiquetas anónimas jugadas e instrumentos reales */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Layers className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                <span>Equivalencia de los activos jugados</span>
              </h4>
              <span className="text-xs text-slate-600">
                Series históricas reales convertidas a EUR (base 100 al inicio)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {result.reveal.revealedInstruments.map((instrument) => {
                const isBenchmark = instrument.assetClass === result.benchmarkAssetClass;
                return (
                  <div
                    key={instrument.assetClass}
                    className="rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {instrument.label}
                      </span>
                      <span className="num inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-slate-900 shrink-0">
                        {instrument.proxyTicker}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-snug">
                      {instrument.instrumentName}
                    </p>
                    {isBenchmark && (
                      <div className="pt-0.5">
                        <Badge tone="slate">Referencia del plan automático</Badge>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </ViewTemplate.Section>

      {/* 2. Única tarjeta negra de la pantalla: valor final, estrellas y desglose objetivo */}
      <section
        aria-labelledby="campana-result-final-value-label"
        className="overflow-hidden rounded-lg bg-[#0a0a0a] text-white"
      >
        <div className="px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <p id="campana-result-final-value-label" className="text-sm text-white/60">
                Valor final de tu cartera
              </p>
              <p
                id="campana-result-final-value"
                className="num text-[36px] sm:text-[44px] font-semibold leading-none tracking-[-0.03em]"
              >
                {formatCurrency(cleanZero(userFinal), 2)}
                <span className="ml-1 text-[0.55em] font-normal text-white/50">€</span>
              </p>
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-white/75">
                <span>Frente al plan automático:</span>
                <span className={`num font-semibold ${resultToneOnDark(diffEur)}`}>
                  {formatSignedEur(diffEur)}
                </span>
                <span className={`num font-medium ${resultToneOnDark(diffEur)}`}>
                  ({formatSignedPercent(diffPct)})
                </span>
              </p>
            </div>

            {/* Estrellas obtenidas (1..3) con Star de lucide-react */}
            <div className="flex sm:flex-col sm:items-end justify-between gap-2 shrink-0 rounded-md border border-[#262626] bg-white/[0.03] px-4 py-3">
              <div
                className="inline-flex items-center gap-1.5"
                aria-label={`${result.score.stars} de 3 estrellas obtenidas`}
              >
                {[1, 2, 3].map((slot) => {
                  const filled = slot <= result.score.stars;
                  return (
                    <Star
                      key={slot}
                      className={`w-6 h-6 ${
                        filled ? 'fill-white text-white' : 'text-white/25'
                      }`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  );
                })}
              </div>
              <span className="num text-xs font-medium text-white/80">
                {result.score.stars} de 3 estrellas
              </span>
            </div>
          </div>
        </div>

        {/* Cifras clave: aportado, plan automático y costes */}
        <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#262626] border-t border-[#262626]">
          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Capital total aportado</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatCurrency(cleanZero(totalDeposited), 2)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/60">
              Resultado bruto:{' '}
              <span className={`num font-medium ${resultToneOnDark(grossGainOverDeposited)}`}>
                {formatSignedEur(grossGainOverDeposited)}
              </span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">{benchmarkShortLabel}</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatCurrency(cleanZero(benchmarkFinal), 2)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/60">
              TWR:{' '}
              <span className="num text-white/80">
                {formatSignedPercent(result.benchmarkMetrics.totalReturn * 100)}
              </span>{' '}
              · Caída máx.{' '}
              <span className="num text-white/80">
                {formatDrawdownPct(result.benchmarkMetrics.maxDrawdown)}
              </span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="flex items-center gap-1.5 text-xs text-white/60">
              <span>Valor neto tras provisión fiscal</span>
              <HelpTooltip {...CAMPANA_HELP.fifoAndTaxes} tone="dark" />
            </dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatCurrency(cleanZero(result.userMetrics.netValue), 2)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/60">
              Costes y prov. IRPF:{' '}
              <span className="num text-white/80">{formatEurExact(totalUserCosts)}</span>
            </dd>
          </div>
        </dl>

        {/* Desglose objetivo de las 3 condiciones */}
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#262626] border-t border-[#262626]">
          <div className="p-4 sm:px-6 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">1.ª estrella · Nivel terminado</span>
              {criteria.completed ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#5b9bff]">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Cumplida
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#ff8a80]">
                  <MinusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  No cumplida
                </span>
              )}
            </div>
            <p className="text-xs text-white/65 leading-relaxed">
              Completados los <span className="num text-white/90">{snapshot.totalMonths}</span> meses del recorrido (<span className="num">{result.reveal.startMonth}</span> a <span className="num">{result.reveal.endMonth}</span>).
            </p>
          </div>

          <div className="p-4 sm:px-6 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <span>2.ª estrella · Caída máxima</span>
                <HelpTooltip {...CAMPANA_HELP.maxDrawdown} tone="dark" />
              </span>
              {criteria.withinDrawdownLimit ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#5b9bff]">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Cumplida
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#ff8a80]">
                  <MinusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  No cumplida
                </span>
              )}
            </div>
            <p className="text-xs text-white/65 leading-relaxed">
              Tu caída máxima (TWR) fue{' '}
              <span className="num text-white/90">
                {formatDrawdownPct(result.score.userMaxDrawdown)}
              </span>{' '}
              frente al límite de{' '}
              <span className="num text-white/90">
                {formatDrawdownPct(result.score.maxDrawdownLimit)}
              </span>{' '}
              (
              {criteria.withinDrawdownLimit
                ? `margen de ${formatPercent(drawdownMarginPts, 1)} p. p.`
                : `superó el límite en ${formatPercent(drawdownMarginPts, 1)} p. p.`}
              ).
            </p>
          </div>

          <div className="p-4 sm:px-6 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <span>3.ª estrella · Plan automático</span>
                <HelpTooltip {...CAMPANA_HELP.benchmarkPlan} tone="dark" />
              </span>
              {result.score.stars === 3 ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#5b9bff]">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Cumplida
                </span>
              ) : criteria.beatBenchmark ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-white/75">
                  <Info className="w-3.5 h-3.5" aria-hidden="true" />
                  Valor superado
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#ff8a80]">
                  <MinusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  No cumplida
                </span>
              )}
            </div>
            <p className="text-xs text-white/65 leading-relaxed">
              Tu cartera cerró en{' '}
              <span className="num text-white/90">{formatEurExact(userFinal)}</span> frente a{' '}
              <span className="num text-white/90">{formatEurExact(benchmarkFinal)}</span> del plan automático (
              <span className="num text-white/90">{formatSignedEur(diffEur)}</span>).
              {criteria.beatBenchmark && !criteria.withinDrawdownLimit
                ? ' La 3.ª estrella exige cumplir también el límite de caída máxima.'
                : ''}
            </p>
          </div>
        </div>
      </section>

      {/* 3. Gráfica comparativa mes a mes con fechas reales YYYY-MM */}
      <ViewTemplate.Section id="campana-result-chart" variant="card">
        <Card.Header>
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-base font-semibold text-slate-900">
              Evolución mes a mes frente al plan automático
            </h3>
            <p className="text-xs text-slate-600">
              Comparativa en euros sobre fechas reales (
              <span className="num">
                {result.reveal.startMonth} – {result.reveal.endMonth}
              </span>
              ) con idénticos ingresos y comisiones de {brokerName}.
            </p>
          </div>
          <span className="num text-xs text-slate-500 shrink-0">
            {result.comparisonSeries.length} meses
          </span>
        </Card.Header>

        <Card.Body className="space-y-4">
          {/* Métricas comparativas objetivas */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="text-xs text-slate-600">Diferencia al cierre</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                <span className={`num text-base font-semibold ${resultToneOnLight(diffEur)}`}>
                  {formatSignedEur(diffEur)}
                </span>
                <span className={`num text-xs font-medium ${resultToneOnLight(diffEur)}`}>
                  ({formatSignedPercent(diffPct)})
                </span>
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Plan automático:{' '}
                <span className="num text-slate-700">{formatEurExact(benchmarkFinal)}</span>
              </p>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="text-xs text-slate-600">Rentabilidad ponderada (TWR)</p>
              <p
                className={`num mt-1 text-base font-semibold ${resultToneOnLight(
                  result.userMetrics.totalReturn * 100,
                )}`}
              >
                {formatSignedPercent(result.userMetrics.totalReturn * 100)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Plan automático:{' '}
                <span className="num text-slate-700">
                  {formatSignedPercent(result.benchmarkMetrics.totalReturn * 100)}
                </span>
              </p>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <p className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>Costes de operativa y custodia</span>
                <HelpTooltip {...CAMPANA_HELP.feesAndCustody} />
              </p>
              <p className="num mt-1 text-base font-semibold text-slate-900">
                {formatEurExact(roundEur(result.userMetrics.fees + result.userMetrics.custody))}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Plan automático:{' '}
                <span className="num text-slate-700">
                  {formatEurExact(
                    roundEur(result.benchmarkMetrics.fees + result.benchmarkMetrics.custody),
                  )}
                </span>
              </p>
            </div>
          </div>

          {/* Leyenda de líneas */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <span className="inline-block h-0.5 w-4 bg-[#1d5fbf]" aria-hidden="true" />
              <span className="font-medium text-slate-900">Tu cartera</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="inline-block h-0.5 w-4 bg-[#8a8a8a]" aria-hidden="true" />
              <span>{benchmarkShortLabel}</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span
                className="inline-block w-4 border-t-2 border-dashed border-[#141414]"
                aria-hidden="true"
              />
              <span>Capital aportado</span>
            </span>
          </div>

          {/* Gráfica Recharts sin degradados */}
          <div className="h-[260px] sm:h-[310px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={result.comparisonSeries}
                margin={{ top: 10, right: 12, left: 4, bottom: 4 }}
              >
                <CartesianGrid stroke="#eeeeee" vertical={false} />
                <XAxis
                  dataKey="realMonth"
                  minTickGap={28}
                  tick={{
                    fontSize: 12,
                    fill: '#6b6b6b',
                    fontFamily: 'Geist Mono, ui-monospace, monospace',
                  }}
                  tickLine={false}
                  axisLine={{ stroke: '#d4d4d4' }}
                />
                <YAxis
                  domain={yAxisConfig.domain}
                  ticks={yAxisConfig.ticks}
                  tickFormatter={formatYAxisTick}
                  tick={{
                    fontSize: 12,
                    fill: '#6b6b6b',
                    fontFamily: 'Geist Mono, ui-monospace, monospace',
                  }}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                />
                <Tooltip content={<ComparisonTooltip benchmarkLabel={benchmarkShortLabel} />} />
                <Area
                  type="linear"
                  dataKey="userValue"
                  name="Tu cartera"
                  stroke="#1d5fbf"
                  strokeWidth={2}
                  fill="#1d5fbf"
                  fillOpacity={0.1}
                  dot={isSinglePoint ? { r: 4, fill: '#1d5fbf', strokeWidth: 0 } : false}
                  activeDot={{ r: 4, fill: '#1d5fbf', stroke: '#ffffff', strokeWidth: 1.5 }}
                  isAnimationActive={false}
                />
                <Line
                  type="linear"
                  dataKey="benchmarkValue"
                  name={benchmarkShortLabel}
                  stroke="#8a8a8a"
                  strokeWidth={1.75}
                  dot={isSinglePoint ? { r: 3.5, fill: '#8a8a8a', strokeWidth: 0 } : false}
                  activeDot={{ r: 3.5, fill: '#8a8a8a', stroke: '#ffffff', strokeWidth: 1.5 }}
                  isAnimationActive={false}
                />
                <Line
                  type="linear"
                  dataKey="totalDeposited"
                  name="Capital aportado"
                  stroke="#141414"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  dot={isSinglePoint ? { r: 3, fill: '#141414', strokeWidth: 0 } : false}
                  activeDot={{ r: 3.5, fill: '#141414', stroke: '#ffffff', strokeWidth: 1.5 }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card.Body>
      </ViewTemplate.Section>

      {/* 4. Crónica de hechos objetivos tras tus operaciones */}
      <ViewTemplate.Section id="campana-result-facts" variant="card">
        <Card.Header>
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-base font-semibold text-slate-900">
              Hechos ocurridos tras tus operaciones
            </h3>
            <p className="text-xs text-slate-600">
              Registro cronológico de qué ocurrió en el mercado después de cada compra o venta registrada durante el nivel.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge tone="slate">
              <span className="num">{buyFactsCount}</span>{' '}
              {buyFactsCount === 1 ? 'compra' : 'compras'}
            </Badge>
            <Badge tone="slate">
              <span className="num">{sellFactsCount}</span>{' '}
              {sellFactsCount === 1 ? 'venta' : 'ventas'}
            </Badge>
          </div>
        </Card.Header>

        {result.tradeFacts.length === 0 ? (
          <Card.Body>
            <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-700 leading-relaxed">
              No ejecutaste órdenes manuales de compra ni de venta durante este nivel. El capital inicial y las aportaciones mensuales permanecieron en efectivo hasta el cierre (<span className="num">{result.reveal.endMonth}</span>).
            </div>
          </Card.Body>
        ) : (
          <div className="divide-y divide-slate-100">
            {result.tradeFacts.map((fact) => {
              const verb = fact.type === 'buy' ? 'Compra' : 'Venta';
              return (
                <article key={fact.operationId} className="px-5 py-4 sm:px-6 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <Badge tone="slate">{verb}</Badge>
                      <span className="num text-xs font-semibold text-slate-900">
                        {fact.monthLabel} ({fact.realMonth})
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {fact.label}
                      </span>
                      <span className="num text-xs text-slate-500">({fact.proxyTicker})</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs shrink-0">
                      <span className="text-slate-600">
                        Al cierre:{' '}
                        <span
                          className={`num font-semibold ${resultToneOnLight(
                            fact.priceChangeToEndPct,
                          )}`}
                        >
                          {formatSignedPercent(fact.priceChangeToEndPct)}
                        </span>
                      </span>
                      {fact.priceChangeNextMonthPct !== null && (
                        <span className="text-slate-600">
                          Mes siguiente:{' '}
                          <span
                            className={`num font-medium ${resultToneOnLight(
                              fact.priceChangeNextMonthPct,
                            )}`}
                          >
                            {formatSignedPercent(fact.priceChangeNextMonthPct)}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 leading-relaxed">{fact.summary}</p>

                  <p className="text-xs text-slate-500">
                    <span className="num">{shares4Fmt.format(fact.shares)} part.</span> a{' '}
                    <span className="num">{priceFmt.format(fact.price)} €</span> · Importe bruto{' '}
                    <span className="num">{formatEurExact(fact.amount)}</span> · Comisión{' '}
                    <span className="num">{formatEurExact(fact.fee)}</span> · Precio final en{' '}
                    <span className="num">{result.reveal.endMonth}</span>:{' '}
                    <span className="num">{priceFmt.format(fact.finalPrice)} €</span>
                  </p>
                </article>
              );
            })}
          </div>
        )}

        <ViewTemplate.Footer>
          <p className="text-xs text-slate-600 leading-relaxed">
            {snapshot.taxNote}
          </p>
        </ViewTemplate.Footer>
      </ViewTemplate.Section>

      {/* Glosario desplegable de los conceptos clave del resultado */}
      <GlossaryPanel
        id="campana-result-glossary"
        title="Conceptos clave del resultado"
        description="Definiciones rápidas de comisiones, custodia, dividendos, regla FIFO, caída máxima y plan automático de referencia."
        items={CAMPANA_GLOSSARY_ITEMS}
        defaultExpanded={false}
      />

      {/* 5. Acciones finales (responsive a 375 px) */}
      <ViewTemplate.Section id="campana-result-actions" variant="card">
        <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isBusy}
            onClick={onBackToMap}
            className="w-full sm:w-auto"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Volver al mapa de niveles
          </Button>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <Button
              type="button"
              variant={nextLevel && onNextLevel ? 'secondary' : 'primary'}
              size="md"
              disabled={isBusy}
              onClick={() => onReplayLevel(levelId, snapshot.portfolio.brokerId)}
              className="w-full sm:w-auto"
            >
              {replaying ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              )}
              {replaying ? 'Iniciando repetición…' : 'Repetir este nivel'}
            </Button>

            {nextLevel && onNextLevel && (
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={isBusy}
                onClick={() => onNextLevel(nextLevel.levelId, snapshot.portfolio.brokerId)}
                className="w-full sm:w-auto"
              >
                {startingNextLevel ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                )}
                {startingNextLevel
                  ? `Abriendo ${nextLevel.publicTitle}…`
                  : `Ir al siguiente nivel (${nextLevel.publicTitle})`}
              </Button>
            )}
          </div>
        </div>
      </ViewTemplate.Section>
    </div>
  );
}
