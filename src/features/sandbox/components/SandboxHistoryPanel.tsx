import { useMemo, useState } from 'react';
import { getSandboxEtf } from '../../../data/sandboxCatalog';
import { Badge, Button, Card, HelpTooltip, ViewTemplate } from '../../../shared/ui';
import { NUMBER_LOCALE, formatCurrency, formatDateShort, formatPercent } from '../../../shared/utils';
import { SHARES_DECIMALS, type LedgerOperation, type OperationType } from '../../../types';
import { SANDBOX_HELP } from '../constants/helpTexts';
import type { SandboxPanelProps } from '../types';

type HistoryFilterId = 'all' | 'buy' | 'sell' | 'deposit' | 'dividend' | 'fees';

interface HistoryFilterOption {
  id: HistoryFilterId;
  label: string;
}

const FILTER_OPTIONS: readonly HistoryFilterOption[] = [
  { id: 'all', label: 'Todas' },
  { id: 'buy', label: 'Compras' },
  { id: 'sell', label: 'Ventas' },
  { id: 'deposit', label: 'Aportaciones' },
  { id: 'dividend', label: 'Dividendos' },
  { id: 'fees', label: 'Comisiones y custodia' },
];

const OPERATION_LABELS: Record<OperationType, string> = {
  deposit: 'Aportación',
  buy: 'Compra',
  sell: 'Venta',
  dividend: 'Dividendo',
  custody: 'Custodia',
  fee: 'Comisión',
};

const timeFmt = new Intl.DateTimeFormat('es-ES', {
  hour: '2-digit',
  minute: '2-digit',
});

function roundEur(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isZeroAmount(value: number): boolean {
  return Math.abs(value) < 0.005;
}

function matchesFilter(op: LedgerOperation, filter: HistoryFilterId): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'fees':
      return op.type === 'fee' || op.type === 'custody';
    default:
      return op.type === filter;
  }
}

function formatOperationDate(iso: string): { date: string; time: string | null } {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return { date: iso, time: null };
  }
  return {
    date: formatDateShort(parsed),
    time: timeFmt.format(parsed),
  };
}

function formatShares(shares: number): string {
  return shares.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: SHARES_DECIMALS,
    maximumFractionDigits: SHARES_DECIMALS,
  });
}

