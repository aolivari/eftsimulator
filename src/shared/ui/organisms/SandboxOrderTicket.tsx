import React from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { Badge, Button, Card, FormField, HelpTooltip } from '..';
import { NUMBER_LOCALE } from '../../utils';

export type SandboxOrderSide = 'buy' | 'sell';
export type SandboxOrderMode = 'budget' | 'shares';

export interface SandboxOrderTicketInstrument {
  label: string;
  name: string;
  subtitle?: string;
}

export type SandboxOrderPreview =
  | {
      ok: true;
      shares: number;
      amount: number;
      fee: number;
      cashAfter: number;
    }
  | {
      ok: false;
      reason: string;
    };

export interface SandboxOrderHelpTip {
  title: string;
  description: string;
}

export interface SandboxOrderTicketProps {
  instrument: SandboxOrderTicketInstrument | null;
  side: SandboxOrderSide;
  onSideChange: (side: SandboxOrderSide) => void;
  mode: SandboxOrderMode;
  onModeChange: (mode: SandboxOrderMode) => void;
  rawAmount: string;
  onRawAmountChange: (value: string) => void;
  sellAll?: boolean;
  onSellAll?: () => void;
  cashAvailable: number;
  heldShares: number;
  price: number | null;
  /** Etiqueta legible opcional para el título del precio (p. ej. "Precio base 100 (EUR)" en campaña). */
  priceLabel?: string;
  priceAsOf?: string | null;
  /** Etiqueta legible opcional para la fecha del precio (p. ej. "Mes 3" en campaña). */
  priceAsOfLabel?: string;
  /** Etiqueta legible opcional para el campo de fecha/periodo (p. ej. "Periodo" en campaña). */
  priceDateLabel?: string;
  isMarketOpen?: boolean | null;
  quoteLoading?: boolean;
  quoteError?: string | null;
  onRefreshQuote?: () => void;
  brokerName?: string;
  preview: SandboxOrderPreview | null;
  submitting: boolean;
  errorMessage?: string | null;
  successMessage?: string | null;
  onConfirm: () => void;
  /** Importes rápidos opcionales en compra por importe (EUR). */
  budgetPresets?: readonly number[];
  onSelectBudgetPreset?: (amount: number) => void;
  /** Ayudas contextuales opcionales para comisión y regla FIFO. */
  feeHelp?: SandboxOrderHelpTip;
  fifoHelp?: SandboxOrderHelpTip;
  /** Nota legal breve bajo el botón de confirmación de la orden simulada. */
  disclaimer?: string;
}

const eurExactFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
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

const eurCompactFmt = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const dateTimeFmt = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatEurExact(value: number): string {
  return `${eurExactFmt.format(value)} €`;
}

function formatPriceEur(value: number): string {
  return `${priceFmt.format(value)} €`;
}

function formatPriceTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return dateTimeFmt.format(parsed);
}

/**
 * Ticket puro y desacoplado de compra/venta manual en EUR (compartido entre sandbox y campaña).
 * No importa lógica de negocio ni de red: recibe cotización, previsualización y envío por props.
 */
