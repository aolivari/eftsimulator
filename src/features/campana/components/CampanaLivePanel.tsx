import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Info,
  Layers,
  Loader2,
  MinusCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  X,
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
import { SANDBOX_CATALOG, getSandboxEtf, isSandboxTicker } from '../../../data/sandboxCatalog';
import { roundEur } from '../../../engine/sandbox/ledger';
import { quoteBrokerBuy, quoteBrokerSell } from '../../../engine/sandbox/orders';
import { CAMPAIGN_ASSET_LABELS } from '../../../engine/sandbox/scoring';
import {
  Badge,
  Button,
  Card,
  GlossaryPanel,
  HelpTooltip,
  Input,
  Modal,
  SandboxOrderTicket,
  ViewTemplate,
  type SandboxOrderMode,
  type SandboxOrderPreview,
  type SandboxOrderSide,
} from '../../../shared/ui';
import { NUMBER_LOCALE, formatCurrency, formatPercent } from '../../../shared/utils';
import {
  CAMPAIGN_INITIAL_CAPITAL,
  SHARES_DECIMALS,
  type AssetClass,
  type CampaignLiveChallengeId,
  type CampaignStars,
  type DividendPolicy,
  type LedgerOperation,
  type LiveChallengeComparisonPoint,
  type LiveChallengeMarketQuote,
  type LiveChallengeStateSnapshot,
  type LiveChallengeSummary,
  type LiveChallengesResponseBody,
} from '../../../types';
import { CAMPANA_GLOSSARY_ITEMS, CAMPANA_HELP } from '../constants/helpTexts';
import { useCampanaScreen } from '../hooks/useCampanaScreen';
import { CampanaServiceError, campanaService } from '../services/campanaService';
import type { CampanaLivePanelProps, LiveChallengeViewScreen } from '../types';

const DEFAULT_BROKER_ID = 'myinvestor';
const ZERO_EPSILON = 0.005;
const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;
const BUDGET_PRESETS = [500, 1_000, 2_500, 5_000] as const;

interface LiveBrokerTerms {
  orderFeeText: string;
  custodyRuleText: string;
}

const LIVE_BROKER_TERMS: Record<string, LiveBrokerTerms> = {
  ing_active: {
    orderFeeText: 'Orden manual: 3 € + 0,1 % en compras y ventas',
    custodyRuleText: 'Custodia: 0 € con ≥ 1 operación por trimestre; si no, 4,84 €/ETF',
  },
  ing_inactive: {
    orderFeeText: 'Orden manual: 3 € + 0,1 % por cada compra o venta',
    custodyRuleText: 'Custodia: 4,84 € al trimestre por cada ETF en cartera',
  },
  myinvestor: {
    orderFeeText: 'Orden manual: 0,12 % por compra o venta (sin mínimo)',
    custodyRuleText: 'Custodia: 0 € sin condiciones',
  },
  traderepublic: {
    orderFeeText: 'Orden manual: 1 € fijo por compra o venta',
    custodyRuleText: 'Custodia: 0 € sin condiciones',
  },
  traditional_bank: {
    orderFeeText: 'Orden manual: 12 € fijos por cada compra o venta',
    custodyRuleText: 'Custodia: 0,20 % anual al trimestre (mínimo 5 €/trimestre)',
  },
};

const ASSET_CLASS_OPTIONS: ReadonlyArray<{ value: 'all' | AssetClass; label: string }> = [
  { value: 'all', label: 'Todas las clases' },
  { value: 'global_equity', label: CAMPAIGN_ASSET_LABELS.global_equity },
  { value: 'sp500', label: CAMPAIGN_ASSET_LABELS.sp500 },
  { value: 'tech', label: CAMPAIGN_ASSET_LABELS.tech },
  { value: 'defensive_equity', label: CAMPAIGN_ASSET_LABELS.defensive_equity },
  { value: 'bonds', label: CAMPAIGN_ASSET_LABELS.bonds },
  { value: 'gold', label: CAMPAIGN_ASSET_LABELS.gold },
  { value: 'cash', label: CAMPAIGN_ASSET_LABELS.cash },
];

const DIVIDEND_POLICY_LABELS: Record<DividendPolicy, string> = {
  acc: 'Acumulación',
  dist: 'Distribución',
};

const OPERATION_LABELS: Record<LedgerOperation['type'], string> = {
  deposit: 'Ingreso',
  buy: 'Compra',
  sell: 'Venta',
  fee: 'Comisión',
  custody: 'Custodia',
  dividend: 'Dividendo',
};

const LIVE_GLOSSARY_ITEMS = CAMPANA_GLOSSARY_ITEMS.filter((item) => item.id !== 'base-100');

const terFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const priceFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const shares4Fmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: SHARES_DECIMALS,
  maximumFractionDigits: SHARES_DECIMALS,
});

const sharesCompactFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: SHARES_DECIMALS,
});

const dateFmt = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const dateTimeFmt = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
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

function formatDateShortEs(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return dateFmt.format(parsed);
}

function formatDateTimeEs(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return dateTimeFmt.format(parsed);
}

function formatShortDayTick(yyyyMmDd: string): string {
  const parts = yyyyMmDd.split('-');
  if (parts.length !== 3) return yyyyMmDd;
  return `${parts[2]}/${parts[1]}`;
}

function formatRemainingText(
  daysRemaining: number,
  remainingMs: number,
  hasEnded: boolean,
): string {
  if (hasEnded || remainingMs <= 0) {
    return 'Plazo cumplido · pendiente de cierre';
  }
  if (remainingMs < ONE_DAY_MS) {
    const hours = Math.max(1, Math.ceil(remainingMs / ONE_HOUR_MS));
    return `${hours} ${hours === 1 ? 'hora' : 'horas'} restantes`;
  }
  return `${daysRemaining} ${daysRemaining === 1 ? 'día restante' : 'días restantes'}`;
}

function computeTimeProgressPct(
  startedAt: string,
  endsAt: string,
  remainingMs: number,
): number {
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return remainingMs <= 0 ? 100 : 0;
  }
  const totalMs = endMs - startMs;
  const elapsedMs = Math.min(totalMs, Math.max(0, totalMs - remainingMs));
  return Math.min(100, Math.max(0, (elapsedMs / totalMs) * 100));
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseDecimalInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function generateCreationKey(challengeId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `live-${challengeId}-${crypto.randomUUID()}`;
  }
  return `live-${challengeId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function generateOrderIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `live-order-${crypto.randomUUID()}`;
  }
  return `live-order-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof CampanaServiceError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

function getBrokerName(brokerId: string): string {
  return BROKER_CONFIGS.find((b) => b.id === brokerId)?.name ?? brokerId;
}

function formatYAxisTick(val: number): string {
  if (val === 0) return '0';
  if (Math.abs(val) >= 1000) {
    return `${(val / 1000).toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 1 })}k`;
  }
  return val.toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 0 });
}

function computeYAxisScale(points: readonly LiveChallengeComparisonPoint[]): {
  domain: [number, number];
  ticks: number[];
} {
  if (points.length === 0) {
    return { domain: [9000, 11000], ticks: [9000, 9500, 10000, 10500, 11000] };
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
    return { domain: [9000, 11000], ticks: [9000, 9500, 10000, 10500, 11000] };
  }

  const span = Math.max(maxVal - minVal, maxVal * 0.02, 100);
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

  return { domain: [minTick, maxTick], ticks };
}

