import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { SANDBOX_CATALOG, isSandboxTicker } from '../../../data/sandboxCatalog';
import { quoteBrokerBuy, quoteBrokerSell } from '../../../engine/sandbox/orders';
import {
  Badge,
  Button,
  Card,
  HelpTooltip,
  Input,
  SandboxOrderTicket,
  ViewTemplate,
  type SandboxOrderMode,
  type SandboxOrderPreview,
  type SandboxOrderSide,
} from '../../../shared/ui';
import { NUMBER_LOCALE } from '../../../shared/utils';
import type { AssetClass, DividendPolicy } from '../../../types';
import { SANDBOX_HELP } from '../constants/helpTexts';
import { SandboxServiceError, sandboxService } from '../services/sandboxService';
import type { SandboxMarketQuote, SandboxPanelProps } from '../types';

const ASSET_CLASS_OPTIONS: ReadonlyArray<{ value: 'all' | AssetClass; label: string }> = [
  { value: 'all', label: 'Todas las clases' },
  { value: 'global_equity', label: 'Bolsa mundial' },
  { value: 'sp500', label: 'S&P 500' },
  { value: 'tech', label: 'Tecnología' },
  { value: 'defensive_equity', label: 'Renta variable defensiva' },
  { value: 'bonds', label: 'Bonos' },
  { value: 'gold', label: 'Oro físico' },
  { value: 'cash', label: 'Monetario' },
];

const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  global_equity: 'Bolsa mundial',
  sp500: 'S&P 500',
  tech: 'Tecnología',
  defensive_equity: 'Renta variable defensiva',
  bonds: 'Bonos',
  gold: 'Oro físico',
  cash: 'Monetario',
};

const DIVIDEND_POLICY_LABELS: Record<DividendPolicy, string> = {
  acc: 'Acumulación',
  dist: 'Distribución',
};

const BUDGET_PRESETS = [500, 1_000, 2_500, 5_000] as const;

const terFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const priceFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const shares4Fmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

const sharesCompactFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 4,
});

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

function generateOrderIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sbx-order-${crypto.randomUUID()}`;
  }
  return `sbx-order-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function SandboxMarketPanel({ snapshot, onSnapshotChange }: SandboxPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [assetClassFilter, setAssetClassFilter] = useState<'all' | AssetClass>('all');
  const [policyFilter, setPolicyFilter] = useState<'all' | DividendPolicy>('all');
  const [onlyHeld, setOnlyHeld] = useState(false);

  const [selectedTicker, setSelectedTicker] = useState<string>(
    () => snapshot.state.positions[0]?.ticker ?? SANDBOX_CATALOG[0]?.ticker ?? 'VWCE',
  );

  const [quotesByTicker, setQuotesByTicker] = useState<Record<string, SandboxMarketQuote>>(
    () => ({ ...snapshot.valuation.quotes }),
  );
  const [quoteLoadingTicker, setQuoteLoadingTicker] = useState<string | null>(null);
  const [quoteErrors, setQuoteErrors] = useState<Record<string, string>>({});

  const [side, setSide] = useState<SandboxOrderSide>('buy');
  const [mode, setMode] = useState<SandboxOrderMode>('budget');
  const [rawAmount, setRawAmount] = useState('');
  const [sellAll, setSellAll] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const quoteSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  // Sincroniza cotizaciones recibidas en el snapshot de cartera sin borrar las ya consultadas en el mercado.
  useEffect(() => {
    if (!snapshot.valuation.quotes) return;
    setQuotesByTicker((prev) => ({
      ...prev,
      ...snapshot.valuation.quotes,
    }));
  }, [snapshot.valuation.quotes]);

  const positionByTicker = useMemo(
    () => new Map(snapshot.state.positions.map((p) => [p.ticker, p])),
    [snapshot.state.positions],
  );

  const brokerName = useMemo(
    () =>
      BROKER_CONFIGS.find((b) => b.id === snapshot.portfolio.brokerId)?.name ??
      snapshot.portfolio.brokerId,
    [snapshot.portfolio.brokerId],
  );

  const filteredCatalog = useMemo(() => {
    const query = normalizeSearchText(searchQuery);
    return SANDBOX_CATALOG.filter((etf) => {
      if (assetClassFilter !== 'all' && etf.assetClass !== assetClassFilter) return false;
      if (policyFilter !== 'all' && etf.dividendPolicy !== policyFilter) return false;
      if (onlyHeld && !positionByTicker.has(etf.ticker)) return false;

      if (!query) return true;
      const haystack = normalizeSearchText(
        `${etf.ticker} ${etf.name} ${etf.isin} ${etf.issuer} ${ASSET_CLASS_LABELS[etf.assetClass]}`,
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
      const res = await sandboxService.getSandboxQuotes([ticker]);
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
      const message =
        err instanceof SandboxServiceError || err instanceof Error
          ? err.message
          : `No se pudo obtener la cotización de ${ticker}.`;
      setQuoteErrors((prev) => ({ ...prev, [ticker]: message }));
    } finally {
      if (quoteSeqRef.current === seq) {
        setQuoteLoadingTicker(null);
      }
    }
  }, []);

  // Al seleccionar un ETF sin cotización en caché ni error previo, consulta su precio verificado en EUR.
  useEffect(() => {
    if (!selectedEtf) return;
    if (quotesByTicker[selectedEtf.ticker] || quoteErrors[selectedEtf.ticker]) return;
    void fetchQuoteForTicker(selectedEtf.ticker);
  }, [selectedEtf, quotesByTicker, quoteErrors, fetchQuoteForTicker]);

  const selectedQuote = selectedEtf ? quotesByTicker[selectedEtf.ticker] ?? null : null;
  const heldShares = selectedEtf ? (positionByTicker.get(selectedEtf.ticker)?.shares ?? 0) : 0;

  const preview: SandboxOrderPreview | null = useMemo(() => {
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
    snapshot.state,
    snapshot.portfolio.brokerId,
  ]);

  const draftSignature = `${selectedEtf?.ticker ?? ''}|${side}|${mode}|${sellAll ? 'all' : 'exact'}|${rawAmount.trim()}`;

  const handleSelectEtf = (ticker: string) => {
    if (submitting) return;
    if (ticker !== selectedTicker) {
      setRawAmount('');
    }
    setSelectedTicker(ticker);
    setSellAll(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    idempotencyRef.current = null;
  };

  const handleSideChange = (nextSide: SandboxOrderSide) => {
    if (submitting) return;
    setSide(nextSide);
    setRawAmount('');
    setSellAll(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    idempotencyRef.current = null;
  };

  const handleModeChange = (nextMode: SandboxOrderMode) => {
    if (submitting) return;
    setMode(nextMode);
    setRawAmount('');
    setErrorMessage(null);
    setSuccessMessage(null);
    idempotencyRef.current = null;
  };

  const handleRawAmountChange = (nextValue: string) => {
    setSellAll(false);
    setRawAmount(nextValue);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleSellAll = () => {
    if (submitting || heldShares <= 0) return;
    setSellAll(true);
    setRawAmount(String(heldShares).replace('.', ','));
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleSelectBudgetPreset = (amount: number) => {
    if (submitting) return;
    setRawAmount(String(amount));
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleConfirm = async () => {
    if (submittingRef.current || !selectedEtf || !preview?.ok) return;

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
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res =
        side === 'buy'
          ? await sandboxService.buySandboxEtf({
              ticker: selectedEtf.ticker,
              ...(mode === 'budget' ? { budget: parsed ?? 0 } : { shares: parsed ?? 0 }),
              idempotencyKey,
            })
          : await sandboxService.sellSandboxEtf({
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
      onSnapshotChange(res);
      setRawAmount('');
      setSellAll(false);
      setSuccessMessage(
        `Orden ejecutada: ${shares4Fmt.format(res.operation.shares)} participaciones de ${res.operation.ticker} a ${priceFmt.format(res.operation.price)} €.`,
      );
    } catch (err: unknown) {
      const message =
        err instanceof SandboxServiceError || err instanceof Error
          ? err.message
          : 'No se pudo ejecutar la orden. Inténtalo de nuevo.';
      setErrorMessage(message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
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

  const ticketInstrument = selectedEtf
    ? {
        label: selectedEtf.ticker,
        name: selectedEtf.name,
        subtitle: `${ASSET_CLASS_LABELS[selectedEtf.assetClass]} · ${DIVIDEND_POLICY_LABELS[selectedEtf.dividendPolicy]} · TER ${terFmt.format(selectedEtf.ter)} % · ${selectedEtf.isin}`,
      }
    : null;

  return (
    <ViewTemplate.Section id="sandbox-market-section" variant="plain">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Columna izquierda: buscador y catálogo cerrado de ETFs en EUR */}
        <div className="lg:col-span-7 min-w-0">
          <Card.Root>
            <Card.Header>
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Catálogo de ETFs en EUR
                </h3>
                <p className="text-xs text-slate-600">
                  Selecciona un instrumento para consultar su precio en euros (fuente pública no oficial Yahoo Finance) y lanzar una orden manual ficticia.
                </p>
              </div>
              <Badge tone="slate">
                <span className="num">{filteredCatalog.length}</span> de{' '}
                <span className="num">{SANDBOX_CATALOG.length}</span>
              </Badge>
            </Card.Header>

            <div className="p-4 sm:px-6 border-b border-slate-100 space-y-3">
              <div className="relative">
                <Input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar por ticker, nombre, emisor o ISIN…"
                  aria-label="Buscar ETF en el catálogo"
                  icon={<Search className="w-4 h-4" aria-hidden="true" />}
                />
              </div>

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

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span>Dividendo y retención (19 %)</span>
                  <HelpTooltip {...SANDBOX_HELP.dividendWithholding} />
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>Comisión por orden</span>
                  <HelpTooltip {...SANDBOX_HELP.orderFee} />
                </span>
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
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={clearFilters}
                    >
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
                aria-label="Lista de ETFs del catálogo"
                className="max-h-[340px] lg:max-h-[600px] overflow-y-auto divide-y divide-slate-100"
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
                      disabled={submitting}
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
                              {DIVIDEND_POLICY_LABELS[etf.dividendPolicy]}
                            </Badge>
                            {held > 0 && (
                              <Badge tone="emerald">
                                En cartera:{' '}
                                <span className="num">{sharesCompactFmt.format(held)}</span>
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm font-medium text-slate-900 break-words leading-snug">
                            {etf.name}
                          </p>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {ASSET_CLASS_LABELS[etf.assetClass]} · TER{' '}
                            <span className="num">{terFmt.format(etf.ter)} %</span> ·{' '}
                            <span className="num">{etf.isin}</span>
                          </p>
                        </div>

                        <div className="shrink-0 text-right">
                          {cachedQuote ? (
                            <span className="num text-sm font-semibold text-slate-900">
                              {priceFmt.format(cachedQuote.price)} €
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">Ver precio</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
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
            price={selectedQuote?.price ?? null}
            priceAsOf={selectedQuote?.priceAsOf ?? null}
            isMarketOpen={selectedQuote?.isMarketOpen ?? null}
            quoteLoading={
              selectedEtf !== null && quoteLoadingTicker === selectedEtf.ticker
            }
            quoteError={selectedEtf ? quoteErrors[selectedEtf.ticker] ?? null : null}
            onRefreshQuote={
              selectedEtf
                ? () => {
                    void fetchQuoteForTicker(selectedEtf.ticker);
                  }
                : undefined
            }
            brokerName={brokerName}
            preview={preview}
            submitting={submitting}
            errorMessage={errorMessage}
            successMessage={successMessage}
            onConfirm={() => {
              void handleConfirm();
            }}
            budgetPresets={BUDGET_PRESETS}
            onSelectBudgetPreset={handleSelectBudgetPreset}
            feeHelp={SANDBOX_HELP.orderFee}
            fifoHelp={SANDBOX_HELP.fifoAndTaxes}
            disclaimer="Simulación con dinero ficticio, sin ejecución de órdenes reales en mercado. Precio de fuente pública no oficial (Yahoo Finance), con posible retraso o último cierre."
          />
        </div>
      </div>
    </ViewTemplate.Section>
  );
}
