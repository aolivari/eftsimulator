import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { AlertCircle, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Badge, Button, Card, HelpTooltip, ViewTemplate } from '../../../shared/ui';
import { NUMBER_LOCALE, formatCurrency } from '../../../shared/utils';
import { SANDBOX_HELP } from '../constants/helpTexts';
import { SandboxServiceError, sandboxService } from '../services/sandboxService';
import type {
  SandboxBenchmarkChartProps,
  SandboxComparisonPoint,
  SandboxComparisonResponse,
} from '../types';

const AXIS_DATE_FORMAT = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  timeZone: 'UTC',
});

const TOOLTIP_DATE_FORMAT = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const ZERO_EPSILON = 0.005;

function cleanZero(value: number, epsilon = ZERO_EPSILON): number {
  return Math.abs(value) < epsilon ? 0 : value;
}

function formatSignedEur(value: number): string {
  const clean = cleanZero(value);
  if (clean === 0) return `${formatCurrency(0, 2)} €`;
  const sign = clean > 0 ? '+' : '−';
  return `${sign}${formatCurrency(Math.abs(clean), 2)} €`;
}

function formatSignedPct(value: number): string {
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

function formatUnsignedPct(value: number): string {
  const clean = cleanZero(value);
  return `${Math.abs(clean).toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} %`;
}

function resultToneOnLight(value: number): string {
  const clean = cleanZero(value);
  if (clean > 0) return 'text-emerald-700';
  if (clean < 0) return 'text-rose-700';
  return 'text-slate-500';
}

function formatUtcDay(dateStr: string, formatter: Intl.DateTimeFormat): string {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr}T00:00:00.000Z` : dateStr;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return formatter.format(parsed);
}

function formatYAxisTick(val: number): string {
  if (val === 0) return '0';
  if (Math.abs(val) >= 1000) {
    return `${(val / 1000).toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 1 })}k`;
  }
  return val.toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 0 });
}

function computeYAxisScale(points: readonly SandboxComparisonPoint[]): {
  domain: [number, number];
  ticks: number[];
} {
  if (points.length === 0) {
    return { domain: [0, 1000], ticks: [0, 250, 500, 750, 1000] };
  }

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const pt of points) {
    for (const v of [pt.portfolioValue, pt.benchmarkValue, pt.totalDeposited]) {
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
    payload?: SandboxComparisonPoint;
  }>;
}

function ComparisonTooltip({ active, payload }: ComparisonTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const diffEur = point.portfolioValue - point.benchmarkValue;
  const diffPct = point.benchmarkValue > 0 ? (diffEur / point.benchmarkValue) * 100 : 0;

  return (
    <div className="rounded-md border border-slate-200 bg-white p-3 shadow-md text-xs space-y-2 sm:min-w-[230px]">
      <p className="font-semibold text-slate-900 border-b border-slate-100 pb-1.5">
        {formatUtcDay(point.date, TOOLTIP_DATE_FORMAT)}
      </p>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span className="flex items-center gap-1.5 text-slate-700">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#1d5fbf]" aria-hidden="true" />
            Tu cartera
          </span>
          <span className="num ml-auto font-semibold text-slate-900">
            {formatCurrency(point.portfolioValue, 2)} €
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#8a8a8a]" aria-hidden="true" />
            Plan automático (VWCE)
          </span>
          <span className="num ml-auto font-medium text-slate-900">
            {formatCurrency(point.benchmarkValue, 2)} €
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
          <span className="num ml-auto text-slate-900">
            {formatCurrency(point.totalDeposited, 2)} €
          </span>
        </div>
      </div>

      <div className="border-t border-slate-100 pt-1.5 flex flex-wrap items-center justify-between gap-x-4">
        <span className="text-slate-600">Diferencia frente al plan</span>
        <span className={`ml-auto text-right font-semibold ${resultToneOnLight(diffEur)}`}>
          <span className="num">{formatSignedEur(diffEur)}</span>{' '}
          <span className="num">({formatSignedPct(diffPct)})</span>
        </span>
      </div>
    </div>
  );
}

export function SandboxBenchmarkChart({
  refreshKey = '',
  initialData = null,
}: SandboxBenchmarkChartProps) {
  const [data, setData] = useState<SandboxComparisonResponse | null>(initialData);
  const [loading, setLoading] = useState(initialData === null);
  const [error, setError] = useState<string | null>(null);

  const loadComparison = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await sandboxService.getSandboxComparison();
      setData(response);
    } catch (err: unknown) {
      if (err instanceof SandboxServiceError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('No se pudo cargar la evolución diaria frente al plan automático.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialData !== null) {
      setData(initialData);
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await sandboxService.getSandboxComparison();
        if (active) {
          setData(response);
        }
      } catch (err: unknown) {
        if (active) {
          const message =
            err instanceof SandboxServiceError || err instanceof Error
              ? err.message
              : 'No se pudo cargar la evolución diaria frente al plan automático.';
          setError(message);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [refreshKey, initialData]);

  const points = useMemo(() => data?.points ?? [], [data]);
  const summary = data?.summary ?? null;
  const isSinglePoint = points.length <= 1;

  const yAxisConfig = useMemo(() => computeYAxisScale(points), [points]);

  const descriptiveCopy = useMemo(() => {
    if (!summary) return '';
    const diffZero = cleanZero(summary.differenceEur) === 0;
    const portfolioStr = `${formatCurrency(summary.portfolioValue, 2)} €`;
    const benchmarkStr = `${formatCurrency(summary.benchmarkValue, 2)} €`;
    const diffStr = `${formatSignedEur(summary.differenceEur)} (${formatSignedPct(summary.differencePct)})`;

    if (isSinglePoint) {
      return `La cartera se ha creado hoy y cuenta por ahora con un único punto de valoración; la serie diaria irá creciendo tras cada sesión de mercado. Con los mismos ingresos y el mismo bróker, tu cartera marca ${portfolioStr} frente a ${benchmarkStr} del plan automático en VWCE (${diffStr}).`;
    }

    if (diffZero) {
      return `Con los mismos ingresos, fechas y comisiones del mismo bróker, tu cartera suma actualmente ${portfolioStr}, igualando al plan automático en VWCE (${benchmarkStr}), con una diferencia de ${diffStr}.`;
    }

    return `Con los mismos ingresos, fechas y comisiones del mismo bróker, tu cartera suma actualmente ${portfolioStr} frente a ${benchmarkStr} del plan automático en VWCE, lo que supone una diferencia de ${diffStr}.`;
  }, [summary, isSinglePoint]);

  return (
    <ViewTemplate.Section id="sandbox-benchmark-comparison" variant="card">
      <Card.Header>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900">
              Tu cartera frente al plan automático
            </h3>
            <HelpTooltip {...SANDBOX_HELP.benchmarkPlan} />
            {summary?.hasMissingPrices && <Badge tone="amber">Datos parciales</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-slate-600">
            Evolución diaria en euros comparada frente a invertir los mismos ingresos en VWCE con el mismo bróker.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {loading && data && (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" role="status">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              Actualizando…
            </span>
          )}
          <span className="num text-xs text-slate-500">
            {points.length} {points.length === 1 ? 'sesión' : 'días'}
          </span>
        </div>
      </Card.Header>

      <Card.Body className="space-y-4">
        {loading && !data ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2.5 py-14 text-sm text-slate-600"
          >
            <Loader2 className="w-4 h-4 animate-spin text-slate-500" aria-hidden="true" />
            <span>Reconstruyendo evolución diaria frente a VWCE…</span>
          </div>
        ) : error && !data ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-4">
            <div className="flex items-start gap-2 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <p>{error}</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadComparison()}>
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reintentar
            </Button>
          </div>
        ) : summary ? (
          <>
            {/* Resumen métrico descriptivo (diferencia, TWR y caída máxima) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-md border border-slate-200 p-3.5">
                <p className="text-xs text-slate-600">Diferencia frente al plan VWCE</p>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                  <span className={`num text-base font-semibold ${resultToneOnLight(summary.differenceEur)}`}>
                    {formatSignedEur(summary.differenceEur)}
                  </span>
                  <span className={`num text-xs font-medium ${resultToneOnLight(summary.differenceEur)}`}>
                    ({formatSignedPct(summary.differencePct)})
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Plan automático:{' '}
                  <span className="num text-slate-700">
                    {formatCurrency(summary.benchmarkValue, 2)} €
                  </span>
                </p>
              </div>

              <div className="rounded-md border border-slate-200 p-3.5">
                <p className="flex items-center gap-1.5 text-xs text-slate-600">
                  <span>Rentabilidad ponderada (TWR)</span>
                  <HelpTooltip {...SANDBOX_HELP.twr} />
                </p>
                <p
                  className={`num mt-1 text-base font-semibold ${resultToneOnLight(
                    summary.portfolioTwr * 100,
                  )}`}
                >
                  {formatSignedPct(summary.portfolioTwr * 100)}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Plan VWCE:{' '}
                  <span className="num text-slate-700">
                    {formatSignedPct(summary.benchmarkTwr * 100)}
                  </span>
                </p>
              </div>

              <div className="rounded-md border border-slate-200 p-3.5">
                <p className="flex items-center gap-1.5 text-xs text-slate-600">
                  <span>Caída máxima (sobre TWR)</span>
                  <HelpTooltip {...SANDBOX_HELP.maxDrawdown} />
                </p>
                <p
                  className={`num mt-1 text-base font-semibold ${
                    cleanZero(summary.portfolioMaxDrawdown * 100) === 0
                      ? 'text-slate-500'
                      : 'text-rose-700'
                  }`}
                >
                  {cleanZero(summary.portfolioMaxDrawdown * 100) === 0
                    ? formatUnsignedPct(0)
                    : `−${formatUnsignedPct(summary.portfolioMaxDrawdown * 100)}`}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Plan VWCE:{' '}
                  <span className="num text-slate-700">
                    {cleanZero(summary.benchmarkMaxDrawdown * 100) === 0
                      ? formatUnsignedPct(0)
                      : `−${formatUnsignedPct(summary.benchmarkMaxDrawdown * 100)}`}
                  </span>
                </p>
              </div>
            </div>

            {summary.hasMissingPrices && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                <p className="leading-relaxed">
                  Faltan algunos cierres diarios históricos en euros; en esas fechas las posiciones afectadas se valoraron provisionalmente a coste de adquisición.
                </p>
              </div>
            )}

            {/* Leyenda explícita coherente con la paleta del libro contable */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-0.5 w-4 bg-[#1d5fbf]" aria-hidden="true" />
                <span className="font-medium text-slate-900">Tu cartera</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-0.5 w-4 bg-[#8a8a8a]" aria-hidden="true" />
                <span>Plan automático (VWCE)</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  className="inline-block w-4 border-t-2 border-dashed border-[#141414]"
                  aria-hidden="true"
                />
                <span>Capital aportado</span>
              </span>
            </div>

            {/* Gráfica Recharts sin degradados, líneas rectas y ejes Geist Mono */}
            <div className="h-[260px] sm:h-[310px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={points} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
                  <CartesianGrid stroke="#eeeeee" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(value: string) => formatUtcDay(value, AXIS_DATE_FORMAT)}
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
                  <Tooltip content={<ComparisonTooltip />} />
                  <Area
                    type="linear"
                    dataKey="portfolioValue"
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
                    name="Plan automático (VWCE)"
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

            {/* Bloque puramente descriptivo sin juicios ni recomendaciones */}
            <p className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 leading-relaxed">
              {descriptiveCopy}
            </p>
          </>
        ) : null}
      </Card.Body>
    </ViewTemplate.Section>
  );
}