function StarRow({
  earned,
  size = 'sm',
  tone = 'light',
}: {
  earned: CampaignStars;
  size?: 'sm' | 'lg';
  tone?: 'light' | 'dark';
}) {
  const iconSize = size === 'lg' ? 'w-6 h-6' : 'w-4 h-4';
  return (
    <div
      className="inline-flex items-center gap-1"
      aria-label={`${earned} de 3 estrellas`}
    >
      {[1, 2, 3].map((slot) => {
        const filled = slot <= earned;
        const colorClass =
          tone === 'dark'
            ? filled
              ? 'fill-white text-white'
              : 'text-white/25'
            : filled
              ? 'fill-slate-900 text-slate-900'
              : 'text-slate-300';
        return (
          <Star
            key={slot}
            className={`${iconSize} ${colorClass}`}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
}

interface LiveComparisonTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: LiveChallengeComparisonPoint }>;
}

function LiveComparisonTooltip({ active, payload }: LiveComparisonTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const diffEur = point.userValue - point.benchmarkValue;
  const diffPct = point.benchmarkValue > 0 ? (diffEur / point.benchmarkValue) * 100 : 0;

  return (
    <div className="rounded-md border border-slate-200 bg-white p-3 shadow-md text-xs space-y-2 sm:min-w-[230px]">
      <p className="font-semibold text-slate-900 border-b border-slate-100 pb-1.5">
        <span className="num">{formatDateShortEs(`${point.date}T00:00:00.000Z`)}</span>{' '}
        <span className="num">({point.date})</span>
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
            Plan automático (VWCE)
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
            Capital inicial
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

// ─── Subvista 1: Lista de los 3 retos en vivo ────────────────────────────────

interface LiveChallengesListProps {
  data: LiveChallengesResponseBody;
  selectedBrokerId: string;
  onSelectBrokerId: (brokerId: string) => void;
  startingChallengeId: string | null;
  openingPortfolioId: string | null;
  actionError: string | null;
  reloading: boolean;
  onReload: () => void;
  onStartChallenge: (challengeId: CampaignLiveChallengeId) => void;
  onOpenChallenge: (portfolioId: string) => void;
  onBackToHistory: () => void;
}

function LiveChallengesListView({
  data,
  selectedBrokerId,
  onSelectBrokerId,
  startingChallengeId,
  openingPortfolioId,
  actionError,
  reloading,
  onReload,
  onStartChallenge,
  onOpenChallenge,
  onBackToHistory,
}: LiveChallengesListProps) {
  const orderedSummaries: LiveChallengeSummary[] = [...data.challenges].sort(
    (a, b) => (a.challenge.durationDays ?? 0) - (b.challenge.durationDays ?? 0),
  );
  const selectedBroker =
    BROKER_CONFIGS.find((b) => b.id === selectedBrokerId) ?? BROKER_CONFIGS[0];
  const isBusy = startingChallengeId !== null || openingPortfolioId !== null;

  return (
    <div id="campana-live-list" className="space-y-4">
      {/* Cabecera distintiva: Retos en vivo vs Máquina del tiempo */}
      <ViewTemplate.Section id="campana-live-intro" variant="card">
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  Retos temporales con precios en vivo
                </h3>
                <Badge tone="slate">Tiempo real · EUR</Badge>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Compite contra el plan automático en <span className="num font-medium text-slate-900">VWCE</span> usando cotizaciones reales actuales en euros y un capital fijo obligatorio de{' '}
                <span className="num font-medium text-slate-900">10.000 €</span> ficticios.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-right">
                <div className="text-xs text-slate-600">Estrellas en vivo</div>
                <div className="mt-0.5 flex items-center justify-end gap-1.5">
                  <Star className="w-4 h-4 fill-slate-900 text-slate-900" aria-hidden="true" />
                  <span className="num text-base font-semibold text-slate-900">
                    {data.totalStars.earned} / {data.totalStars.maxPossible}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onReload}
                disabled={reloading || isBusy}
                aria-label="Actualizar retos en vivo"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Actualizar
              </Button>

              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onBackToHistory}
                disabled={isBusy}
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Máquina del tiempo
              </Button>
            </div>
          </div>

          {/* Diferencia explícita frente a la Máquina del tiempo */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg border border-slate-900 bg-slate-50 p-3.5 space-y-1">
              <p className="text-xs font-semibold text-slate-900">
                Retos en vivo (esta pestaña)
              </p>
              <p className="text-xs text-slate-700 leading-relaxed">
                Precios actuales de mercado en EUR sobre ETFs reales (fuente pública no oficial Yahoo Finance, con posible retraso; si el mercado está cerrado se aplica el último cierre). Capital único de{' '}
                <span className="num font-semibold text-slate-900">10.000 €</span> sin aportaciones mensuales y plazo en días naturales en tiempo real.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-1">
              <p className="text-xs font-semibold text-slate-900">
                Máquina del tiempo (pestaña anterior)
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Recorridos históricos pasados con fechas e instrumentos ocultos hasta cerrar el nivel, precios normalizados en base 100 y{' '}
                <span className="num font-medium text-slate-900">300 €/mes</span> ficticios.
              </p>
            </div>
          </div>

          {/* Reglas de las 3 estrellas en retos en vivo */}
          <ViewTemplate.Grid cols={3}>
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Star className="w-3.5 h-3.5 fill-slate-900 text-slate-900" aria-hidden="true" />
                <span>1.ª estrella · Plazo y reglas</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Alcanzar la fecha de cierre cumpliendo las reglas del reto (el de 2 semanas exige mantener al menos 3 clases de activo distintas al cierre).
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Star className="w-3.5 h-3.5 fill-slate-900 text-slate-900" aria-hidden="true" />
                <span>2.ª estrella · Caída máxima</span>
                <HelpTooltip {...CAMPANA_HELP.maxDrawdown} />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Mantener la caída máxima (TWR) dentro del límite permitido por el reto.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Star className="w-3.5 h-3.5 fill-slate-900 text-slate-900" aria-hidden="true" />
                <span>3.ª estrella · Plan automático</span>
                <HelpTooltip {...CAMPANA_HELP.benchmarkPlan} />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Igualar o superar el valor final del plan automático en VWCE con 10.000 € iniciales en el mismo bróker. Operar más no suma puntos.
              </p>
            </div>
          </ViewTemplate.Grid>
        </div>
      </ViewTemplate.Section>

      {/* Banner de retos activos en paralelo */}
      {data.activeChallenges.length > 0 && (
        <ViewTemplate.Section id="campana-live-active-banner" variant="card">
          <div className="p-5 space-y-3 border-l-4 border-l-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="slate">En curso</Badge>
                <h4 className="text-sm font-semibold text-slate-900">
                  Tienes <span className="num">{data.activeChallenges.length}</span>{' '}
                  {data.activeChallenges.length === 1 ? 'reto activo' : 'retos activos'}
                </h4>
              </div>
              <span className="text-xs text-slate-600">
                Puedes mantener activo uno de cada duración en paralelo.
              </span>
            </div>

            <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/50">
              {data.activeChallenges.map((active) => {
                const isOpeningThis = openingPortfolioId === active.portfolioId;
                return (
                  <div
                    key={active.portfolioId}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {active.publicTitle}
                        </span>
                        <span className="text-xs text-slate-600">
                          {getBrokerName(active.brokerId)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        <span className={active.hasEnded ? undefined : 'num'}>
                          {formatRemainingText(
                            active.daysRemaining,
                            active.remainingMs,
                            active.hasEnded,
                          )}
                        </span>{' '}
                        · Cierre:&nbsp;<span className="num">{formatDateTimeEs(active.endsAt)}</span>
                      </p>
                    </div>

                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => onOpenChallenge(active.portfolioId)}
                      className="w-full sm:w-auto shrink-0"
                    >
                      {isOpeningThis ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {isOpeningThis
                        ? 'Abriendo…'
                        : active.hasEnded
                          ? 'Ver resultado del cierre'
                          : 'Abrir reto activo'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        </ViewTemplate.Section>
      )}

      {/* Selector de bróker para nuevos retos */}
      <Card.Root>
        <Card.Header>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Bróker para tu próximo reto en vivo
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Tanto tus compras/ventas en EUR como el plan automático de referencia en VWCE aplican las tarifas del bróker elegido.
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span>Comisión de compra y venta</span>
                  <HelpTooltip {...CAMPANA_HELP.orderFee} />
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>Comisión de custodia</span>
                  <HelpTooltip {...CAMPANA_HELP.custody} />
                </span>
              </div>
            </div>
            <span className="text-xs text-slate-600 shrink-0">
              Seleccionado:{' '}
              <strong className="font-medium text-slate-900">{selectedBroker.name}</strong>
            </span>
          </div>
        </Card.Header>
        <Card.Body>
          <fieldset
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5"
            disabled={isBusy}
          >
            <legend className="sr-only">Bróker para el nuevo reto en vivo</legend>
            {BROKER_CONFIGS.map((broker) => {
              const selected = broker.id === selectedBrokerId;
              const terms = LIVE_BROKER_TERMS[broker.id];
              return (
                <label
                  key={broker.id}
                  className={`flex items-start gap-2.5 rounded-lg border p-3 transition-colors cursor-pointer ${
                    selected
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  } ${isBusy ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  <input
                    type="radio"
                    name="live-challenge-broker"
                    value={broker.id}
                    checked={selected}
                    onChange={() => onSelectBrokerId(broker.id)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {selected && <Check className="w-2.5 h-2.5" />}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900">{broker.name}</div>
                    {terms ? (
                      <div className="text-xs text-slate-600 leading-relaxed">
                        <p>{terms.orderFeeText}</p>
                        <p>{terms.custodyRuleText}</p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-600 leading-relaxed">{broker.description}</p>
                    )}
                  </div>
                </label>
              );
            })}
          </fieldset>
        </Card.Body>
      </Card.Root>

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
          <p>{actionError}</p>
        </div>
      )}

      {/* Tarjetas de los 3 retos en vivo */}
      <ViewTemplate.Section id="campana-live-cards" variant="plain">
        <div className="space-y-3">
          {orderedSummaries.map((summary) => {
            const { challenge, bestStars, completedCount, activeAttempt } = summary;
            const challengeId = challenge.id as CampaignLiveChallengeId;
            const isStartingThis = startingChallengeId === challengeId;
            const isOpeningThis =
              activeAttempt !== null && openingPortfolioId === activeAttempt.portfolioId;
            const progressPct = activeAttempt
              ? computeTimeProgressPct(
                  activeAttempt.startedAt,
                  activeAttempt.endsAt,
                  activeAttempt.remainingMs,
                )
              : 0;

            let statusBadge: React.ReactNode;
            if (activeAttempt) {
              statusBadge = (
                <Badge tone="slate">
                  {activeAttempt.hasEnded ? 'Plazo cumplido' : 'En curso'}
                </Badge>
              );
            } else if (bestStars >= 1) {
              statusBadge = <Badge tone="emerald">Completado</Badge>;
            } else if (completedCount > 0) {
              statusBadge = <Badge tone="slate">Finalizado</Badge>;
            } else {
              statusBadge = <Badge tone="slate">Disponible</Badge>;
            }

            return (
              <Card.Root key={challenge.id} className="bg-white">
                <Card.Body className="p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-semibold text-slate-900">
                          {challenge.publicTitle}
                        </h4>
                        {statusBadge}
                        {(completedCount > 0 || bestStars > 0) && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                            <StarRow earned={bestStars} />
                            <span className="num font-medium text-slate-900">{bestStars}/3</span>
                            {completedCount > 0 && (
                              <span className="num text-slate-500">
                                ({completedCount} {completedCount === 1 ? 'edición' : 'ediciones'})
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      <p className="text-sm text-slate-600 leading-relaxed">
                        {challenge.publicDescription}
                      </p>

                      {challenge.minAssetClasses !== undefined && (
                        <div className="pt-1">
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-900">
                            <Layers className="w-3.5 h-3.5 text-slate-700 shrink-0" aria-hidden="true" />
                            <span>
                              Requisito al cierre: mínimo{' '}
                              <span className="num font-semibold">{challenge.minAssetClasses}</span>{' '}
                              clases de activo distintas en cartera
                            </span>
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {activeAttempt ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => onOpenChallenge(activeAttempt.portfolioId)}
                          className="w-full sm:w-auto"
                        >
                          {isOpeningThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {isOpeningThis
                            ? 'Abriendo…'
                            : activeAttempt.hasEnded
                              ? 'Ver cierre del reto'
                              : 'Abrir reto activo'}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => onStartChallenge(challengeId)}
                          className="w-full sm:w-auto"
                        >
                          {isStartingThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : completedCount > 0 ? (
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {isStartingThis
                            ? 'Iniciando…'
                            : completedCount > 0
                              ? 'Nueva edición'
                              : 'Apuntarse al reto'}
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Estado detallado si este tipo de reto ya está activo */}
                  {activeAttempt && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                          <Clock className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                          <span className={activeAttempt.hasEnded ? undefined : 'num'}>
                            {formatRemainingText(
                              activeAttempt.daysRemaining,
                              activeAttempt.remainingMs,
                              activeAttempt.hasEnded,
                            )}
                          </span>
                        </span>
                        <span className="text-slate-600">
                          {getBrokerName(activeAttempt.brokerId)} ·{' '}
                          Cierra&nbsp;el&nbsp;<span className="num">{formatDateTimeEs(activeAttempt.endsAt)}</span>
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`Progreso temporal de ${challenge.publicTitle}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(progressPct)}
                        className="h-1.5 w-full overflow-hidden rounded-full border border-slate-200 bg-white"
                      >
                        <div
                          className="h-full bg-slate-900 transition-[width] duration-300 motion-reduce:transition-none"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Parámetros objetivos del reto */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
                    <div>
                      <span className="text-slate-600 block">Duración</span>
                      <span className="num font-semibold text-slate-900">
                        {challenge.durationDays ?? 0} días
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600 block">Capital obligatorio</span>
                      <span className="num font-semibold text-slate-900">
                        {formatCurrency(challenge.initialCapital)} € · 0 €/mes
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600 block">Límite de caída (2.ª estrella)</span>
                      <span className="num font-semibold text-slate-900">
                        {formatPercent(challenge.maxDrawdownLimit * 100, 0)} %
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600 block">Diversificación al cierre</span>
                      <span className="num font-semibold text-slate-900">
                        {challenge.minAssetClasses !== undefined
                          ? `Mín. ${challenge.minAssetClasses} clases`
                          : 'Sin mínimo'}
                      </span>
                    </div>
                  </div>
                </Card.Body>
              </Card.Root>
            );
          })}
        </div>
      </ViewTemplate.Section>

      {/* Historial reciente de ediciones cerradas */}
      {data.recentFinished.length > 0 && (
        <Card.Root>
          <Card.Header>
            <div className="space-y-0.5">
              <h3 className="text-base font-semibold text-slate-900">
                Ediciones finalizadas recientemente
              </h3>
              <p className="text-xs text-slate-600">
                Consulta el resultado congelado al cierre de cualquiera de tus retos terminados.
              </p>
            </div>
            <Badge tone="slate">
              <span className="num">{data.recentFinished.length}</span>
            </Badge>
          </Card.Header>

          <div className="divide-y divide-slate-100">
            {data.recentFinished.map((item) => {
              const isOpeningThis = openingPortfolioId === item.portfolioId;
              return (
                <div
                  key={item.portfolioId}
                  className="px-4 py-3.5 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {item.publicTitle}
                      </span>
                      <StarRow earned={item.stars} />
                      <span className="num text-xs font-medium text-slate-900">
                        {item.stars}/3
                      </span>
                      <span className="text-xs text-slate-600">
                        {getBrokerName(item.brokerId)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      <span className="num">{formatDateShortEs(item.startedAt)}</span> –{' '}
                      <span className="num">{formatDateShortEs(item.finishedAt)}</span>
                      {item.scoreSummary && (
                        <>
                          {' '}·{' '}
                          Valor&nbsp;final:&nbsp;<span className="num">{formatEurExact(item.scoreSummary.userFinalValue)}</span>
                        </>
                      )}
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => onOpenChallenge(item.portfolioId)}
                    className="w-full sm:w-auto shrink-0"
                  >
                    {isOpeningThis && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    )}
                    {isOpeningThis ? 'Abriendo…' : 'Ver resultado'}
                  </Button>
                </div>
              );
            })}
          </div>
        </Card.Root>
      )}

      <GlossaryPanel
        id="campana-live-glossary"
        title="Conceptos clave de los retos en vivo"
        description="Cómo funcionan las comisiones, la custodia, los dividendos, la regla FIFO, la caída máxima y el plan automático de referencia."
        items={LIVE_GLOSSARY_ITEMS}
        defaultExpanded={false}
      />
    </div>
  );
}

// ─── Subvista 2: Operativa de un reto en vivo activo ─────────────────────────

interface LiveChallengeActiveViewProps {
  snapshot: LiveChallengeStateSnapshot;
  onSnapshotChange: (next: LiveChallengeStateSnapshot, justFinished?: boolean) => void;
  onBackToList: () => void;
  onReloadState: () => Promise<void>;
  onAbandoned: () => void;
}

function LiveChallengeActiveView({
  snapshot,
  onSnapshotChange,
  onBackToList,
  onReloadState,
  onAbandoned,
}: LiveChallengeActiveViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [assetClassFilter, setAssetClassFilter] = useState<'all' | AssetClass>('all');
  const [policyFilter, setPolicyFilter] = useState<'all' | DividendPolicy>('all');
  const [onlyHeld, setOnlyHeld] = useState(false);

  const [selectedTicker, setSelectedTicker] = useState<string>(
    () => snapshot.state.positions[0]?.ticker ?? SANDBOX_CATALOG[0]?.ticker ?? 'VWCE',
  );

  const [quotesByTicker, setQuotesByTicker] = useState<Record<string, LiveChallengeMarketQuote>>(
    () => ({ ...snapshot.valuation.quotes }),
  );
  const [quoteLoadingTicker, setQuoteLoadingTicker] = useState<string | null>(null);
  const [quoteErrors, setQuoteErrors] = useState<Record<string, string>>({});

  const [side, setSide] = useState<SandboxOrderSide>('buy');
  const [mode, setMode] = useState<SandboxOrderMode>('budget');
  const [rawAmount, setRawAmount] = useState('');
  const [sellAll, setSellAll] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderSuccess, setOrderSuccess] = useState<string | null>(null);

  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string | null>(null);
  const [abandonModalOpen, setAbandonModalOpen] = useState(false);
  const [abandoning, setAbandoning] = useState(false);
  const [abandonError, setAbandonError] = useState<string | null>(null);

  const quoteSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    if (!snapshot.valuation.quotes) return;
    setQuotesByTicker((prev) => ({
      ...prev,
      ...snapshot.valuation.quotes,
    }));
  }, [snapshot.valuation.quotes]);

  const brokerName = useMemo(
    () => getBrokerName(snapshot.portfolio.brokerId),
    [snapshot.portfolio.brokerId],
  );

  const positionByTicker = useMemo(
    () => new Map(snapshot.state.positions.map((p) => [p.ticker, p])),
    [snapshot.state.positions],
  );

  const filteredCatalog = useMemo(() => {
    const query = normalizeSearchText(searchQuery);
    return SANDBOX_CATALOG.filter((etf) => {
      if (assetClassFilter !== 'all' && etf.assetClass !== assetClassFilter) return false;
      if (policyFilter !== 'all' && etf.dividendPolicy !== policyFilter) return false;
      if (onlyHeld && !positionByTicker.has(etf.ticker)) return false;

      if (!query) return true;
      const haystack = normalizeSearchText(
        `${etf.ticker} ${etf.name} ${etf.isin} ${etf.issuer} ${CAMPAIGN_ASSET_LABELS[etf.assetClass]}`,
      );
      return haystack.includes(query);
    });
  }, [searchQuery, assetClassFilter, policyFilter, onlyHeld, positionByTicker]);

  const selectedEtf = useMemo(
    () =>
      SANDBOX_CATALOG.find((etf) => etf.ticker === selectedTicker) ??
      SANDBOX_CATALOG[0] ??
      null,
    [selectedTicker],
  );

  const fetchQuoteForTicker = useCallback(async (ticker: string) => {
    const seq = ++quoteSeqRef.current;
    setQuoteLoadingTicker(ticker);
    setQuoteErrors((prev) => {
      if (!(ticker in prev)) return prev;
      const next = { ...prev };
      delete next[ticker];
      return next;
    });

    try {
      const res = await campanaService.getLiveChallengeQuotes([ticker]);
      if (quoteSeqRef.current !== seq) return;
      const quote = res.quotes[ticker];
      if (quote) {
        setQuotesByTicker((prev) => ({ ...prev, [ticker]: quote }));
      } else {
        setQuoteErrors((prev) => ({
          ...prev,
          [ticker]: `No hay cotización disponible en EUR para ${ticker}.`,
        }));
      }
    } catch (err: unknown) {
      if (quoteSeqRef.current !== seq) return;
      setQuoteErrors((prev) => ({
        ...prev,
        [ticker]: getErrorMessage(err, `No se pudo obtener la cotización en EUR de ${ticker}.`),
      }));
    } finally {
      if (quoteSeqRef.current === seq) {
        setQuoteLoadingTicker(null);
      }
    }
  }, []);

  useEffect(() => {
    if (!selectedEtf) return;
    if (quotesByTicker[selectedEtf.ticker] || quoteErrors[selectedEtf.ticker]) return;
    void fetchQuoteForTicker(selectedEtf.ticker);
  }, [selectedEtf, quotesByTicker, quoteErrors, fetchQuoteForTicker]);

  const selectedQuote = selectedEtf ? (quotesByTicker[selectedEtf.ticker] ?? null) : null;
  const heldShares = selectedEtf ? (positionByTicker.get(selectedEtf.ticker)?.shares ?? 0) : 0;

  const preview: SandboxOrderPreview | null = useMemo(() => {
    if (!snapshot.canTrade) {
      return { ok: false, reason: 'El plazo del reto ha terminado y ya no admite órdenes.' };
    }
    if (!selectedEtf || !selectedQuote) return null;

    if (side === 'buy') {
      const trimmed = rawAmount.trim();
      if (!trimmed) return null;
      const parsed = parseDecimalInput(trimmed);
      if (parsed === null || parsed <= 0) {
        return {
          ok: false,
          reason:
            mode === 'budget'
              ? 'Introduce un importe válido en euros mayor que 0.'
              : 'Introduce un número válido de participaciones mayor que 0.',
        };
      }

      const quoteRes = quoteBrokerBuy(
        snapshot.state,
        {
          brokerId: snapshot.portfolio.brokerId,
          ticker: selectedEtf.ticker,
          price: selectedQuote.price,
          ...(mode === 'budget' ? { budget: parsed } : { shares: parsed }),
        },
        { isKnownTicker: isSandboxTicker },
      );

      if (!quoteRes.ok) {
        return { ok: false, reason: quoteRes.reason };
      }

      return {
        ok: true,
        shares: quoteRes.quote.shares,
        amount: quoteRes.quote.amount,
        fee: quoteRes.quote.fee,
        cashAfter: quoteRes.quote.cashAfter,
      };
    }

    if (heldShares <= 0) {
      return {
        ok: false,
        reason: `No tienes participaciones de ${selectedEtf.ticker} para vender.`,
      };
    }

    if (sellAll) {
      const quoteRes = quoteBrokerSell(snapshot.state, {
        brokerId: snapshot.portfolio.brokerId,
        ticker: selectedEtf.ticker,
        price: selectedQuote.price,
      });
      if (!quoteRes.ok) {
        return { ok: false, reason: quoteRes.reason };
      }
      return {
        ok: true,
        shares: quoteRes.quote.shares,
        amount: quoteRes.quote.amount,
        fee: quoteRes.quote.fee,
        cashAfter: quoteRes.quote.cashAfter,
      };
    }

    const trimmed = rawAmount.trim();
    if (!trimmed) return null;
    const parsed = parseDecimalInput(trimmed);
    if (parsed === null || parsed <= 0) {
      return {
        ok: false,
        reason: 'Introduce un número válido de participaciones mayor que 0.',
      };
    }

    const quoteRes = quoteBrokerSell(snapshot.state, {
      brokerId: snapshot.portfolio.brokerId,
      ticker: selectedEtf.ticker,
      price: selectedQuote.price,
      shares: parsed,
    });
    if (!quoteRes.ok) {
      return { ok: false, reason: quoteRes.reason };
    }

    return {
      ok: true,
      shares: quoteRes.quote.shares,
      amount: quoteRes.quote.amount,
      fee: quoteRes.quote.fee,
      cashAfter: quoteRes.quote.cashAfter,
    };
  }, [
    selectedEtf,
    selectedQuote,
    side,
    mode,
    rawAmount,
    sellAll,
    heldShares,
    snapshot.canTrade,
    snapshot.state,
    snapshot.portfolio.brokerId,
  ]);

  const draftSignature = `${snapshot.portfolio.id}|${selectedEtf?.ticker ?? ''}|${side}|${mode}|${sellAll ? 'all' : 'exact'}|${rawAmount.trim()}`;

  const handleSelectEtf = (ticker: string) => {
    if (submittingOrder) return;
    if (ticker !== selectedTicker) {
      setRawAmount('');
    }
    setSelectedTicker(ticker);
    setSellAll(false);
    setOrderError(null);
    setOrderSuccess(null);
    idempotencyRef.current = null;
  };

  const handleSideChange = (nextSide: SandboxOrderSide) => {
    if (submittingOrder) return;
    setSide(nextSide);
    setRawAmount('');
    setSellAll(false);
    setOrderError(null);
    setOrderSuccess(null);
    idempotencyRef.current = null;
  };

  const handleModeChange = (nextMode: SandboxOrderMode) => {
    if (submittingOrder) return;
    setMode(nextMode);
    setRawAmount('');
    setOrderError(null);
    setOrderSuccess(null);
    idempotencyRef.current = null;
  };

  const handleRawAmountChange = (nextValue: string) => {
    setSellAll(false);
    setRawAmount(nextValue);
    setOrderError(null);
    setOrderSuccess(null);
  };

  const handleSellAll = () => {
    if (submittingOrder || heldShares <= 0) return;
    setSellAll(true);
    setRawAmount(String(heldShares).replace('.', ','));
    setOrderError(null);
    setOrderSuccess(null);
  };

  const handleSelectBudgetPreset = (amount: number) => {
    if (submittingOrder) return;
    setRawAmount(String(amount));
    setOrderError(null);
    setOrderSuccess(null);
  };

  const handleConfirmOrder = async () => {
    if (submittingRef.current || !selectedEtf || !preview?.ok || !snapshot.canTrade) return;

    const isSellAllOrder = side === 'sell' && sellAll;
    const parsed = isSellAllOrder ? null : parseDecimalInput(rawAmount);
    if (!isSellAllOrder && (parsed === null || parsed <= 0)) return;

    if (!idempotencyRef.current || idempotencyRef.current.signature !== draftSignature) {
      idempotencyRef.current = {
        signature: draftSignature,
        key: generateOrderIdempotencyKey(),
      };
    }

    const idempotencyKey = idempotencyRef.current.key;
    submittingRef.current = true;
    setSubmittingOrder(true);
    setOrderError(null);
    setOrderSuccess(null);

    try {
      const res =
        side === 'buy'
          ? await campanaService.buyLiveChallengeAsset({
              portfolioId: snapshot.portfolio.id,
              ticker: selectedEtf.ticker,
              ...(mode === 'budget' ? { budget: parsed ?? 0 } : { shares: parsed ?? 0 }),
              idempotencyKey,
            })
          : await campanaService.sellLiveChallengeAsset({
              portfolioId: snapshot.portfolio.id,
              ticker: selectedEtf.ticker,
              ...(isSellAllOrder ? { sellAll: true } : { shares: parsed ?? 0 }),
              idempotencyKey,
            });

      idempotencyRef.current = null;
      setQuotesByTicker((prev) => ({
        ...prev,
        ...res.valuation.quotes,
        [res.priceInfo.ticker]: res.priceInfo,
      }));
      onSnapshotChange(res, false);
      setRawAmount('');
      setSellAll(false);
      setOrderSuccess(
        `${side === 'buy' ? 'Compra' : 'Venta'} ejecutada: ${shares4Fmt.format(res.operation.shares)} part. de ${res.operation.ticker} a ${priceFmt.format(res.operation.price)} €.`,
      );
    } catch (err: unknown) {
      if (err instanceof CampanaServiceError && err.code === 'challenge_finished') {
        try {
          const latest = await campanaService.getLiveChallengeState(snapshot.portfolio.id);
          onSnapshotChange(latest, latest.justFinished || latest.portfolio.status === 'finished');
          return;
        } catch {
          // Si falla la recarga, mostramos el mensaje original.
        }
      }
      setOrderError(getErrorMessage(err, 'No se pudo ejecutar la orden en el reto en vivo.'));
    } finally {
      submittingRef.current = false;
      setSubmittingOrder(false);
    }
  };

  const handleReload = async () => {
    if (reloading || submittingOrder || abandoning) return;
    setReloading(true);
    setReloadError(null);
    try {
      await onReloadState();
    } catch (err: unknown) {
      setReloadError(getErrorMessage(err, 'No se pudo actualizar el estado del reto en vivo.'));
    } finally {
      setReloading(false);
    }
  };

  const handleConfirmAbandon = async () => {
    if (abandoning || submittingOrder) return;
    setAbandoning(true);
    setAbandonError(null);
    try {
      await campanaService.abandonLiveChallenge(snapshot.portfolio.id);
      setAbandonModalOpen(false);
      onAbandoned();
    } catch (err: unknown) {
      if (err instanceof CampanaServiceError && err.code === 'challenge_finished') {
        setAbandonModalOpen(false);
        await onReloadState();
        return;
      }
      setAbandonError(getErrorMessage(err, 'No se pudo abandonar el reto en vivo.'));
    } finally {
      setAbandoning(false);
    }
  };

  const hasFilters =
    searchQuery.trim() !== '' ||
    assetClassFilter !== 'all' ||
    policyFilter !== 'all' ||
    onlyHeld;

  const clearFilters = () => {
    setSearchQuery('');
    setAssetClassFilter('all');
    setPolicyFilter('all');
    setOnlyHeld(false);
  };

  const progressPct = computeTimeProgressPct(
    snapshot.startedAt,
    snapshot.endsAt,
    snapshot.remainingMs,
  );
  const globalResult = roundEur(snapshot.valuation.totalValue - CAMPAIGN_INITIAL_CAPITAL);
  const globalResultPct =
    CAMPAIGN_INITIAL_CAPITAL > 0 ? (globalResult / CAMPAIGN_INITIAL_CAPITAL) * 100 : 0;
  const totalCosts = roundEur(snapshot.state.totalFees + snapshot.state.totalCustody);
  const orderedOperations = useMemo(
    () => [...snapshot.operations].reverse(),
    [snapshot.operations],
  );

  const ticketInstrument = selectedEtf
    ? {
        label: selectedEtf.ticker,
        name: selectedEtf.name,
        subtitle: `${CAMPAIGN_ASSET_LABELS[selectedEtf.assetClass]} · ${DIVIDEND_POLICY_LABELS[selectedEtf.dividendPolicy]} · TER ${terFmt.format(selectedEtf.ter)} % · ${selectedEtf.isin}`,
      }
    : null;

  const heldClassesNames =
    snapshot.diversification.heldAssetClasses.length > 0
      ? snapshot.diversification.heldAssetClasses
          .map((c) => CAMPAIGN_ASSET_LABELS[c])
          .join(', ')
      : 'Ninguna clase en cartera todavía';

  return (
    <div id="campana-live-active" className="space-y-4">
      {/* 1. Cabecera del reto activo */}
      <ViewTemplate.Section id="campana-live-active-header" variant="card">
        <div className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-slate-900">
                  {snapshot.challenge.publicTitle}
                </h3>
                <Badge tone="slate">En vivo · EUR</Badge>
                <Badge tone="slate">{brokerName}</Badge>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {snapshot.challenge.publicDescription}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 pt-0.5">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                  <span>
                    Inicio: <span className="num">{formatDateTimeEs(snapshot.startedAt)}</span> ·{' '}
                    Cierre:&nbsp;<span className="num">{formatDateTimeEs(snapshot.endsAt)}</span>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>Límite de caída (2.ª estrella):</span>
                  <strong className="num font-semibold text-slate-900">
                    {formatPercent(snapshot.challenge.maxDrawdownLimit * 100, 0)} %
                  </strong>
                  <HelpTooltip {...CAMPANA_HELP.maxDrawdown} />
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleReload()}
                disabled={reloading || submittingOrder || abandoning}
                aria-label="Actualizar valoración y estado del reto"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Actualizar
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAbandonError(null);
                  setAbandonModalOpen(true);
                }}
                disabled={submittingOrder || abandoning}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Abandonar reto
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onBackToList}
                disabled={submittingOrder || abandoning}
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Volver a retos
              </Button>
            </div>
          </div>

          {/* Barra de progreso temporal */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>Tiempo hasta el cierre</span>
              <span className="font-medium text-slate-900">
                <span className={snapshot.hasEnded ? undefined : 'num'}>
                  {formatRemainingText(
                    snapshot.daysRemaining,
                    snapshot.remainingMs,
                    snapshot.hasEnded,
                  )}
                </span>{' '}
                <span className="num">({formatPercent(progressPct, 0)} %)</span>
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Progreso temporal del reto en vivo"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPct)}
              className="h-2 w-full overflow-hidden rounded-full border border-slate-200 bg-slate-100"
            >
              <div
                className="h-full bg-slate-900 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {reloadError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{reloadError}</span>
            </div>
          )}
        </div>
      </ViewTemplate.Section>

      {/* Plazo terminado sin precios suficientes: el servidor no puntúa hasta tenerlos todos */}
      {snapshot.hasEnded && (
        <div
          id="campana-live-pending-evaluation"
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="font-semibold">Evaluación pendiente: </strong>
              el plazo terminó el{' '}
              <span className="num">{formatDateTimeEs(snapshot.endsAt)}</span>, pero la fuente de
              precios no ha dado todos los cierres y no se ha fijado ninguna puntuación. Se
              calculará con los cierres hasta esa fecha, no con los precios de hoy que ves aquí.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={() => void handleReload()}
            disabled={reloading || submittingOrder || abandoning}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Reintentar evaluación
          </Button>
        </div>
      )}

      {/* 2. Única tarjeta negra de la pantalla */}
      <section
        aria-labelledby="campana-live-total-value-label"
        className="overflow-hidden rounded-lg bg-[#0a0a0a] text-white"
      >
        <div className="px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <p id="campana-live-total-value-label" className="text-sm text-white/60">
                Valor actual del reto en vivo
              </p>
              <p
                id="campana-live-total-value"
                className="num mt-1 text-[36px] sm:text-[44px] font-semibold leading-none tracking-[-0.03em]"
              >
                {formatCurrency(cleanZero(snapshot.valuation.totalValue), 2)}
                <span className="ml-1 text-[0.55em] font-normal text-white/50">€</span>
              </p>
              <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-white/70">
                <span>Frente a los 10.000 € iniciales:</span>
                <span className={`num font-medium ${resultToneOnDark(globalResult)}`}>
                  {formatSignedEur(globalResult)}
                </span>
                <span className={`num font-medium ${resultToneOnDark(globalResult)}`}>
                  ({formatSignedPercent(globalResultPct)})
                </span>
              </p>
            </div>

            <div className="text-xs text-white/60 space-y-1 sm:text-right shrink-0">
              <p className="num text-white/90 font-medium">
                {formatRemainingText(
                  snapshot.daysRemaining,
                  snapshot.remainingMs,
                  snapshot.hasEnded,
                )}
              </p>
              <p className="num">Cierre: {formatDateTimeEs(snapshot.endsAt)}</p>
              <p>
                {brokerName} · Caída máx.{' '}
                <span className="num text-white/80">
                  {formatPercent(snapshot.challenge.maxDrawdownLimit * 100, 0)} %
                </span>
              </p>
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#262626] border-t border-[#262626]">
          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Efectivo disponible</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatCurrency(cleanZero(snapshot.state.cash), 2)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              En activos:{' '}
              <span className="num">{formatEurExact(snapshot.valuation.positionsValue)}</span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="flex items-center gap-1.5 text-xs text-white/60">
              <span>Comisiones y custodia</span>
              <HelpTooltip {...CAMPANA_HELP.feesAndCustody} tone="dark" />
            </dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatCurrency(cleanZero(totalCosts), 2)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              Neto tras prov. IRPF:{' '}
              <span className="num">{formatEurExact(snapshot.valuation.netValue)}</span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">
              {snapshot.diversification.requiredAssetClasses !== null
                ? 'Diversificación obligatoria al cierre'
                : 'Clases de activo en cartera'}
            </dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold flex flex-wrap items-baseline gap-2">
              {snapshot.diversification.requiredAssetClasses !== null ? (
                <>
                  <span>
                    {snapshot.diversification.heldCount} de{' '}
                    {snapshot.diversification.requiredAssetClasses} clases
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      snapshot.diversification.met ? 'text-[#5b9bff]' : 'text-white/70'
                    }`}
                  >
                    {snapshot.diversification.met
                      ? 'Requisito cubierto'
                      : `Faltan ${snapshot.diversification.requiredAssetClasses - snapshot.diversification.heldCount}`}
                  </span>
                </>
              ) : (
                <span>
                  {snapshot.diversification.heldCount}{' '}
                  {snapshot.diversification.heldCount === 1 ? 'clase' : 'clases'}
                </span>
              )}
            </dd>
            <dd className="mt-0.5 text-xs text-white/55 truncate" title={heldClassesNames}>
              {heldClassesNames}
            </dd>
          </div>
        </dl>
      </section>

      {/* Avisos objetivos de valoración / custodia / splits */}
      {snapshot.valuation.missingPrices.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="leading-relaxed">
            No se pudo obtener la cotización en vivo de{' '}
            <strong className="num font-semibold">
              {snapshot.valuation.missingPrices.join(', ')}
            </strong>
            . Esas posiciones se valoran provisionalmente a su precio de coste.
          </p>
        </div>
      )}

      {snapshot.deferredCustody > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="leading-relaxed">
            Quedan{' '}
            <strong className="num font-semibold">
              {formatEurExact(snapshot.deferredCustody)}
            </strong>{' '}
            de custodia trimestral aplazada por falta de efectivo disponible.
          </p>
        </div>
      )}

      {snapshot.valuation.splitWarnings.map((sw) => (
        <div
          key={sw.ticker}
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="leading-relaxed">{sw.message}</p>
        </div>
      ))}

      {/* 3. Área operativa: Posiciones + Buscador ETFs reales EUR (izq.) y Ticket (der.) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 min-w-0 space-y-4">
          {/* Posiciones actualmente en cartera */}
          <Card.Root>
            <Card.Header>
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Posiciones abiertas en este reto
                </h3>
                <p className="text-xs text-slate-600">
                  Valoradas con las últimas cotizaciones en EUR recibidas del servidor. Haz clic en una posición para operar sobre ella.
                </p>
              </div>
              <Badge tone="slate">
                <span className="num">{snapshot.state.positions.length}</span> en cartera
              </Badge>
            </Card.Header>

            {snapshot.state.positions.length === 0 ? (
              <Card.Body>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Aún no has comprado ningún ETF en este reto. Selecciona un instrumento del catálogo inferior para consultar su precio en euros y lanzar una orden.
                </p>
              </Card.Body>
            ) : (
              <div className="divide-y divide-slate-100">
                {snapshot.state.positions.map((pos) => {
                  const etf = getSandboxEtf(pos.ticker);
                  const quote = quotesByTicker[pos.ticker];
                  const isMissing = snapshot.valuation.missingPrices.includes(pos.ticker);
                  const unitPrice = quote?.price ?? pos.averagePrice;
                  const marketValue = roundEur(pos.shares * unitPrice);
                  const gainEur = roundEur(marketValue - pos.cost);
                  const gainPct = pos.cost > 0 ? (gainEur / pos.cost) * 100 : 0;
                  const isSelected = selectedEtf?.ticker === pos.ticker;

                  return (
                    <button
                      key={pos.ticker}
                      type="button"
                      disabled={submittingOrder}
                      onClick={() => handleSelectEtf(pos.ticker)}
                      className={`w-full text-left px-4 py-3.5 sm:px-6 transition-colors cursor-pointer border-l-2 ${
                        isSelected
                          ? 'bg-slate-50 border-l-slate-900'
                          : 'bg-white border-l-transparent hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="num text-sm font-semibold text-slate-900">
                              {pos.ticker}
                            </span>
                            {etf && (
                              <Badge tone="slate">{CAMPAIGN_ASSET_LABELS[etf.assetClass]}</Badge>
                            )}
                            {isMissing && <Badge tone="amber">A coste</Badge>}
                          </div>
                          <p className="text-xs text-slate-700 truncate">
                            {etf?.name ?? pos.ticker}
                          </p>
                          <p className="text-xs text-slate-600">
                            <span className="num">{shares4Fmt.format(pos.shares)} part.</span> · Coste medio{' '}
                            <span className="num">{priceFmt.format(pos.averagePrice)} €</span>
                          </p>
                        </div>

                        <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-1 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                          <span className="num text-sm font-semibold text-slate-900">
                            {formatEurExact(marketValue)}
                          </span>
                          <span className={`num text-xs font-medium ${resultToneOnLight(gainEur)}`}>
                            {formatSignedEur(gainEur)} ({formatSignedPercent(gainPct)})
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card.Root>

          {/* Catálogo cerrado de ETFs reales en EUR */}
          <Card.Root>
            <Card.Header>
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Catálogo de ETFs reales en EUR
                </h3>
                <p className="text-xs text-slate-600">
                  Selecciona cualquier instrumento para ver su cotización actual en euros (con mercado cerrado se aplica el último cierre).
                </p>
              </div>
              <Badge tone="slate">
                <span className="num">{filteredCatalog.length}</span> de{' '}
                <span className="num">{SANDBOX_CATALOG.length}</span>
              </Badge>
            </Card.Header>

            <div className="p-4 sm:px-6 border-b border-slate-100 space-y-3">
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por ticker, nombre, emisor o ISIN…"
                aria-label="Buscar ETF en el catálogo EUR"
                icon={<Search className="w-4 h-4" aria-hidden="true" />}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={assetClassFilter}
                  onChange={(e) => setAssetClassFilter(e.target.value as 'all' | AssetClass)}
                  aria-label="Filtrar por clase de activo"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 outline-none focus:border-slate-900"
                >
                  {ASSET_CLASS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  value={policyFilter}
                  onChange={(e) => setPolicyFilter(e.target.value as 'all' | DividendPolicy)}
                  aria-label="Filtrar por política de dividendo"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 outline-none focus:border-slate-900"
                >
                  <option value="all">Cualquier dividendo</option>
                  <option value="acc">Acumulación</option>
                  <option value="dist">Distribución</option>
                </select>
              </div>

              {(snapshot.state.positions.length > 0 || hasFilters) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {snapshot.state.positions.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setOnlyHeld((prev) => !prev)}
                      aria-pressed={onlyHeld}
                      className={`px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer ${
                        onlyHeld
                          ? 'border-slate-900 bg-slate-100 text-slate-900 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Solo en cartera (
                      <span className="num">{snapshot.state.positions.length}</span>)
                    </button>
                  ) : (
                    <span />
                  )}

                  {hasFilters && (
                    <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      Limpiar filtros
                    </Button>
                  )}
                </div>
              )}
            </div>

            {filteredCatalog.length === 0 ? (
              <Card.Body className="py-10 text-center space-y-3">
                <p className="text-sm text-slate-600">
                  No hay instrumentos que coincidan con tu búsqueda.
                </p>
                <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                  Limpiar filtros
                </Button>
              </Card.Body>
            ) : (
              <div
                role="listbox"
                aria-label="Lista de ETFs disponibles en retos en vivo"
                className="max-h-[340px] lg:max-h-[480px] overflow-y-auto divide-y divide-slate-100"
              >
                {filteredCatalog.map((etf) => {
                  const isSelected = selectedEtf?.ticker === etf.ticker;
                  const held = positionByTicker.get(etf.ticker)?.shares ?? 0;
                  const cachedQuote = quotesByTicker[etf.ticker];

                  return (
                    <button
                      key={etf.ticker}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={submittingOrder}
                      onClick={() => handleSelectEtf(etf.ticker)}
                      className={`w-full text-left px-4 py-3.5 sm:px-6 transition-colors cursor-pointer border-l-2 disabled:opacity-60 ${
                        isSelected
                          ? 'bg-slate-50 border-l-slate-900'
                          : 'bg-white border-l-transparent hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="num text-sm font-semibold text-slate-900">
                              {etf.ticker}
                            </span>
                            <Badge tone="slate">
                              {CAMPAIGN_ASSET_LABELS[etf.assetClass]}
                            </Badge>
                            <Badge tone="slate">
                              {DIVIDEND_POLICY_LABELS[etf.dividendPolicy]}
                            </Badge>
                            {held > 0 && (
                              <Badge tone="emerald">
                                <span className="num">{sharesCompactFmt.format(held)}</span> part.
                              </Badge>
                            )}
                          </div>

                          <p className="text-sm font-medium text-slate-900 leading-snug">
                            {etf.name}
                          </p>

                          <p className="text-xs text-slate-600 leading-relaxed">
                            {etf.issuer} · TER{' '}
                            <span className="num">{terFmt.format(etf.ter)} %</span> ·{' '}
                            <span className="num">{etf.isin}</span>
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          {cachedQuote ? (
                            <>
                              <span className="num block text-sm font-semibold text-slate-900">
                                {priceFmt.format(cachedQuote.price)} €
                              </span>
                              <span className="block text-xs text-slate-500">
                                {cachedQuote.isMarketOpen ? 'En vivo' : 'Último cierre'}
                              </span>
                            </>
                          ) : (
                            <span className="text-xs text-slate-500">Consultar</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card.Root>

          {/* Historial de movimientos del reto */}
          <Card.Root collapsible defaultExpanded={false}>
            <Card.Header>
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Movimientos registrados en el reto
                </h3>
                <p className="text-xs text-slate-600">
                  Libro inmutable de operaciones (<span className="num">{orderedOperations.length}</span>).
                </p>
              </div>
            </Card.Header>
            <Card.Body className="p-0">
              {orderedOperations.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-slate-600">
                  Todavía no hay operaciones registradas.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[280px] overflow-y-auto">
                  {orderedOperations.map((op) => {
                    const opFee = 'fee' in op ? op.fee : 0;
                    const opShares = 'shares' in op ? op.shares : null;
                    const opTicker = 'ticker' in op ? op.ticker : '—';
                    return (
                      <div
                        key={op.id}
                        className="px-4 py-3 sm:px-6 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="slate">{OPERATION_LABELS[op.type]}</Badge>
                            <span className="num font-semibold text-slate-900">{opTicker}</span>
                            <span className="num text-slate-500">
                              {formatDateTimeEs(op.executedAt)}
                            </span>
                          </div>
                          {opShares !== null && 'price' in op && (
                            <p className="num text-slate-600">
                              {shares4Fmt.format(opShares)} part. × {priceFmt.format(op.price)} €
                            </p>
                          )}
                        </div>

                        <div className="text-right shrink-0 space-y-0.5">
                          <div className="num font-semibold text-slate-900">
                            {formatEurExact(op.amount)}
                          </div>
                          <div
                            className={`num ${opFee > 0 ? 'text-slate-600' : 'text-slate-500'}`}
                          >
                            Comisión: {formatEurExact(opFee)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card.Body>
          </Card.Root>
        </div>

        {/* Columna derecha: Ticket compartido de orden */}
        <div className="lg:col-span-5 min-w-0 lg:sticky lg:top-4">
          <SandboxOrderTicket
            instrument={ticketInstrument}
            side={side}
            onSideChange={handleSideChange}
            mode={mode}
            onModeChange={handleModeChange}
            rawAmount={rawAmount}
            onRawAmountChange={handleRawAmountChange}
            sellAll={sellAll}
            onSellAll={handleSellAll}
            cashAvailable={snapshot.state.cash}
            heldShares={heldShares}
            price={selectedQuote?.price ?? null}
            priceLabel="Precio de mercado (EUR)"
            priceAsOf={selectedQuote?.priceAsOf ?? null}
            isMarketOpen={selectedQuote?.isMarketOpen ?? null}
            quoteLoading={selectedEtf !== null && quoteLoadingTicker === selectedEtf.ticker}
            quoteError={selectedEtf ? (quoteErrors[selectedEtf.ticker] ?? null) : null}
            onRefreshQuote={
              selectedEtf ? () => void fetchQuoteForTicker(selectedEtf.ticker) : undefined
            }
            brokerName={brokerName}
            preview={preview}
            submitting={submittingOrder}
            errorMessage={orderError}
            successMessage={orderSuccess}
            onConfirm={() => void handleConfirmOrder()}
            budgetPresets={BUDGET_PRESETS}
            onSelectBudgetPreset={handleSelectBudgetPreset}
            feeHelp={CAMPANA_HELP.orderFee}
            fifoHelp={CAMPANA_HELP.fifoAndTaxes}
            disclaimer="Simulación con dinero ficticio, sin ejecución de órdenes reales en mercado. Precio de fuente pública no oficial (Yahoo Finance), con posible retraso o último cierre."
          />
        </div>
      </div>

      {/* Nota fiscal educativa */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600"
      >
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
        <p className="leading-relaxed">{snapshot.taxNote}</p>
      </div>

      {/* Modal de confirmación para abandonar/archivar el reto */}
      <Modal.Root
        isOpen={abandonModalOpen}
        onClose={() => {
          if (!abandoning) setAbandonModalOpen(false);
        }}
        maxWidthClass="max-w-md"
      >
        <Modal.Title>Abandonar reto en vivo</Modal.Title>
        <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
          <p>
            Si abandonas{' '}
            <strong className="font-semibold text-slate-900">
              {snapshot.challenge.publicTitle}
            </strong>
            , el intento actual se archivará y no recibirá estrellas, pero podrás iniciar una nueva edición de este mismo reto inmediatamente.
          </p>
          {abandonError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{abandonError}</span>
            </div>
          )}
        </div>
        <Modal.Actions>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={abandoning}
            onClick={() => setAbandonModalOpen(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={abandoning}
            onClick={() => void handleConfirmAbandon()}
          >
            {abandoning && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            {abandoning ? 'Archivando…' : 'Confirmar abandono'}
          </Button>
        </Modal.Actions>
      </Modal.Root>
    </div>
  );
}

// ─── Subvista 3: Resultado congelado al cierre (`status === 'finished'`) ───────

interface LiveChallengeResultViewProps {
  snapshot: LiveChallengeStateSnapshot;
  justFinished: boolean;
  selectedBrokerId: string;
  onSelectBrokerId: (brokerId: string) => void;
  restarting: boolean;
  actionError: string | null;
  onBackToList: () => void;
  onStartAgain: (challengeId: CampaignLiveChallengeId) => void;
}

function LiveChallengeResultView({
  snapshot,
  justFinished,
  selectedBrokerId,
  onSelectBrokerId,
  restarting,
  actionError,
  onBackToList,
  onStartAgain,
}: LiveChallengeResultViewProps) {
  const result = snapshot.result;
  if (!result) return null;

  const challengeId = snapshot.challenge.id as CampaignLiveChallengeId;
  const brokerName = getBrokerName(snapshot.portfolio.brokerId);

  const userFinal = result.userMetrics.finalValue;
  const benchmarkFinal = result.benchmarkMetrics.finalValue;
  const diffEur = result.score.excessValue;
  const diffPct = benchmarkFinal > 0 ? (diffEur / benchmarkFinal) * 100 : 0;
  const grossGain = roundEur(userFinal - CAMPAIGN_INITIAL_CAPITAL);
  const totalUserCosts = roundEur(
    result.userMetrics.fees + result.userMetrics.custody + result.userMetrics.estimatedTaxes,
  );
  const drawdownMarginPts = Math.abs(result.score.drawdownMargin) * 100;
  const { criteria, diversification } = result.score;

  const yAxisConfig = computeYAxisScale(result.comparisonSeries);
  const isSinglePoint = result.comparisonSeries.length <= 1;

  const buyCount = snapshot.operations.filter((op) => op.type === 'buy').length;
  const sellCount = snapshot.operations.filter((op) => op.type === 'sell').length;

  return (
    <div id="campana-live-result" className="space-y-4">
      {/* 1. Cabecera objetiva del cierre */}
      <ViewTemplate.Section id="campana-live-result-header" variant="card">
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={result.score.stars >= 1 ? 'emerald' : 'slate'}>
                  Reto finalizado
                </Badge>
                <Badge tone="slate">{snapshot.challenge.publicTitle}</Badge>
                <Badge tone="slate">{brokerName}</Badge>
              </div>
              <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
                Resultado del reto en vivo ({snapshot.challenge.durationDays ?? 0} días)
              </h3>
              <p className="text-xs text-slate-600">
                Periodo evaluado: <span className="num">{formatDateTimeEs(snapshot.startedAt)}</span> –{' '}
                <span className="num">{formatDateTimeEs(result.finishedAt)}</span> · Valoración congelada con cierres diarios en EUR hasta la fecha límite.
              </p>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onBackToList}
              disabled={restarting}
              className="w-full sm:w-auto shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Volver a retos en vivo
            </Button>
          </div>

          {justFinished && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700"
            >
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-slate-600" aria-hidden="true" />
              <p className="leading-relaxed">
                El plazo del reto ha alcanzado su fecha de cierre. La puntuación y la comparativa frente al plan automático en VWCE han quedado congeladas con los cierres hasta el límite temporal.
              </p>
            </div>
          )}
        </div>
      </ViewTemplate.Section>

      {/* 2. Única tarjeta negra: valor final, estrellas y desglose objetivo */}
      <section
        aria-labelledby="campana-live-result-value-label"
        className="overflow-hidden rounded-lg bg-[#0a0a0a] text-white"
      >
        <div className="px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <p id="campana-live-result-value-label" className="text-sm text-white/60">
                Valor final de tu cartera al cierre
              </p>
              <p
                id="campana-live-result-value"
                className="num text-[36px] sm:text-[44px] font-semibold leading-none tracking-[-0.03em]"
              >
                {formatCurrency(cleanZero(userFinal), 2)}
                <span className="ml-1 text-[0.55em] font-normal text-white/50">€</span>
              </p>
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-white/75">
                <span>Frente al plan automático (VWCE):</span>
                <span className={`num font-semibold ${resultToneOnDark(diffEur)}`}>
                  {formatSignedEur(diffEur)}
                </span>
                <span className={`num font-medium ${resultToneOnDark(diffEur)}`}>
                  ({formatSignedPercent(diffPct)})
                </span>
              </p>
            </div>

            <div className="flex sm:flex-col sm:items-end justify-between gap-2 shrink-0 rounded-md border border-[#262626] bg-white/[0.03] px-4 py-3">
              <StarRow earned={result.score.stars} size="lg" tone="dark" />
              <span className="num text-xs font-medium text-white/80">
                {result.score.stars} de 3 estrellas
              </span>
            </div>
          </div>
        </div>

        {/* Cifras clave */}
        <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#262626] border-t border-[#262626]">
          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Capital inicial fijo</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {formatCurrency(CAMPAIGN_INITIAL_CAPITAL, 2)}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/60">
              Resultado bruto:{' '}
              <span className={`num font-medium ${resultToneOnDark(grossGain)}`}>
                {formatSignedEur(grossGain)}
              </span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Plan automático (VWCE)</dt>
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

        {/* Desglose objetivo de condiciones */}
        <div
          className={`grid grid-cols-1 ${
            diversification ? 'md:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'
          } divide-y md:divide-y-0 md:divide-x divide-[#262626] border-t border-[#262626]`}
        >
          {diversification && (
            <div className="p-4 sm:px-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Diversificación al cierre</span>
                {diversification.met ? (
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
                Cerraste con{' '}
                <span className="num text-white/90">
                  {diversification.actualAssetClasses} de {diversification.requiredAssetClasses}
                </span>{' '}
                clases de activo exigidas
                {diversification.assetClasses.length > 0
                  ? ` (${diversification.assetClasses.map((c) => CAMPAIGN_ASSET_LABELS[c]).join(', ')})`
                  : ''}
                .
                {!diversification.met
                  ? ' Sin este mínimo la puntuación queda en 0 estrellas.'
                  : ''}
              </p>
            </div>
          )}

          <div className="p-4 sm:px-6 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">1.ª estrella · Plazo</span>
              {criteria.completed && (!diversification || diversification.met) ? (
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
              Completados los{' '}
              <span className="num text-white/90">{snapshot.challenge.durationDays ?? 0}</span> días naturales hasta el cierre (
              <span className="num">{formatDateShortEs(result.finishedAt)}</span>).
            </p>
          </div>

          <div className="p-4 sm:px-6 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <span>2.ª estrella · Caída máx.</span>
                <HelpTooltip {...CAMPANA_HELP.maxDrawdown} tone="dark" />
              </span>
              {criteria.withinDrawdownLimit && (!diversification || diversification.met) ? (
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
              Caída máxima (TWR) de{' '}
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
                <span>3.ª estrella · VWCE</span>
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
              <span className="num text-white/90">{formatEurExact(benchmarkFinal)}</span> del plan automático en VWCE (
              <span className="num text-white/90">{formatSignedEur(diffEur)}</span>).
              {criteria.beatBenchmark && (!criteria.withinDrawdownLimit || (diversification && !diversification.met))
                ? ' La 3.ª estrella exige cumplir todas las condiciones previas.'
                : ''}
            </p>
          </div>
        </div>
      </section>

      {/* 3. Gráfica diaria frente al plan automático en VWCE */}
      <ViewTemplate.Section id="campana-live-result-chart" variant="card">
        <Card.Header>
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-base font-semibold text-slate-900">
              Evolución diaria frente al plan automático en VWCE
            </h3>
            <p className="text-xs text-slate-600">
              Comparativa en euros sobre cierres diarios entre{' '}
              <span className="num">{formatDateShortEs(snapshot.startedAt)}</span> y{' '}
              <span className="num">{formatDateShortEs(result.finishedAt)}</span> aplicando las comisiones de {brokerName}.
            </p>
          </div>
          <span className="num text-xs text-slate-500 shrink-0">
            {result.comparisonSeries.length} días
          </span>
        </Card.Header>

        <Card.Body className="space-y-4">
          {result.hasMissingPrices && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              <AlertTriangle
                className="w-4 h-4 mt-0.5 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <p className="leading-relaxed">
                En alguno de los días del periodo faltó el cierre diario de mercado de algún instrumento; en esas fechas se utilizó el último precio disponible o el coste.
              </p>
            </div>
          )}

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
              <span>Plan automático (VWCE)</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span
                className="inline-block w-4 border-t-2 border-dashed border-[#141414]"
                aria-hidden="true"
              />
              <span>Capital inicial (10.000 €)</span>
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
                  dataKey="date"
                  tickFormatter={formatShortDayTick}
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
                <Tooltip content={<LiveComparisonTooltip />} />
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
                  name="Capital inicial"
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

      {/* 4. Resumen fáctico del cierre y acciones */}
      <Card.Root>
        <Card.Body className="p-5 sm:p-6 space-y-4">
          <div className="space-y-1.5">
            <h3 className="text-base font-semibold text-slate-900">
              Resumen de actividad y nota fiscal
            </h3>
            <p className="text-sm text-slate-700 leading-relaxed">
              Durante el reto ejecutaste{' '}
              <span className="num font-medium text-slate-900">{buyCount}</span>{' '}
              {buyCount === 1 ? 'compra' : 'compras'} y{' '}
              <span className="num font-medium text-slate-900">{sellCount}</span>{' '}
              {sellCount === 1 ? 'venta' : 'ventas'}. Efectivo restante al cierre:{' '}
              <span className="num font-medium text-slate-900">
                {formatEurExact(snapshot.state.cash)}
              </span>
              .
            </p>
            <p className="text-xs text-slate-500 leading-relaxed">{snapshot.taxNote}</p>
          </div>

          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <p>{actionError}</p>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
              <label htmlFor="live-replay-broker" className="text-xs font-medium text-slate-700 shrink-0">
                Bróker para nueva edición:
              </label>
              <select
                id="live-replay-broker"
                value={selectedBrokerId}
                onChange={(e) => onSelectBrokerId(e.target.value)}
                disabled={restarting}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-base sm:text-sm text-slate-900 outline-none focus:border-slate-900"
              >
                {BROKER_CONFIGS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={restarting}
                onClick={onBackToList}
                className="flex-1 sm:flex-none"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Volver a retos en vivo
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={restarting}
                onClick={() => onStartAgain(challengeId)}
                className="flex-1 sm:flex-none"
              >
                {restarting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {restarting ? 'Iniciando…' : 'Volver a apuntarse a este reto'}
              </Button>
            </div>
          </div>
        </Card.Body>
      </Card.Root>
    </div>
  );
}

// ─── Componente principal: CampanaLivePanel ──────────────────────────────────

export function CampanaLivePanel({ onBackToHistory }: CampanaLivePanelProps) {
  const [screen, setScreen] = useState<LiveChallengeViewScreen>('list');
  useCampanaScreen(screen);
  const [challengesData, setChallengesData] = useState<LiveChallengesResponseBody | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedBrokerId, setSelectedBrokerId] = useState<string>(DEFAULT_BROKER_ID);
  const [activeSnapshot, setActiveSnapshot] = useState<LiveChallengeStateSnapshot | null>(null);
  const [justFinishedNotice, setJustFinishedNotice] = useState(false);

  const [startingChallengeId, setStartingChallengeId] =
    useState<CampaignLiveChallengeId | null>(null);
  const [openingPortfolioId, setOpeningPortfolioId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const pendingCreationKeyRef = useRef<{
    key: string;
    challengeId: CampaignLiveChallengeId;
    brokerId: string;
  } | null>(null);
  const busyActionRef = useRef(false);

  const loadChallenges = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    try {
      const data = await campanaService.getLiveChallenges();
      setChallengesData(data);
    } catch (err: unknown) {
      setLoadError(
        getErrorMessage(err, 'No se pudo cargar el catálogo de retos en vivo.'),
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadChallenges();
  }, [loadChallenges]);

  const handleStartChallenge = async (challengeId: CampaignLiveChallengeId) => {
    if (busyActionRef.current) return;

    if (
      !pendingCreationKeyRef.current ||
      pendingCreationKeyRef.current.challengeId !== challengeId ||
      pendingCreationKeyRef.current.brokerId !== selectedBrokerId
    ) {
      pendingCreationKeyRef.current = {
        key: generateCreationKey(challengeId),
        challengeId,
        brokerId: selectedBrokerId,
      };
    }

    busyActionRef.current = true;
    setStartingChallengeId(challengeId);
    setActionError(null);
    setJustFinishedNotice(false);

    try {
      const snap = await campanaService.startLiveChallenge({
        challengeId,
        brokerId: selectedBrokerId,
        creationKey: pendingCreationKeyRef.current.key,
      });
      pendingCreationKeyRef.current = null;
      setActiveSnapshot(snap);
      setScreen(snap.portfolio.status === 'finished' && snap.result ? 'finished' : 'active');
      void loadChallenges();
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'No se pudo iniciar el reto en vivo.'));
    } finally {
      busyActionRef.current = false;
      setStartingChallengeId(null);
    }
  };

  const handleOpenChallenge = async (portfolioId: string) => {
    if (busyActionRef.current) return;

    busyActionRef.current = true;
    setOpeningPortfolioId(portfolioId);
    setActionError(null);
    setJustFinishedNotice(false);

    try {
      const snap = await campanaService.getLiveChallengeState(portfolioId);
      setActiveSnapshot(snap);
      setSelectedBrokerId(snap.portfolio.brokerId);
      const finished = snap.portfolio.status === 'finished' && snap.result !== null;
      setJustFinishedNotice(Boolean(snap.justFinished));
      setScreen(finished ? 'finished' : 'active');
      if (snap.justFinished) {
        void loadChallenges();
      }
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'No se pudo abrir el reto en vivo seleccionado.'));
    } finally {
      busyActionRef.current = false;
      setOpeningPortfolioId(null);
    }
  };

  const handleReloadActiveState = async () => {
    if (!activeSnapshot) {
      await loadChallenges();
      return;
    }
    const snap = await campanaService.getLiveChallengeState(activeSnapshot.portfolio.id);
    setActiveSnapshot(snap);
    const finished = snap.portfolio.status === 'finished' && snap.result !== null;
    if (snap.justFinished || finished) {
      setJustFinishedNotice(Boolean(snap.justFinished));
      setScreen('finished');
      void loadChallenges();
    }
  };

  const handleBackToList = () => {
    setActionError(null);
    setJustFinishedNotice(false);
    setScreen('list');
    void loadChallenges();
  };

  const handleAbandoned = () => {
    setActiveSnapshot(null);
    setActionError(null);
    setJustFinishedNotice(false);
    setScreen('list');
    void loadChallenges();
  };

  if (loadingList && !challengesData && !loadError && screen === 'list') {
    return (
      <ViewTemplate.Section id="campana-live-loading" variant="card">
        <div
          className="p-8 flex items-center justify-center gap-2.5 text-sm text-slate-600"
          role="status"
        >
          <Loader2 className="w-4 h-4 animate-spin text-slate-500" aria-hidden="true" />
          <span>Cargando retos en vivo…</span>
        </div>
      </ViewTemplate.Section>
    );
  }

  if (loadError && !challengesData && screen === 'list') {
    return (
      <ViewTemplate.Section id="campana-live-error" variant="card">
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-2.5 text-sm text-rose-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
            <p>{loadError}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onBackToHistory}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Máquina del tiempo
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadChallenges()}
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reintentar
            </Button>
          </div>
        </div>
      </ViewTemplate.Section>
    );
  }

  if (screen === 'active' && activeSnapshot && activeSnapshot.portfolio.status === 'active') {
    return (
      <LiveChallengeActiveView
        snapshot={activeSnapshot}
        onSnapshotChange={(next, finishedNow) => {
          setActiveSnapshot(next);
          if (next.portfolio.status === 'finished' && next.result) {
            setJustFinishedNotice(Boolean(finishedNow));
            setScreen('finished');
            void loadChallenges();
          }
        }}
        onBackToList={handleBackToList}
        onReloadState={handleReloadActiveState}
        onAbandoned={handleAbandoned}
      />
    );
  }

  if (screen === 'finished' && activeSnapshot && activeSnapshot.result) {
    return (
      <LiveChallengeResultView
        snapshot={activeSnapshot}
        justFinished={justFinishedNotice}
        selectedBrokerId={selectedBrokerId}
        onSelectBrokerId={(brokerId) => {
          setSelectedBrokerId(brokerId);
          setActionError(null);
        }}
        restarting={startingChallengeId === activeSnapshot.challenge.id}
        actionError={actionError}
        onBackToList={handleBackToList}
        onStartAgain={(challengeId) => void handleStartChallenge(challengeId)}
      />
    );
  }

  if (!challengesData) return null;

  return (
    <LiveChallengesListView
      data={challengesData}
      selectedBrokerId={selectedBrokerId}
      onSelectBrokerId={(brokerId) => {
        setSelectedBrokerId(brokerId);
        setActionError(null);
      }}
      startingChallengeId={startingChallengeId}
      openingPortfolioId={openingPortfolioId}
      actionError={actionError}
      reloading={loadingList}
      onReload={() => void loadChallenges()}
      onStartChallenge={(challengeId) => void handleStartChallenge(challengeId)}
      onOpenChallenge={(portfolioId) => void handleOpenChallenge(portfolioId)}
      onBackToHistory={onBackToHistory}
    />
  );
}