export function SandboxOrderTicket({
  instrument,
  side,
  onSideChange,
  mode,
  onModeChange,
  rawAmount,
  onRawAmountChange,
  sellAll = false,
  onSellAll,
  cashAvailable,
  heldShares,
  price,
  priceLabel = 'Precio de mercado (EUR)',
  priceAsOf,
  priceAsOfLabel,
  priceDateLabel = 'Fecha del precio',
  isMarketOpen,
  quoteLoading = false,
  quoteError,
  onRefreshQuote,
  brokerName,
  preview,
  submitting,
  errorMessage,
  successMessage,
  onConfirm,
  budgetPresets,
  onSelectBudgetPreset,
  feeHelp,
  fifoHelp,
  disclaimer,
}: SandboxOrderTicketProps) {
  if (!instrument) {
    return (
      <Card.Root>
        <Card.Body className="py-10 text-center text-sm text-slate-600">
          Selecciona un instrumento para consultar su precio en euros y preparar una orden.
        </Card.Body>
      </Card.Root>
    );
  }

  const priceDateText = priceAsOfLabel
    ? priceAsOfLabel
    : priceAsOf
      ? formatPriceTimestamp(priceAsOf)
      : null;

  const isBuy = side === 'buy';
  const isSellBlockedByZeroShares = !isBuy && heldShares <= 0;
  const hasUserDraft = rawAmount.trim() !== '' || sellAll;
  const showPreviewError = Boolean(
    preview && !preview.ok && (hasUserDraft || isSellBlockedByZeroShares),
  );
  const canSubmit =
    !submitting &&
    !quoteLoading &&
    price !== null &&
    preview !== null &&
    preview.ok;

  const sharesLabel =
    isBuy && mode === 'budget' ? 'Participaciones estimadas' : 'Participaciones exactas';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onConfirm();
  };

  return (
    <Card.Root aria-label={`Orden sobre ${instrument.label}`}>
      <Card.Header className="items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num text-base font-semibold text-slate-900">
              {instrument.label}
            </span>
            {heldShares > 0 && (
              <Badge tone="slate">
                En cartera:{' '}
                <span className="num">{sharesCompactFmt.format(heldShares)}</span> part.
              </Badge>
            )}
          </div>
          <p className="text-sm font-medium text-slate-800 leading-snug">
            {instrument.name}
          </p>
          {instrument.subtitle && (
            <p className="text-xs text-slate-600 leading-relaxed">
              {instrument.subtitle}
            </p>
          )}
        </div>

        {onRefreshQuote && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRefreshQuote}
            disabled={quoteLoading || submitting}
            aria-label={`Actualizar precio de ${instrument.label}`}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${quoteLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Actualizar
          </Button>
        )}
      </Card.Header>

      <Card.Body className="space-y-5">
        {/* Cotización verificada */}
        <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-3 space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs text-slate-600">{priceLabel}</span>
            {quoteLoading && price === null ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Consultando precio…
              </span>
            ) : price !== null ? (
              <span className="num text-lg font-semibold text-slate-900">
                {formatPriceEur(price)}
              </span>
            ) : (
              <span className="text-xs font-medium text-slate-600">No disponible</span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              {priceDateLabel}:{' '}
              {priceDateText ? (
                <span className="num font-medium text-slate-800">{priceDateText}</span>
              ) : (
                <span>—</span>
              )}
            </span>
            {isMarketOpen === true && <Badge tone="emerald">Mercado abierto</Badge>}
            {isMarketOpen === false && (
              <Badge tone="slate">Mercado cerrado · último cierre</Badge>
            )}
          </div>
        </div>

        {quoteError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{quoteError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {/* Selector Comprar / Vender (segmentado neutro; solo un botón primario en el formulario) */}
          <div
            role="group"
            aria-label="Tipo de orden"
            className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-100 p-1"
          >
            <button
              type="button"
              disabled={submitting}
              aria-pressed={isBuy}
              onClick={() => onSideChange('buy')}
              className={`h-8 rounded text-sm transition-colors cursor-pointer ${
                isBuy
                  ? 'bg-white text-slate-900 font-semibold border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 font-medium border border-transparent'
              } disabled:opacity-60 disabled:cursor-not-allowed`}
            >
              Comprar
            </button>
            <button
              type="button"
              disabled={submitting}
              aria-pressed={!isBuy}
              onClick={() => onSideChange('sell')}
              className={`h-8 rounded text-sm transition-colors cursor-pointer ${
                !isBuy
                  ? 'bg-white text-slate-900 font-semibold border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 font-medium border border-transparent'
              } disabled:opacity-60 disabled:cursor-not-allowed`}
            >
              Vender
            </button>
          </div>

          {/* Contexto de saldo y posición */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 border-b border-slate-100 pb-3">
            <span>
              Efectivo disponible:{' '}
              <strong className="num font-semibold text-slate-900">
                {formatEurExact(cashAvailable)}
              </strong>
            </span>
            <span>
              Posición actual:{' '}
              <strong className="num font-semibold text-slate-900">
                {sharesCompactFmt.format(heldShares)} part.
              </strong>
            </span>
          </div>

          {/* Modo de entrada en compra */}
          {isBuy && (
            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-slate-700">Modo de compra</span>
              <div
                role="group"
                aria-label="Modo de entrada de compra"
                className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-100 p-1"
              >
                <button
                  type="button"
                  disabled={submitting}
                  aria-pressed={mode === 'budget'}
                  onClick={() => onModeChange('budget')}
                  className={`h-8 rounded px-2 text-xs transition-colors cursor-pointer ${
                    mode === 'budget'
                      ? 'bg-white text-slate-900 font-semibold border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 font-medium border border-transparent'
                  } disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  Importe total (EUR)
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  aria-pressed={mode === 'shares'}
                  onClick={() => onModeChange('shares')}
                  className={`h-8 rounded px-2 text-xs transition-colors cursor-pointer ${
                    mode === 'shares'
                      ? 'bg-white text-slate-900 font-semibold border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 font-medium border border-transparent'
                  } disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  Participaciones
                </button>
              </div>
            </div>
          )}

          {/* Campo de importe o participaciones */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="sandbox-order-amount"
                className="block text-xs font-bold text-slate-700"
              >
                {isBuy
                  ? mode === 'budget'
                    ? 'Importe total en EUR (comisión incluida)'
                    : 'Participaciones a comprar'
                  : 'Participaciones a vender'}
              </label>

              {!isBuy && onSellAll && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={submitting || heldShares <= 0}
                  onClick={onSellAll}
                  className={
                    sellAll
                      ? 'border-slate-900 bg-slate-100 text-slate-900 font-semibold'
                      : ''
                  }
                >
                  Toda la posición
                </Button>
              )}
            </div>

            <FormField
              label={<span className="sr-only">Cantidad de la orden</span>}
              htmlFor="sandbox-order-amount"
              hint={
                isBuy ? (
                  mode === 'budget' ? (
                    'Se calculan las participaciones máximas (hasta 4 decimales) sin superar este importe.'
                  ) : (
                    'Admite hasta 4 decimales (p. ej. 2,5000).'
                  )
                ) : (
                  <span className="inline-flex items-center gap-1 flex-wrap">
                    <span>Consumo FIFO sobre tus lotes abiertos (hasta 4 decimales).</span>
                    {fifoHelp && (
                      <HelpTooltip
                        title={fifoHelp.title}
                        description={fifoHelp.description}
                      />
                    )}
                  </span>
                )
              }
              className="!space-y-1 [&>label]:hidden"
            >
              <div
                className={`flex items-center rounded-md border px-3 py-2 bg-white focus-within:border-slate-900 ${
                  isSellBlockedByZeroShares
                    ? 'border-slate-200 bg-slate-50 opacity-75'
                    : 'border-slate-300'
                }`}
              >
                <input
                  id="sandbox-order-amount"
                  type="text"
                  inputMode="decimal"
                  value={rawAmount}
                  onChange={(e) => onRawAmountChange(e.target.value)}
                  disabled={submitting || isSellBlockedByZeroShares}
                  placeholder={isBuy && mode === 'budget' ? '1000,00' : '1,0000'}
                  className="num w-full bg-transparent text-base sm:text-sm font-semibold text-slate-900 outline-none disabled:cursor-not-allowed"
                />
                <span className="ml-2 text-xs font-semibold text-slate-600 select-none whitespace-nowrap">
                  {isBuy && mode === 'budget' ? '€' : 'part.'}
                </span>
              </div>
            </FormField>

            {isBuy &&
              mode === 'budget' &&
              budgetPresets &&
              budgetPresets.length > 0 &&
              onSelectBudgetPreset && (
                <div className="flex flex-wrap gap-1.5">
                  {budgetPresets.map((preset) => {
                    const isSelected = rawAmount.trim() === String(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={submitting || preset > cashAvailable}
                        onClick={() => onSelectBudgetPreset(preset)}
                        className={`num px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'border-slate-900 bg-slate-100 text-slate-900 font-semibold'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {eurCompactFmt.format(preset)} €
                      </button>
                    );
                  })}
                </div>
              )}
          </div>

          {/* Desglose obligatorio antes de confirmar */}
          <div className="rounded-md border border-slate-200 bg-white divide-y divide-slate-100">
            <div className="px-3.5 py-2.5 bg-slate-50">
              <p className="text-xs font-semibold text-slate-900">
                Resumen antes de confirmar
              </p>
            </div>

            <dl className="divide-y divide-slate-100 text-xs">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2">
                <dt className="text-slate-600">Precio en EUR</dt>
                <dd className="num font-medium text-slate-900">
                  {price !== null ? formatPriceEur(price) : '—'}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2">
                <dt className="text-slate-600">{priceDateLabel}</dt>
                <dd className="text-right font-medium text-slate-900">
                  {priceDateText ? (
                    <>
                      <span className="num">{priceDateText}</span>
                      {isMarketOpen === false ? ' (último cierre)' : ''}
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2">
                <dt className="text-slate-600">{sharesLabel}</dt>
                <dd className="num font-medium text-slate-900">
                  {preview?.ok ? `${shares4Fmt.format(preview.shares)} part.` : '—'}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2">
                <dt className="text-slate-600">Importe bruto</dt>
                <dd className="num font-medium text-slate-900">
                  {preview?.ok ? formatEurExact(preview.amount) : '—'}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2">
                <dt className="flex items-center gap-1.5 text-slate-600">
                  <span>
                    Comisión del bróker{brokerName ? ` (${brokerName})` : ''}
                  </span>
                  {feeHelp && (
                    <HelpTooltip
                      title={feeHelp.title}
                      description={feeHelp.description}
                    />
                  )}
                </dt>
                <dd className="num font-medium text-slate-900">
                  {preview?.ok ? formatEurExact(preview.fee) : '—'}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50">
                <dt className="font-semibold text-slate-900">
                  Efectivo resultante tras la operación
                </dt>
                <dd className="num font-semibold text-slate-900">
                  {preview?.ok ? formatEurExact(preview.cashAfter) : '—'}
                </dd>
              </div>
            </dl>
          </div>

          {showPreviewError && preview && !preview.ok && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{preview.reason}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-800"
            >
              <CheckCircle2
                className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <span>{successMessage}</span>
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={!canSubmit}
            className="w-full"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            {submitting
              ? 'Enviando orden…'
              : isBuy
                ? 'Confirmar compra'
                : 'Confirmar venta'}
          </Button>

          {disclaimer && (
            <p className="text-xs leading-relaxed text-slate-500">
              {disclaimer}
            </p>
          )}
        </form>
      </Card.Body>
    </Card.Root>
  );
}
