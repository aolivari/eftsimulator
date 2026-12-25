import React, { useRef, useState } from 'react';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { Badge, BufferedNumberInput, Button, Card, FormField, HelpTooltip, ViewTemplate } from '../../../shared/ui';
import { formatCurrency } from '../../../shared/utils';
import { INITIAL_CAPITAL_LIMITS, MONTHLY_CONTRIBUTION_LIMITS } from '../constants/createLimits';
import { SANDBOX_HELP } from '../constants/helpTexts';
import { SandboxServiceError, sandboxService } from '../services/sandboxService';
import type { SandboxCreateFormProps } from '../types';

const DEFAULT_BROKER_ID = 'myinvestor';
const DEFAULT_INITIAL_CAPITAL = 10_000;
const DEFAULT_MONTHLY_CONTRIBUTION = 300;

const CAPITAL_ERROR =
  'El capital inicial ficticio debe ser mayor que 0 € y no superar 100.000.000 €.';
const MONTHLY_ERROR =
  'La aportación mensual ficticia debe ser 0 € o mayor y no superar 100.000.000 €.';

const CAPITAL_FIELD_ID = 'sandbox-initial-capital';
const MONTHLY_FIELD_ID = 'sandbox-monthly-contribution';

const INITIAL_PRESETS = [1_000, 5_000, 10_000, 25_000];
const MONTHLY_PRESETS = [0, 150, 300, 500];

interface SandboxBrokerTerms {
  orderFeeText: string;
  custodyRuleText: string;
}

const SANDBOX_BROKER_TERMS: Record<string, SandboxBrokerTerms> = {
  ing_active: {
    orderFeeText: 'Orden manual: 3 € + 0,1 % (0 € al comprar ETF promocionados; la venta siempre paga)',
    custodyRuleText: 'Custodia: 0 € si haces ≥ 1 compra o venta al trimestre; si no, 4,84 €/ETF',
  },
  ing_inactive: {
    orderFeeText: 'Orden manual: 3 € + 0,1 % por cada compra o venta',
    custodyRuleText: 'Custodia: 4,84 € al trimestre por cada ETF con participaciones a cierre',
  },
  myinvestor: {
    orderFeeText: 'Orden manual: 0,12 % por compra o venta (sin comisión mínima)',
    custodyRuleText: 'Custodia: 0 € sin condiciones',
  },
  traderepublic: {
    orderFeeText: 'Orden manual: 1 € fijo por compra o venta (en el simulador solo hay órdenes manuales)',
    custodyRuleText: 'Custodia: 0 € sin condiciones',
  },
  traditional_bank: {
    orderFeeText: 'Orden manual: 12 € fijos por cada compra o venta',
    custodyRuleText: 'Custodia: 0,20 % anual cobrado al trimestre (mínimo 5 €/trimestre)',
  },
};

function generateCreationKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sbx-create-${crypto.randomUUID()}`;
  }
  return `sbx-create-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function roundEur(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Sin decimales si el importe es entero; con céntimos si los tiene. */
function formatAmount(value: number): string {
  return formatCurrency(value, Number.isInteger(value) ? 0 : 2);
}

export function SandboxCreateForm({ onCreated }: SandboxCreateFormProps) {
  const [brokerId, setBrokerId] = useState<string>(DEFAULT_BROKER_ID);
  const [initialCapital, setInitialCapital] = useState<number>(DEFAULT_INITIAL_CAPITAL);
  const [monthlyContribution, setMonthlyContribution] = useState<number>(DEFAULT_MONTHLY_CONTRIBUTION);

  // Refs sincronizados inmediatamente en onCommit para evitar desfases si el usuario pulsa Enviar sin salir del input.
  const initialCapitalRef = useRef<number>(DEFAULT_INITIAL_CAPITAL);
  const monthlyContributionRef = useRef<number>(DEFAULT_MONTHLY_CONTRIBUTION);

  // Importes escritos que no se pueden usar (0, negativos, letras...). Mientras haya alguno no se envía nada.
  const [capitalInvalid, setCapitalInvalid] = useState(false);
  const [monthlyInvalid, setMonthlyInvalid] = useState(false);
  const capitalInvalidRef = useRef(false);
  const monthlyInvalidRef = useRef(false);

  // Al elegir un importe predefinido, el campo se vuelve a montar para descartar lo que hubiera escrito.
  const [capitalFieldKey, setCapitalFieldKey] = useState(0);
  const [monthlyFieldKey, setMonthlyFieldKey] = useState(0);

  // Clave idempotente estable por intento/configuración para que un doble clic no duplique la cartera.
  const creationKeyRef = useRef<string | null>(null);
  const submittingRef = useRef<boolean>(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetCreationKey = () => {
    creationKeyRef.current = null;
  };

  const handleBrokerSelect = (nextBrokerId: string) => {
    if (submitting) return;
    setBrokerId(nextBrokerId);
    setError(null);
    resetCreationKey();
  };

  const handleInitialCapitalChange = (next: number) => {
    const rounded = roundEur(next);
    initialCapitalRef.current = rounded;
    setInitialCapital(rounded);
    setError(null);
    resetCreationKey();
  };

  const handleMonthlyContributionChange = (next: number) => {
    const rounded = roundEur(next);
    monthlyContributionRef.current = rounded;
    setMonthlyContribution(rounded);
    setError(null);
    resetCreationKey();
  };

  const handleCapitalValidity = (invalid: boolean) => {
    capitalInvalidRef.current = invalid;
    setCapitalInvalid(invalid);
  };

  const handleMonthlyValidity = (invalid: boolean) => {
    monthlyInvalidRef.current = invalid;
    setMonthlyInvalid(invalid);
  };

  const handleCapitalPreset = (preset: number) => {
    handleCapitalValidity(false);
    handleInitialCapitalChange(preset);
    setCapitalFieldKey((key) => key + 1);
  };

  const handleMonthlyPreset = (preset: number) => {
    handleMonthlyValidity(false);
    handleMonthlyContributionChange(preset);
    setMonthlyFieldKey((key) => key + 1);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    // En iOS, tocar el botón no quita el foco del campo: confirma antes lo que siga a medio escribir.
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && focused.type === 'text') focused.blur();

    if (capitalInvalidRef.current || monthlyInvalidRef.current) {
      setError(null);
      document
        .getElementById(capitalInvalidRef.current ? CAPITAL_FIELD_ID : MONTHLY_FIELD_ID)
        ?.focus();
      return;
    }

    const capital = roundEur(initialCapitalRef.current);
    const monthly = roundEur(monthlyContributionRef.current);

    if (!BROKER_CONFIGS.some((b) => b.id === brokerId)) {
      setError('Selecciona un bróker válido para continuar.');
      return;
    }
    if (!(capital >= INITIAL_CAPITAL_LIMITS.min && capital <= INITIAL_CAPITAL_LIMITS.max)) {
      setError(CAPITAL_ERROR);
      return;
    }
    if (!(monthly >= MONTHLY_CONTRIBUTION_LIMITS.min && monthly <= MONTHLY_CONTRIBUTION_LIMITS.max)) {
      setError(MONTHLY_ERROR);
      return;
    }

    if (!creationKeyRef.current) {
      creationKeyRef.current = generateCreationKey();
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const response = await sandboxService.createSandboxPortfolio({
        brokerId,
        initialCapital: capital,
        monthlyContribution: monthly,
        creationKey: creationKeyRef.current,
      });
      onCreated(response);
    } catch (err: unknown) {
      if (err instanceof SandboxServiceError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('No se pudo crear la cartera del simulador. Inténtalo de nuevo.');
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const selectedBroker = BROKER_CONFIGS.find((b) => b.id === brokerId) ?? BROKER_CONFIGS[0];

  return (
    <ViewTemplate.Section id="sandbox-create-section" variant="plain">
      <Card.Root>
        <Card.Header>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">Configura tu cartera ficticia</h3>
              <Badge tone="slate">Paso inicial</Badge>
            </div>
            <p className="text-sm text-slate-600">
              Elige las condiciones de partida. El efectivo es ficticio y se aplican las comisiones reales de cada bróker en órdenes manuales.
            </p>
          </div>
        </Card.Header>

        <Card.Body>
          <form onSubmit={handleSubmit} className="space-y-6" noValidate>
            {/* Selección de bróker */}
            <fieldset className="space-y-2.5" disabled={submitting}>
              <legend className="text-xs font-bold text-slate-700">
                Bróker del simulador
              </legend>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span>Comisión de compra y venta</span>
                  <HelpTooltip {...SANDBOX_HELP.orderFee} />
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>Comisión de custodia</span>
                  <HelpTooltip {...SANDBOX_HELP.custody} />
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {BROKER_CONFIGS.map((broker) => {
                  const selected = broker.id === brokerId;
                  const terms = SANDBOX_BROKER_TERMS[broker.id];
                  return (
                    <label
                      key={broker.id}
                      className={`relative flex items-start gap-3 rounded-lg border p-3.5 transition-colors cursor-pointer ${
                        selected
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      } ${submitting ? 'opacity-60 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="radio"
                        name="sandbox-broker"
                        value={broker.id}
                        checked={selected}
                        onChange={() => handleBrokerSelect(broker.id)}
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
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-slate-900">{broker.name}</span>
                        </div>
                        {terms ? (
                          <div className="space-y-0.5 text-xs text-slate-600 leading-relaxed">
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
              </div>
            </fieldset>

            {/* Capital inicial y aportación mensual */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-slate-100">
              <div className="space-y-2 pt-3">
                <FormField
                  label="Capital inicial ficticio (EUR)"
                  htmlFor={CAPITAL_FIELD_ID}
                  hint="Efectivo ficticio de salida para tus primeras compras en el mercado."
                  error={capitalInvalid ? CAPITAL_ERROR : null}
                >
                  <div
                    className={`flex items-center rounded-lg border bg-white px-3 py-2 ${
                      capitalInvalid
                        ? 'border-rose-600'
                        : 'border-slate-300 focus-within:border-slate-900'
                    }`}
                  >
                    <BufferedNumberInput
                      key={capitalFieldKey}
                      id={CAPITAL_FIELD_ID}
                      describedBy={`${CAPITAL_FIELD_ID}-message`}
                      value={initialCapital}
                      onCommit={handleInitialCapitalChange}
                      invalidMode="reject"
                      onValidityChange={(issue) => handleCapitalValidity(issue !== null)}
                      {...INITIAL_CAPITAL_LIMITS}
                      placeholder="10000"
                      wrapperClassName="w-full"
                      className="num w-full bg-transparent text-base sm:text-sm font-semibold text-slate-900 outline-none"
                      suffix="€"
                    />
                  </div>
                </FormField>
                <div className="flex flex-wrap gap-1.5">
                  {INITIAL_PRESETS.map((preset) => {
                    const active = !capitalInvalid && initialCapital === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleCapitalPreset(preset)}
                        className={`num px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'border-slate-900 bg-slate-900 text-white font-medium'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {formatCurrency(preset)} €
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-3">
                <FormField
                  label="Aportación mensual ficticia (EUR)"
                  htmlFor={MONTHLY_FIELD_ID}
                  hint="Se abonará automáticamente en efectivo cada mes al abrir el simulador. Puedes dejarlo en 0 €."
                  error={monthlyInvalid ? MONTHLY_ERROR : null}
                >
                  <div
                    className={`flex items-center rounded-lg border bg-white px-3 py-2 ${
                      monthlyInvalid
                        ? 'border-rose-600'
                        : 'border-slate-300 focus-within:border-slate-900'
                    }`}
                  >
                    <BufferedNumberInput
                      key={monthlyFieldKey}
                      id={MONTHLY_FIELD_ID}
                      describedBy={`${MONTHLY_FIELD_ID}-message`}
                      value={monthlyContribution}
                      onCommit={handleMonthlyContributionChange}
                      invalidMode="reject"
                      onValidityChange={(issue) => handleMonthlyValidity(issue !== null)}
                      {...MONTHLY_CONTRIBUTION_LIMITS}
                      placeholder="0"
                      wrapperClassName="w-full"
                      className="num w-full bg-transparent text-base sm:text-sm font-semibold text-slate-900 outline-none"
                      suffix="€/mes"
                    />
                  </div>
                </FormField>
                <div className="flex flex-wrap gap-1.5">
                  {MONTHLY_PRESETS.map((preset) => {
                    const active = !monthlyInvalid && monthlyContribution === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleMonthlyPreset(preset)}
                        className={`num px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'border-slate-900 bg-slate-900 text-white font-medium'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {preset === 0 ? '0 € (sin aporte)' : `${formatCurrency(preset)} €/mes`}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {/* Resumen previo y botón principal único */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-slate-100 pt-4">
              <div className="text-xs text-slate-600 space-y-0.5">
                <p>
                  Bróker elegido: <span className="font-medium text-slate-900">{selectedBroker?.name}</span>
                </p>
                <p>
                  Saldo ficticio inicial:{' '}
                  <span className="num font-medium text-slate-900">
                    {capitalInvalid ? '—' : `${formatAmount(initialCapital)} €`}
                  </span>
                  {' · '}
                  Aportación mensual:{' '}
                  <span className="num font-medium text-slate-900">
                    {monthlyInvalid ? '—' : `${formatAmount(monthlyContribution)} €/mes`}
                  </span>
                </p>
              </div>

              <Button type="submit" variant="primary" size="md" disabled={submitting}>
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {submitting ? 'Creando cartera…' : 'Crear cartera ficticia'}
              </Button>
            </div>
          </form>
        </Card.Body>
      </Card.Root>
    </ViewTemplate.Section>
  );
}