function formatPrice(price: number): string {
  return price.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

function formatSignedCash(amount: number): string {
  if (isZeroAmount(amount)) return `${formatCurrency(0, 2)} €`;
  const sign = amount > 0 ? '+' : '−';
  return `${sign}${formatCurrency(Math.abs(amount), 2)} €`;
}

function getCashImpact(op: LedgerOperation): number {
  switch (op.type) {
    case 'deposit':
      return roundEur(op.amount);
    case 'buy':
      return roundEur(-(op.amount + op.fee));
    case 'sell':
      return roundEur(op.amount - op.fee);
    case 'dividend':
      return roundEur(op.netAmount);
    case 'fee':
    case 'custody':
      return roundEur(-op.amount);
  }
}

function getCommission(op: LedgerOperation): number {
  switch (op.type) {
    case 'buy':
    case 'sell':
      return roundEur(op.fee);
    case 'fee':
    case 'custody':
      return roundEur(op.amount);
    case 'deposit':
    case 'dividend':
      return 0;
  }
}

function getDepositLabel(op: Extract<LedgerOperation, { type: 'deposit' }>): string {
  if (op.idempotencyKey === 'initial-deposit') return 'Capital inicial';
  if (op.idempotencyKey.startsWith('contribution:')) return 'Aportación mensual';
  return 'Ingreso en efectivo';
}

interface OperationRowSummary {
  op: LedgerOperation;
  dateLabel: string;
  timeLabel: string | null;
  typeLabel: string;
  ticker: string | null;
  etfName: string | null;
  cashImpact: number;
  commission: number;
}

function summarizeOperation(op: LedgerOperation): OperationRowSummary {
  const { date, time } = formatOperationDate(op.executedAt);
  const hasTicker = op.type === 'buy' || op.type === 'sell' || op.type === 'dividend';
  const etf = hasTicker ? getSandboxEtf(op.ticker) : undefined;

  return {
    op,
    dateLabel: date,
    timeLabel: time,
    typeLabel: OPERATION_LABELS[op.type],
    ticker: hasTicker ? op.ticker : null,
    etfName: etf?.name ?? null,
    cashImpact: getCashImpact(op),
    commission: getCommission(op),
  };
}

function renderOperationDetail(op: LedgerOperation) {
  switch (op.type) {
    case 'buy':
    case 'sell':
      return (
        <span className="text-xs text-slate-600">
          <span className="num text-slate-900">{formatShares(op.shares)}</span> part. ×{' '}
          <span className="num text-slate-900">{formatPrice(op.price)} €</span>
        </span>
      );
    case 'dividend': {
      const pct = op.withholding * 100;
      const pctText = formatPercent(pct, Number.isInteger(pct) ? 0 : 1);
      const withheld = roundEur(Math.max(0, op.amount - op.netAmount));
      return (
        <span className="text-xs text-slate-600">
          Bruto <span className="num text-slate-900">{formatCurrency(op.amount, 2)} €</span> · retención{' '}
          <span className="num text-slate-900">{pctText} %</span> (
          <span className="num text-slate-700">{formatCurrency(withheld, 2)} €</span>)
        </span>
      );
    }
    case 'deposit':
      return <span className="text-xs text-slate-600">{getDepositLabel(op)}</span>;
    case 'custody':
      return <span className="text-xs text-slate-600">Custodia trimestral</span>;
    case 'fee':
      return <span className="text-xs text-slate-600">Comisión del bróker</span>;
  }
}

function renderSecondaryAmount(op: LedgerOperation) {
  if ((op.type === 'buy' || op.type === 'sell') && !isZeroAmount(op.fee)) {
    return (
      <span className="block text-xs text-slate-600">
        Importe <span className="num">{formatCurrency(op.amount, 2)} €</span>
      </span>
    );
  }
  if (op.type === 'dividend') {
    return (
      <span className="block text-xs text-slate-600">
        Neto cobrado · bruto <span className="num">{formatCurrency(op.amount, 2)} €</span>
      </span>
    );
  }
  return null;
}

export function SandboxHistoryPanel({ snapshot, onNavigateSection }: SandboxPanelProps) {
  const [filter, setFilter] = useState<HistoryFilterId>('all');

  const sortedOperations = useMemo(() => {
    return snapshot.operations
      .map((op, index) => {
        const parsed = Date.parse(op.executedAt);
        return {
          op,
          index,
          timestampMs: Number.isFinite(parsed) ? parsed : 0,
        };
      })
      .sort((a, b) => {
        if (b.timestampMs !== a.timestampMs) {
          return b.timestampMs - a.timestampMs;
        }
        return b.index - a.index;
      })
      .map((entry) => entry.op);
  }, [snapshot.operations]);

  const countsByFilter = useMemo(() => {
    const counts: Record<HistoryFilterId, number> = {
      all: sortedOperations.length,
      buy: 0,
      sell: 0,
      deposit: 0,
      dividend: 0,
      fees: 0,
    };

    for (const op of sortedOperations) {
      if (op.type === 'buy') counts.buy += 1;
      else if (op.type === 'sell') counts.sell += 1;
      else if (op.type === 'deposit') counts.deposit += 1;
      else if (op.type === 'dividend') counts.dividend += 1;
      else if (op.type === 'fee' || op.type === 'custody') counts.fees += 1;
    }

    return counts;
  }, [sortedOperations]);

  const filteredRows = useMemo(() => {
    return sortedOperations
      .filter((op) => matchesFilter(op, filter))
      .map(summarizeOperation);
  }, [sortedOperations, filter]);

  const totalFeesAndCustody = roundEur(snapshot.state.totalFees + snapshot.state.totalCustody);
  const totalDividendsNet = roundEur(snapshot.state.totalDividendsNet);

  return (
    <ViewTemplate.Section id="sandbox-history-panel" variant="card">
      <Card.Header>
        <div className="space-y-0.5">
          <h3 className="text-base font-semibold text-slate-900">Historial de operaciones</h3>
          <p className="text-sm text-slate-600">
            <span className="num font-medium text-slate-900">{snapshot.operations.length}</span>{' '}
            {snapshot.operations.length === 1 ? 'movimiento registrado' : 'movimientos registrados'} · de más reciente a más antiguo.
          </p>
        </div>

        {snapshot.operations.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span>Comisiones y custodia:</span>
              <strong
                className={`num font-medium ${
                  isZeroAmount(totalFeesAndCustody) ? 'text-slate-500' : 'text-slate-900'
                }`}
              >
                {formatCurrency(totalFeesAndCustody, 2)} €
              </strong>
              <HelpTooltip {...SANDBOX_HELP.custody} />
            </span>
            <span className="inline-flex items-center gap-1">
              <span>Dividendos netos:</span>
              <strong
                className={`num font-medium ${
                  isZeroAmount(totalDividendsNet) ? 'text-slate-500' : 'text-emerald-700'
                }`}
              >
                {isZeroAmount(totalDividendsNet)
                  ? `${formatCurrency(0, 2)} €`
                  : `+${formatCurrency(totalDividendsNet, 2)} €`}
              </strong>
              <HelpTooltip {...SANDBOX_HELP.dividendWithholding} />
            </span>
          </div>
        )}
      </Card.Header>

      {snapshot.operations.length > 0 && (
        <div
          className="px-4 py-3 sm:px-6 border-b border-slate-100 flex flex-wrap gap-1.5"
          role="group"
          aria-label="Filtrar operaciones por tipo"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = filter === option.id;
            const count = countsByFilter[option.id];
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white font-medium'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span>{option.label}</span>
                <span className={`num ${active ? 'text-white/75' : 'text-slate-500'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {snapshot.operations.length === 0 ? (
        <Card.Body className="py-10 text-center space-y-3">
          <div className="space-y-1 max-w-md mx-auto">
            <h4 className="text-sm font-semibold text-slate-900">
              Todavía no hay operaciones registradas
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              Cuando realices compras, ventas o se abonen aportaciones y dividendos, aparecerán aquí ordenados por fecha.
            </p>
          </div>
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onNavigateSection('market')}
            >
              Ir al mercado
            </Button>
          </div>
        </Card.Body>
      ) : filteredRows.length === 0 ? (
        <Card.Body className="py-10 text-center space-y-3">
          <div className="space-y-1 max-w-md mx-auto">
            <h4 className="text-sm font-semibold text-slate-900">
              No hay movimientos de este tipo
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              No se han registrado operaciones para el filtro seleccionado en esta cartera.
            </p>
          </div>
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setFilter('all')}
            >
              Ver todas las operaciones
            </Button>
          </div>
        </Card.Body>
      ) : (
        <>
          {/* Vista móvil (< md): tarjetas compactas sin scroll horizontal */}
          <ul className="md:hidden divide-y divide-slate-100" aria-label="Lista de operaciones">
            {filteredRows.map(({ op, dateLabel, timeLabel, typeLabel, ticker, etfName, cashImpact, commission }) => {
              const cashZero = isZeroAmount(cashImpact);
              const feeZero = isZeroAmount(commission);
              return (
                <li key={op.id} className="px-4 py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="slate">{typeLabel}</Badge>
                    <span className="text-xs text-slate-600">
                      <span className="num">{dateLabel}</span>
                      {timeLabel && (
                        <>
                          {' · '}
                          <span className="num text-slate-500">{timeLabel}</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {ticker ? (
                        <div>
                          <span className="text-sm font-semibold text-slate-900">{ticker}</span>
                          {etfName && (
                            <p className="text-xs text-slate-600 leading-snug line-clamp-2">
                              {etfName}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-sm text-slate-500" aria-label="Sin ETF">
                          —
                        </p>
                      )}
                      <div>{renderOperationDetail(op)}</div>
                    </div>

                    <div className="shrink-0 text-right space-y-0.5">
                      <p
                        className={`num text-sm ${
                          cashZero
                            ? 'text-slate-500'
                            : cashImpact > 0
                              ? 'font-semibold text-emerald-700'
                              : 'font-semibold text-slate-900'
                        }`}
                      >
                        {formatSignedCash(cashImpact)}
                      </p>
                      {renderSecondaryAmount(op)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <span className="text-slate-600">Comisión</span>
                    <span className={`num ${feeZero ? 'text-slate-500' : 'text-slate-900'}`}>
                      {formatCurrency(commission, 2)} €
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* Vista escritorio (>= md): tabla contable */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-5 py-2.5 font-normal sm:px-6">Fecha</th>
                  <th className="px-3 py-2.5 font-normal">Tipo</th>
                  <th className="px-3 py-2.5 font-normal">ETF</th>
                  <th className="px-3 py-2.5 font-normal">Detalle</th>
                  <th className="px-3 py-2.5 text-right font-normal">Comisión</th>
                  <th className="px-5 py-2.5 text-right font-normal sm:px-6">Importe / efectivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map(({ op, dateLabel, timeLabel, typeLabel, ticker, etfName, cashImpact, commission }) => {
                  const cashZero = isZeroAmount(cashImpact);
                  const feeZero = isZeroAmount(commission);
                  return (
                    <tr key={op.id} className="transition-colors hover:bg-slate-50">
                      <td className="px-5 py-3 align-top sm:px-6 whitespace-nowrap">
                        <span className="num block text-slate-900">{dateLabel}</span>
                        {timeLabel && (
                          <span className="num block text-xs text-slate-500">{timeLabel}</span>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap">
                        <Badge tone="slate">{typeLabel}</Badge>
                      </td>
                      <td className="px-3 py-3 align-top max-w-[220px]">
                        {ticker ? (
                          <div>
                            <span className="font-semibold text-slate-900">{ticker}</span>
                            {etfName && (
                              <span
                                className="block text-xs text-slate-600 truncate"
                                title={etfName}
                              >
                                {etfName}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500" aria-label="Sin ETF">
                            —
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">{renderOperationDetail(op)}</td>
                      <td
                        className={`num px-3 py-3 align-top text-right ${
                          feeZero ? 'text-slate-500' : 'text-slate-900'
                        }`}
                      >
                        {formatCurrency(commission, 2)} €
                      </td>
                      <td className="px-5 py-3 align-top text-right sm:px-6">
                        <span
                          className={`num block ${
                            cashZero
                              ? 'text-slate-500'
                              : cashImpact > 0
                                ? 'font-semibold text-emerald-700'
                                : 'font-semibold text-slate-900'
                          }`}
                        >
                          {formatSignedCash(cashImpact)}
                        </span>
                        {renderSecondaryAmount(op)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ViewTemplate.Section>
  );
}
