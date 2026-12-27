import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FastForward,
  Flag,
  Info,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { roundEur } from '../../../engine/sandbox/ledger';
import { quoteBrokerBuy, quoteBrokerSell } from '../../../engine/sandbox/orders';
import { getCampaignTickerLabel } from '../../../engine/sandbox/scoring';
import {
  Badge,
  Button,
  Card,
  GlossaryPanel,
  HelpTooltip,
  SandboxOrderTicket,
  ViewTemplate,
  type SandboxOrderMode,
  type SandboxOrderPreview,
  type SandboxOrderSide,
} from '../../../shared/ui';
import { NUMBER_LOCALE, formatCurrency, formatPercent } from '../../../shared/utils';
import { SHARES_DECIMALS } from '../../../types';
import type { CampaignAssetSnapshot, LedgerOperation } from '../../../types';
import { CAMPANA_GLOSSARY_ITEMS, CAMPANA_HELP } from '../constants/helpTexts';
import { CampanaServiceError, campanaService } from '../services/campanaService';
import type { CampanaPlayProps } from '../types';

/** Rampa de colores oficial de AGENTS.md para múltiples series en gráficas. */
const CAMPAIGN_SERIES_COLORS = [
  '#1d5fbf',
  '#141414',
  '#8a8a8a',
  '#5b8bd6',
  '#c4c4c4',
  '#5c5c5c',
  '#a3bde6',
] as const;

const BUDGET_PRESETS = [300, 1_000, 2_500, 5_000] as const;

const eurExactFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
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

function cleanZero(value: number, epsilon = 0.005): number {
  return Math.abs(value) < epsilon ? 0 : value;
}

function formatEurExact(value: number): string {
  return `${eurExactFmt.format(cleanZero(value))} €`;
}

function formatSignedEur(value: number): string {
  const clean = cleanZero(value);
  if (clean === 0) return `${eurExactFmt.format(0)} €`;
  const sign = clean > 0 ? '+' : '−';
  return `${sign}${eurExactFmt.format(Math.abs(clean))} €`;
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

function parseDecimalInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function generateOrderIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cmp-order-${crypto.randomUUID()}`;
  }
  return `cmp-order-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof CampanaServiceError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

function monthNumberFromSyntheticIso(iso: string): number {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 1;
  return Math.max(1, (parsed.getUTCFullYear() - 2000) * 12 + parsed.getUTCMonth() + 1);
}

function computeNiceYAxis(values: number[]): { domain: [number, number]; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v));
  const rawMin = finite.length > 0 ? Math.min(...finite, 100) : 90;
  const rawMax = finite.length > 0 ? Math.max(...finite, 100) : 110;
  const span = Math.max(8, rawMax - rawMin);

  const candidates = [5, 10, 20, 25, 50, 100, 200, 500];
  let step = candidates.find((c) => span / c <= 4.5) ?? Math.ceil(span / 4 / 100) * 100;
  if (step < 5) step = 5;

  let minTick = Math.floor(rawMin / step) * step;
  let maxTick = Math.ceil(rawMax / step) * step;

  if (minTick === maxTick) {
    minTick -= step;
    maxTick += step;
  }
  if (rawMin - minTick < step * 0.15) {
    minTick = Math.max(0, minTick - step);
  }
  if (maxTick - rawMax < step * 0.15) {
    maxTick += step;
  }

  const ticks: number[] = [];
  for (let v = minTick; v <= maxTick + 0.001; v += step) {
    ticks.push(Math.round(v));
  }
  return { domain: [minTick, maxTick], ticks };
}

interface ChartTooltipPayloadItem {
  dataKey?: string | number;
  name?: string;
  value?: number;
  color?: string;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: readonly ChartTooltipPayloadItem[];
  label?: string;
}

function CampaignPriceTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  const sorted = [...payload].sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));

  return (
    <div className="bg-white border border-slate-200 rounded-md p-3 shadow-lg max-w-xs text-xs space-y-1.5">
      <p className="num font-semibold text-slate-900 border-b border-slate-100 pb-1">
        {label} (base 100)
      </p>
      <div className="space-y-1">
        {sorted.map((entry) => {
          const val = Number(entry.value ?? 0);
          const pctFromStart = val - 100;
          return (
            <div key={String(entry.dataKey)} className="flex flex-wrap items-center justify-between gap-x-3">
              <span className="flex items-center gap-1.5 min-w-0 text-slate-700">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color ?? '#141414' }}
                  aria-hidden="true"
                />
                <span>{entry.name}</span>
              </span>
              <span className="num ml-auto font-semibold text-slate-900">
                {priceFmt.format(val)} €{' '}
                {/* En móvil no cabe junto al nombre y, con base 100, repite el precio */}
                <span className={`hidden font-normal sm:inline ${resultToneOnLight(pctFromStart)}`}>
                  ({formatSignedPercent(pctFromStart)})
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const OPERATION_LABELS: Record<LedgerOperation['type'], string> = {
  deposit: 'Aportación',
  buy: 'Compra',
  sell: 'Venta',
  fee: 'Comisión',
  custody: 'Custodia',
  dividend: 'Dividendo',
};

export function CampanaPlayPanel({
  snapshot,
  onSnapshotChange,
  onReload,
  onBackToMap,
  onFinished,
}: CampanaPlayProps) {
  const [selectedTicker, setSelectedTicker] = useState<string>(
    () => snapshot.assets[0]?.ticker ?? '',
  );
  const [hiddenTickers, setHiddenTickers] = useState<Record<string, boolean>>({});

  const [side, setSide] = useState<SandboxOrderSide>('buy');
  const [mode, setMode] = useState<SandboxOrderMode>('budget');
  const [rawAmount, setRawAmount] = useState('');
  const [sellAll, setSellAll] = useState(false);

  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderSuccess, setOrderSuccess] = useState<string | null>(null);

  const [advancingMode, setAdvancingMode] = useState<'1m' | '3m' | 'finish' | null>(null);
  const [advanceError, setAdvanceError] = useState<string | null>(null);
  const [advanceNotice, setAdvanceNotice] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);

  const submittingOrderRef = useRef(false);
  const advancingRef = useRef(false);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const isBusy = submittingOrder || advancingMode !== null;

  const brokerName = useMemo(
    () =>
      BROKER_CONFIGS.find((b) => b.id === snapshot.portfolio.brokerId)?.name ??
      snapshot.portfolio.brokerId,
    [snapshot.portfolio.brokerId],
  );

  const assetByTicker = useMemo(() => {
    const map = new Map<string, CampaignAssetSnapshot>();
    snapshot.assets.forEach((asset) => {
      map.set(asset.ticker, asset);
    });
    return map;
  }, [snapshot.assets]);

  const assetColorByTicker = useMemo(() => {
    const map = new Map<string, string>();
    snapshot.assets.forEach((asset, idx) => {
      map.set(asset.ticker, CAMPAIGN_SERIES_COLORS[idx % CAMPAIGN_SERIES_COLORS.length]);
    });
    return map;
  }, [snapshot.assets]);

  const positionByTicker = useMemo(
    () => new Map(snapshot.state.positions.map((p) => [p.ticker, p])),
    [snapshot.state.positions],
  );

  const selectedAsset =
    assetByTicker.get(selectedTicker) ?? snapshot.assets[0] ?? null;

  const heldShares = selectedAsset
    ? (positionByTicker.get(selectedAsset.ticker)?.shares ?? 0)
    : 0;

  const allowedTickerSet = useMemo(
    () => new Set(snapshot.assets.map((a) => a.ticker)),
    [snapshot.assets],
  );

  // Previsualización pura de comisiones y participaciones usando `quoteBrokerBuy`/`quoteBrokerSell`.
  const preview: SandboxOrderPreview | null = useMemo(() => {
    if (!selectedAsset) return null;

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
          ticker: selectedAsset.ticker,
          price: selectedAsset.currentPrice,
          ...(mode === 'budget' ? { budget: parsed } : { shares: parsed }),
        },
        { isKnownTicker: (t) => allowedTickerSet.has(t), tickerLabel: getCampaignTickerLabel },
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
        reason: `No tienes participaciones en "${selectedAsset.label}" para vender.`,
      };
    }

    if (sellAll) {
      const quoteRes = quoteBrokerSell(
        snapshot.state,
        {
          brokerId: snapshot.portfolio.brokerId,
          ticker: selectedAsset.ticker,
          price: selectedAsset.currentPrice,
        },
        { tickerLabel: getCampaignTickerLabel },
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

    const trimmed = rawAmount.trim();
    if (!trimmed) return null;
    const parsed = parseDecimalInput(trimmed);
    if (parsed === null || parsed <= 0) {
      return {
        ok: false,
        reason: 'Introduce un número válido de participaciones mayor que 0.',
      };
    }

    const quoteRes = quoteBrokerSell(
      snapshot.state,
      {
        brokerId: snapshot.portfolio.brokerId,
        ticker: selectedAsset.ticker,
        price: selectedAsset.currentPrice,
        shares: parsed,
      },
      { tickerLabel: getCampaignTickerLabel },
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
  }, [
    selectedAsset,
    side,
    mode,
    rawAmount,
    sellAll,
    heldShares,
    snapshot.state,
    snapshot.portfolio.brokerId,
    allowedTickerSet,
  ]);

  const draftSignature = `${snapshot.portfolio.id}|${snapshot.simulatedMonth}|${selectedAsset?.ticker ?? ''}|${side}|${mode}|${sellAll ? 'all' : 'exact'}|${rawAmount.trim()}`;

  // Datos de la gráfica estrictamente hasta `simulatedMonth`, sin fechas reales ni futuros.
  const chartData = useMemo(() => {
    return snapshot.priceHistory.map((point) => {
      const row: Record<string, string | number> = {
        month: point.month,
        monthLabel: point.monthLabel,
      };
      snapshot.assets.forEach((asset) => {
        const val = point.prices[asset.ticker];
        if (typeof val === 'number' && Number.isFinite(val)) {
          row[asset.ticker] = val;
        }
      });
      return row;
    });
  }, [snapshot.priceHistory, snapshot.assets]);

  const visibleAssets = useMemo(
    () => snapshot.assets.filter((asset) => !hiddenTickers[asset.ticker]),
    [snapshot.assets, hiddenTickers],
  );

  const yAxisScale = useMemo(() => {
    const values: number[] = [];
    snapshot.priceHistory.forEach((point) => {
      visibleAssets.forEach((asset) => {
        const v = point.prices[asset.ticker];
        if (typeof v === 'number' && Number.isFinite(v)) {
          values.push(v);
        }
      });
    });
    return computeNiceYAxis(values);
  }, [snapshot.priceHistory, visibleAssets]);

  const remainingMonths = Math.max(0, snapshot.totalMonths - snapshot.simulatedMonth);
  const isLastMonth =
    snapshot.simulatedMonth >= snapshot.totalMonths || snapshot.canFinish;
  const progressPct =
    snapshot.totalMonths > 0
      ? Math.min(100, Math.max(0, (snapshot.simulatedMonth / snapshot.totalMonths) * 100))
      : 0;

  const globalResult = roundEur(snapshot.valuation.totalValue - snapshot.state.totalDeposited);
  const globalResultPct =
    snapshot.state.totalDeposited > 0
      ? (globalResult / snapshot.state.totalDeposited) * 100
      : 0;
  const totalCosts = roundEur(snapshot.state.totalFees + snapshot.state.totalCustody);

  const orderedOperations = useMemo(() => {
    return [...snapshot.operations].reverse();
  }, [snapshot.operations]);

  const handleSelectAsset = (ticker: string) => {
    if (isBusy) return;
    if (ticker !== selectedAsset?.ticker) {
      setRawAmount('');
    }
    setSelectedTicker(ticker);
    setSellAll(false);
    setOrderError(null);
    setOrderSuccess(null);
    idempotencyRef.current = null;
  };

  const handleToggleSeries = (ticker: string) => {
    setHiddenTickers((prev) => ({
      ...prev,
      [ticker]: !prev[ticker],
    }));
  };

  const handleShowAllSeries = () => {
    setHiddenTickers({});
  };

  const handleSideChange = (nextSide: SandboxOrderSide) => {
    if (isBusy) return;
    setSide(nextSide);
    setRawAmount('');
    setSellAll(false);
    setOrderError(null);
    setOrderSuccess(null);
    idempotencyRef.current = null;
  };

  const handleModeChange = (nextMode: SandboxOrderMode) => {
    if (isBusy) return;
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
    if (isBusy || heldShares <= 0) return;
    setSellAll(true);
    setRawAmount(String(heldShares).replace('.', ','));
    setOrderError(null);
    setOrderSuccess(null);
  };

  const handleSelectBudgetPreset = (amount: number) => {
    if (isBusy) return;
    setRawAmount(String(amount));
    setOrderError(null);
    setOrderSuccess(null);
  };

  const handleConfirmOrder = async () => {
    if (submittingOrderRef.current || advancingRef.current || !selectedAsset || !preview?.ok) {
      return;
    }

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
    submittingOrderRef.current = true;
    setSubmittingOrder(true);
    setOrderError(null);
    setOrderSuccess(null);
    setAdvanceError(null);

    try {
      const res =
        side === 'buy'
          ? await campanaService.buyCampaignAsset({
              portfolioId: snapshot.portfolio.id,
              ticker: selectedAsset.ticker,
              assetClass: selectedAsset.assetClass,
              ...(mode === 'budget' ? { budget: parsed ?? 0 } : { shares: parsed ?? 0 }),
              idempotencyKey,
            })
          : await campanaService.sellCampaignAsset({
              portfolioId: snapshot.portfolio.id,
              ticker: selectedAsset.ticker,
              assetClass: selectedAsset.assetClass,
              ...(isSellAllOrder ? { sellAll: true } : { shares: parsed ?? 0 }),
              idempotencyKey,
            });

      idempotencyRef.current = null;
      onSnapshotChange(res);
      setRawAmount('');
      setSellAll(false);
      setOrderSuccess(
        `${side === 'buy' ? 'Compra' : 'Venta'} ejecutada en ${res.priceInfo.monthLabel}: ${shares4Fmt.format(res.operation.shares)} part. de ${selectedAsset.label} a ${priceFmt.format(res.operation.price)} €.`,
      );
    } catch (err: unknown) {
      setOrderError(getErrorMessage(err, 'No se pudo ejecutar la orden en la partida.'));
    } finally {
      submittingOrderRef.current = false;
      setSubmittingOrder(false);
    }
  };

  const handleAdvance = async (stepMode: '1m' | '3m' | 'finish') => {
    if (advancingRef.current || submittingOrderRef.current) return;

    advancingRef.current = true;
    setAdvancingMode(stepMode);
    setAdvanceError(null);
    setAdvanceNotice(null);
    setOrderError(null);
    setOrderSuccess(null);

    try {
      const res = await campanaService.advanceCampaignMonth({
        portfolioId: snapshot.portfolio.id,
        ...(stepMode === '1m' ? { months: 1 } : {}),
        ...(stepMode === '3m' ? { months: 3 } : {}),
        ...(stepMode === 'finish' ? { finish: true } : {}),
      });

      idempotencyRef.current = null;
      setRawAmount('');
      setSellAll(false);

      if (res.finished || (res.portfolio.status === 'finished' && res.result !== null)) {
        onFinished(res);
        return;
      }

      onSnapshotChange(res);
      const monthsMoved = Math.max(0, res.simulatedMonth - snapshot.simulatedMonth);
      const addedContribution =
        monthsMoved > 0 && res.level.monthlyContribution > 0
          ? ` (+${formatCurrency(monthsMoved * res.level.monthlyContribution)} € de aportación ficticia)`
          : '';
      setAdvanceNotice(
        `Avance completado: estás en ${res.monthLabel} de ${res.totalMonths}${addedContribution}.`,
      );
    } catch (err: unknown) {
      setAdvanceError(getErrorMessage(err, 'No se pudo avanzar en la línea temporal del nivel.'));
      // El servidor pudo mover el mes antes de fallar: sin recargar, otro clic saltaría un mes a ciegas.
      await onReload();
    } finally {
      advancingRef.current = false;
      setAdvancingMode(null);
    }
  };

  const handleReload = async () => {
    if (reloading || isBusy) return;
    setReloading(true);
    setAdvanceError(null);
    try {
      await onReload();
    } finally {
      setReloading(false);
    }
  };

  const ticketInstrument = selectedAsset
    ? {
        label: selectedAsset.label,
        name: selectedAsset.description,
      }
    : null;

  const anySeriesHidden = snapshot.assets.some((asset) => hiddenTickers[asset.ticker]);

  return (
    <div id="campana-play-panel" className="space-y-4">
      {/* 1. Cabecera, progreso del nivel y controles de avance */}
      <ViewTemplate.Section id="campana-play-header" variant="card">
        <div className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-slate-900">
                  {snapshot.level.publicTitle}
                </h3>
                <Badge tone="slate">
                  <span className="num">
                    Mes {snapshot.simulatedMonth} de {snapshot.totalMonths}
                  </span>
                </Badge>
                <Badge tone="slate">{brokerName}</Badge>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {snapshot.level.publicDescription}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 pt-0.5">
                <span className="inline-flex items-center gap-1">
                  <span>Objetivo de caída máxima (2.ª estrella):</span>
                  <strong className="num font-semibold text-slate-900">
                    {formatPercent(snapshot.level.maxDrawdownLimit * 100, 0)} %
                  </strong>
                  <HelpTooltip {...CAMPANA_HELP.maxDrawdown} />
                </span>
                <span>
                  Aportación mensual:{' '}
                  <strong className="num font-semibold text-slate-900">
                    +{formatCurrency(snapshot.level.monthlyContribution)} €/mes
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleReload()}
                disabled={reloading || isBusy}
                aria-label="Actualizar estado de la partida"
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
                onClick={onBackToMap}
                disabled={isBusy}
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Volver al mapa de niveles
              </Button>
            </div>
          </div>

          {/* Barra de progreso mensual */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span>Progreso de la partida</span>
              <span className="num font-medium text-slate-900">
                {snapshot.monthLabel} de {snapshot.totalMonths} ({formatPercent(progressPct, 0)} %)
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Progreso mensual del nivel"
              aria-valuemin={1}
              aria-valuemax={snapshot.totalMonths}
              aria-valuenow={snapshot.simulatedMonth}
              className="h-2 w-full overflow-hidden rounded-full border border-slate-200 bg-slate-100"
            >
              <div
                className="h-full bg-slate-900 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Controles de avance del tiempo */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-600 leading-relaxed">
              {isLastMonth ? (
                <span>
                  Has alcanzado el último mes del nivel. Puedes realizar ajustes finales o cerrar la partida para evaluar tus estrellas.
                </span>
              ) : remainingMonths < 3 ? (
                <span>
                  Quedan <span className="num font-medium text-slate-900">{remainingMonths}</span>{' '}
                  {remainingMonths === 1 ? 'mes' : 'meses'} hasta el cierre del nivel; avanza de 1 en 1.
                </span>
              ) : (
                <span>
                  Opera al precio actual de <span className="num font-medium text-slate-900">{snapshot.monthLabel}</span> o avanza 1 o 3 meses hacia delante.
                </span>
              )}
            </p>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isLastMonth ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    disabled={isBusy}
                    onClick={() => void handleAdvance('1m')}
                    className="flex-1 sm:flex-none"
                  >
                    {advancingMode === '1m' ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="w-4 h-4" aria-hidden="true" />
                    )}
                    {advancingMode === '1m' ? 'Avanzando…' : 'Avanzar 1 mes'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    disabled={isBusy || remainingMonths < 3}
                    title={
                      remainingMonths < 3
                        ? `Solo quedan ${remainingMonths} ${remainingMonths === 1 ? 'mes' : 'meses'} hasta el cierre`
                        : undefined
                    }
                    onClick={() => void handleAdvance('3m')}
                    className="flex-1 sm:flex-none"
                  >
                    {advancingMode === '3m' ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <FastForward className="w-4 h-4" aria-hidden="true" />
                    )}
                    {advancingMode === '3m' ? 'Avanzando…' : 'Avanzar 3 meses'}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={isBusy}
                  onClick={() => void handleAdvance('finish')}
                  className="w-full sm:w-auto"
                >
                  {advancingMode === 'finish' ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Flag className="w-4 h-4" aria-hidden="true" />
                  )}
                  {advancingMode === 'finish' ? 'Evaluando nivel…' : 'Finalizar nivel'}
                </Button>
              )}
            </div>
          </div>

          {advanceError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{advanceError}</span>
            </div>
          )}

          {advanceNotice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-800"
            >
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{advanceNotice}</span>
            </div>
          )}
        </div>
      </ViewTemplate.Section>

      {/* 2. Única tarjeta negra de la pantalla: valoración actual y flujo acumulado */}
      <section
        aria-labelledby="campana-total-value-label"
        className="overflow-hidden rounded-lg bg-[#0a0a0a] text-white"
      >
        <div className="px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p id="campana-total-value-label" className="text-sm text-white/60">
                Valor total actual de la partida
              </p>
              <p
                id="campana-total-value"
                className="num mt-1 text-[36px] sm:text-[44px] font-semibold leading-none tracking-[-0.03em]"
              >
                {eurExactFmt.format(cleanZero(snapshot.valuation.totalValue))}
                <span className="ml-1 text-[0.55em] font-normal text-white/50">€</span>
              </p>
              <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-white/70">
                <span>Resultado acumulado:</span>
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
                {snapshot.level.publicTitle} ·{' '}
                <span className="num text-white/80">
                  {snapshot.monthLabel} de {snapshot.totalMonths}
                </span>
              </p>
              <p>
                {brokerName} · Caída máx.{' '}
                <span className="num text-white/80">
                  {formatPercent(snapshot.level.maxDrawdownLimit * 100, 0)} %
                </span>
              </p>
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#262626] border-t border-[#262626]">
          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Efectivo disponible</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {eurExactFmt.format(cleanZero(snapshot.state.cash))}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              En activos: <span className="num">{formatEurExact(snapshot.valuation.positionsValue)}</span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="text-xs text-white/60">Capital aportado acumulado</dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {eurExactFmt.format(cleanZero(snapshot.state.totalDeposited))}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              <span className="num">
                {formatCurrency(snapshot.level.initialCapital)} € +{' '}
                {formatCurrency(snapshot.level.monthlyContribution)} €/mes
              </span>
            </dd>
          </div>

          <div className="min-w-0 px-5 py-4 sm:px-6">
            <dt className="flex items-center gap-1.5 text-xs text-white/60">
              <span>Comisiones y custodia</span>
              <HelpTooltip {...CAMPANA_HELP.feesAndCustody} tone="dark" />
            </dt>
            <dd className="num mt-1 text-lg sm:text-xl font-semibold">
              {eurExactFmt.format(cleanZero(totalCosts))}{' '}
              <span className="text-xs font-normal text-white/50">€</span>
            </dd>
            <dd className="mt-0.5 text-xs text-white/50">
              Órdenes <span className="num">{formatEurExact(snapshot.state.totalFees)}</span> ·
              Custodia <span className="num">{formatEurExact(snapshot.state.totalCustody)}</span>
            </dd>
          </div>
        </dl>
      </section>

      {snapshot.deferredCustody > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="leading-relaxed">
            Quedan{' '}
            <strong className="num font-semibold">{formatEurExact(snapshot.deferredCustody)}</strong>{' '}
            de custodia trimestral aplazada por falta de efectivo disponible; se descontarán al recibir el siguiente ingreso o venta.
          </p>
        </div>
      )}

      {/* 3. Área principal: Gráfica + Posiciones anónimas (izquierda) y Ticket de orden (derecha) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 min-w-0 space-y-4">
          {/* Gráfica de evolución base 100 hasta el mes actual */}
          <Card.Root aria-label="Evolución base 100 de los activos disponibles">
            <Card.Header>
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-base font-semibold text-slate-900">
                    Evolución de precios (base 100 en Mes 1)
                  </h3>
                  <HelpTooltip {...CAMPANA_HELP.base100} />
                </div>
                <p className="text-xs text-slate-600">
                  Curvas normalizadas desde <span className="num">Mes 1</span> hasta{' '}
                  <span className="num">{snapshot.monthLabel}</span>. Haz clic en una etiqueta para mostrar u ocultar su serie.
                </p>
              </div>
              {anySeriesHidden && (
                <Button type="button" variant="ghost" size="sm" onClick={handleShowAllSeries}>
                  Mostrar todas
                </Button>
              )}
            </Card.Header>

            <Card.Body className="space-y-3">
              <div className="h-[250px] sm:h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 8, right: 10, left: 0, bottom: 2 }}>
                    <CartesianGrid stroke="#eeeeee" vertical={false} />
                    <XAxis
                      dataKey="monthLabel"
                      tick={{
                        fill: '#6b6b6b',
                        fontSize: 12,
                        fontFamily: 'var(--font-figures)',
                      }}
                      tickLine={false}
                      axisLine={{ stroke: '#e6e6e6' }}
                      minTickGap={16}
                    />
                    <YAxis
                      domain={yAxisScale.domain}
                      ticks={yAxisScale.ticks}
                      tickFormatter={(v: number) => `${v}`}
                      tick={{
                        fill: '#6b6b6b',
                        fontSize: 12,
                        fontFamily: 'var(--font-figures)',
                      }}
                      tickLine={false}
                      axisLine={false}
                      width={40}
                    />
                    <ReferenceLine y={100} stroke="#d4d4d4" strokeDasharray="4 3" />
                    <Tooltip content={<CampaignPriceTooltip />} />
                    {visibleAssets.map((asset) => {
                      const color = assetColorByTicker.get(asset.ticker) ?? '#141414';
                      const isSelected = selectedAsset?.ticker === asset.ticker;
                      return (
                        <Line
                          key={asset.ticker}
                          type="linear"
                          dataKey={asset.ticker}
                          name={asset.label}
                          stroke={color}
                          strokeWidth={isSelected ? 2.5 : 1.75}
                          dot={chartData.length <= 1 ? { r: 3, fill: color } : false}
                          activeDot={{ r: 4, fill: color }}
                          isAnimationActive={false}
                        />
                      );
                    })}
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Leyenda interactiva por clase anónima */}
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                {snapshot.assets.map((asset) => {
                  const color = assetColorByTicker.get(asset.ticker) ?? '#141414';
                  const isVisible = !hiddenTickers[asset.ticker];
                  return (
                    <button
                      key={asset.ticker}
                      type="button"
                      aria-pressed={isVisible}
                      onClick={() => handleToggleSeries(asset.ticker)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                        isVisible
                          ? 'border-slate-200 bg-white text-slate-900 font-medium hover:bg-slate-50'
                          : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: isVisible ? color : '#c4c4c4' }}
                        aria-hidden="true"
                      />
                      <span>{asset.label}</span>
                    </button>
                  );
                })}
              </div>

              {snapshot.simulatedMonth === 1 && (
                <p className="text-xs text-slate-600">
                  Todos los activos comienzan en <span className="num font-medium">100,00 €</span> en el{' '}
                  <span className="num font-medium">Mes 1</span>. Al avanzar meses aparecerá la trayectoria de cada clase.
                </p>
              )}
            </Card.Body>
          </Card.Root>

          {/* Posiciones abiertas e instrumentos anónimos del nivel */}
          <Card.Root>
            <Card.Header>
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Clases de activo y posiciones abiertas
                </h3>
                <p className="text-xs text-slate-600">
                  Selecciona una clase para consultar su precio actual en{' '}
                  <span className="num">{snapshot.monthLabel}</span> y operar en el ticket.
                </p>
              </div>
              <Badge tone="slate">
                <span className="num">{snapshot.state.positions.length}</span> en cartera
              </Badge>
            </Card.Header>

            <div
              role="listbox"
              aria-label="Clases de activo anónimas disponibles en el nivel"
              className="divide-y divide-slate-100"
            >
              {snapshot.assets.map((asset) => {
                const isSelected = selectedAsset?.ticker === asset.ticker;
                const color = assetColorByTicker.get(asset.ticker) ?? '#141414';
                const pos = positionByTicker.get(asset.ticker);
                const assetShares = pos?.shares ?? 0;
                const marketValue =
                  assetShares > 0 ? roundEur(assetShares * asset.currentPrice) : 0;

                return (
                  <button
                    key={asset.ticker}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={isBusy}
                    onClick={() => handleSelectAsset(asset.ticker)}
                    className={`w-full text-left px-4 py-3.5 sm:px-6 transition-colors cursor-pointer border-l-2 disabled:opacity-60 ${
                      isSelected
                        ? 'bg-slate-50 border-l-slate-900'
                        : 'bg-white border-l-transparent hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                            aria-hidden="true"
                          />
                          <span className="text-sm font-semibold text-slate-900">
                            {asset.label}
                          </span>
                          {assetShares > 0 && (
                            <Badge tone="emerald">
                              <span className="num">{sharesCompactFmt.format(assetShares)}</span> part.
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {asset.description}
                        </p>
                      </div>

                      <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-1 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                        <div className="flex items-baseline gap-2">
                          <span className="num text-sm font-semibold text-slate-900">
                            {priceFmt.format(asset.currentPrice)} €
                          </span>
                          <span
                            className={`num text-xs font-medium ${resultToneOnLight(asset.changeSinceStartPct)}`}
                          >
                            {formatSignedPercent(asset.changeSinceStartPct)}
                          </span>
                        </div>
                        <span className="text-xs text-slate-600">
                          {assetShares > 0 && 'Valor: '}
                          <span className="num">{assetShares > 0 ? formatEurExact(marketValue) : '0 part.'}</span>
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card.Root>

          {/* Movimientos registrados en la partida (sin revelar año sintético) */}
          <Card.Root collapsible defaultExpanded={false}>
            <Card.Header>
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Movimientos de la partida
                </h3>
                <p className="text-xs text-slate-600">
                  Registro cronológico por mes simulado (<span className="num">{orderedOperations.length}</span> operaciones).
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
                    const monthNum = monthNumberFromSyntheticIso(op.executedAt);
                    const assetLabel =
                      'ticker' in op
                        ? (assetByTicker.get(op.ticker)?.label ?? op.ticker)
                        : '—';
                    const opFee = 'fee' in op ? op.fee : 0;
                    const opShares = 'shares' in op ? op.shares : null;

                    return (
                      <div
                        key={op.id}
                        className="px-4 py-3 sm:px-6 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="slate">{OPERATION_LABELS[op.type]}</Badge>
                            <span className="num font-medium text-slate-900">
                              Mes {monthNum}
                            </span>
                            <span className="text-slate-700 font-medium truncate">
                              {assetLabel}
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

        {/* Columna derecha: ticket compartido de compra/venta */}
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
            price={selectedAsset?.currentPrice ?? null}
            priceLabel="Precio base 100 (EUR)"
            priceAsOfLabel={snapshot.monthLabel}
            priceDateLabel="Periodo"
            isMarketOpen={null}
            brokerName={brokerName}
            preview={preview}
            submitting={isBusy}
            errorMessage={orderError}
            successMessage={orderSuccess}
            onConfirm={() => {
              void handleConfirmOrder();
            }}
            budgetPresets={BUDGET_PRESETS}
            onSelectBudgetPreset={handleSelectBudgetPreset}
            feeHelp={CAMPANA_HELP.orderFee}
            fifoHelp={CAMPANA_HELP.fifoAndTaxes}
            disclaimer="Simulación educativa con dinero ficticio y precios históricos normalizados (base 100), sin ejecución de órdenes reales en mercado."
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

      {/* Guía conceptual desplegable (solo definiciones y reglas, sin contexto histórico) */}
      <GlossaryPanel
        id="campana-play-glossary"
        title="Conceptos clave y reglas de la partida"
        description="Ayuda conceptual sobre comisiones, custodia, dividendos, regla FIFO, caída máxima, plan automático y precios base 100."
        items={CAMPANA_GLOSSARY_ITEMS}
        defaultExpanded={false}
      />
    </div>
  );
}
