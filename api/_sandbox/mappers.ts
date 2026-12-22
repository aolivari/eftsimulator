// Mapeo puro entre las filas de Supabase (`sandbox_portfolios`, `sandbox_operations`) y los tipos
// de dominio de `src/types/sandbox.ts`, más serialización al formato JSONB de las RPC de SBX-09.
import { roundEur, roundShares } from '../../src/engine/sandbox/ledger.js';
import type {
  CampaignScoreResult,
  CampaignStars,
  IsoDateTime,
  LedgerOperation,
  OperationType,
  PortfolioMode,
  PortfolioStatus,
  SandboxPortfolio,
} from '../../src/types/sandbox.js';

export interface SandboxPortfolioRow {
  id: string;
  user_id: string;
  mode: PortfolioMode;
  broker_id: string;
  initial_capital: number | string;
  monthly_contribution: number | string;
  level: string | null;
  simulated_month: number | string | null;
  status: PortfolioStatus;
  stars?: number | null;
  score_summary?: CampaignScoreResult | null;
  finished_at?: string | null;
  creation_key: string;
  created_at: string;
  updated_at?: string;
}

export interface SandboxOperationRow {
  id: string;
  portfolio_id: string;
  user_id: string;
  type: OperationType;
  executed_at: string;
  idempotency_key: string;
  ticker: string | null;
  shares: number | string | null;
  price: number | string | null;
  amount: number | string;
  fee: number | string;
  withholding: number | string | null;
  net_amount: number | string | null;
  ex_date: string | null;
  created_at?: string;
}

/** Operación en camelCase sin `id` ni `portfolioId`, tal como espera `sandbox_append_operations`. */
export interface RpcOperationPayload {
  type: OperationType;
  executedAt: IsoDateTime;
  idempotencyKey: string;
  ticker?: string;
  shares?: number;
  price?: number;
  amount: number;
  fee?: number;
  withholding?: number;
  netAmount?: number;
  exDate?: IsoDateTime;
}

export type CreatePortfolioRpcResult =
  | { ok: true; portfolioId: string; created: boolean }
  | { ok: false; code: string; reason: string };

export type AppendOperationsRpcResult =
  | {
      ok: true;
      cash: number;
      inserted: Array<{ id: string; idempotencyKey: string }>;
      duplicates: string[];
    }
  | { ok: false; code: string; reason: string; idempotencyKey: string | null };

function toNumber(raw: number | string | null | undefined, field: string): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(num)) {
    throw new Error(`Valor numérico inválido en columna ${field}: ${String(raw)}`);
  }
  return num;
}

function toIsoUtc(raw: string, field: string): IsoDateTime {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Fecha inválida en columna ${field}: ${String(raw)}`);
  }
  return d.toISOString();
}

/** Convierte una fila de `sandbox_portfolios` a `SandboxPortfolio` + su `creationKey`. */
export function mapPortfolioRow(row: SandboxPortfolioRow): { portfolio: SandboxPortfolio; creationKey: string } {
  const portfolio: SandboxPortfolio = {
    id: row.id,
    userId: row.user_id,
    mode: row.mode,
    brokerId: row.broker_id,
    initialCapital: roundEur(toNumber(row.initial_capital, 'initial_capital')),
    monthlyContribution: roundEur(toNumber(row.monthly_contribution, 'monthly_contribution')),
    level: row.level ?? null,
    simulatedMonth: row.simulated_month === null || row.simulated_month === undefined
      ? null
      : Number(row.simulated_month),
    status: row.status,
    createdAt: toIsoUtc(row.created_at, 'created_at'),
  };

  if (row.stars !== undefined && row.stars !== null) {
    portfolio.stars = Number(row.stars) as CampaignStars;
  }
  if (row.score_summary !== undefined && row.score_summary !== null) {
    portfolio.scoreSummary = row.score_summary;
  }
  if (row.finished_at !== undefined && row.finished_at !== null) {
    portfolio.finishedAt = toIsoUtc(row.finished_at, 'finished_at');
  }

  return {
    creationKey: row.creation_key,
    portfolio,
  };
}

/** Convierte una fila de `sandbox_operations` a `LedgerOperation`. */
export function mapOperationRow(row: SandboxOperationRow): LedgerOperation {
  const base = {
    id: row.id,
    portfolioId: row.portfolio_id,
    executedAt: toIsoUtc(row.executed_at, 'executed_at'),
    idempotencyKey: row.idempotency_key,
  };
  const amount = roundEur(toNumber(row.amount, 'amount'));

  switch (row.type) {
    case 'deposit':
      return { ...base, type: 'deposit', amount };
    case 'fee':
      return { ...base, type: 'fee', amount };
    case 'custody':
      return { ...base, type: 'custody', amount };
    case 'buy':
    case 'sell': {
      if (!row.ticker) throw new Error(`Falta ticker en operación ${row.type} (${row.id})`);
      return {
        ...base,
        type: row.type,
        ticker: row.ticker,
        shares: roundShares(toNumber(row.shares, 'shares')),
        price: roundShares(toNumber(row.price, 'price')),
        amount,
        fee: roundEur(toNumber(row.fee, 'fee')),
      };
    }
    case 'dividend': {
      if (!row.ticker) throw new Error(`Falta ticker en dividendo (${row.id})`);
      if (!row.ex_date) throw new Error(`Falta ex_date en dividendo (${row.id})`);
      return {
        ...base,
        type: 'dividend',
        ticker: row.ticker,
        amount,
        withholding: roundShares(toNumber(row.withholding, 'withholding')),
        netAmount: roundEur(toNumber(row.net_amount, 'net_amount')),
        exDate: toIsoUtc(row.ex_date, 'ex_date'),
      };
    }
    default: {
      const unknownType: never = row.type;
      throw new Error(`Tipo de operación desconocido en base de datos: ${String(unknownType)}`);
    }
  }
}

const TYPE_TIE_PRIORITY: Record<OperationType, number> = {
  deposit: 0,
  dividend: 1,
  sell: 2,
  buy: 3,
  fee: 4,
  custody: 5,
};

/**
 * Ordena las filas de `sandbox_operations` en orden cronológico de ejecución y alta.
 * Si dos operaciones comparten exactamente `executed_at` y `created_at` (misma transacción),
 * prioriza entradas de efectivo antes que salidas para mantener el libro determinista.
 */
export function sortOperationRows(rows: readonly SandboxOperationRow[]): SandboxOperationRow[] {
  return [...rows].sort((a, b) => {
    const execDiff = new Date(a.executed_at).getTime() - new Date(b.executed_at).getTime();
    if (execDiff !== 0) return execDiff;
    if (a.created_at && b.created_at) {
      const createdDiff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (createdDiff !== 0) return createdDiff;
    }
    return TYPE_TIE_PRIORITY[a.type] - TYPE_TIE_PRIORITY[b.type];
  });
}

/** Convierte una `LedgerOperation` validada al objeto JSONB que espera `sandbox_append_operations`. */
export function toRpcOperationPayload(op: LedgerOperation): RpcOperationPayload {
  switch (op.type) {
    case 'deposit':
    case 'fee':
    case 'custody':
      return {
        type: op.type,
        executedAt: op.executedAt,
        idempotencyKey: op.idempotencyKey,
        amount: roundEur(op.amount),
      };
    case 'buy':
    case 'sell':
      return {
        type: op.type,
        executedAt: op.executedAt,
        idempotencyKey: op.idempotencyKey,
        ticker: op.ticker,
        shares: roundShares(op.shares),
        price: roundShares(op.price),
        amount: roundEur(op.amount),
        fee: roundEur(op.fee),
      };
    case 'dividend':
      return {
        type: 'dividend',
        executedAt: op.executedAt,
        idempotencyKey: op.idempotencyKey,
        ticker: op.ticker,
        amount: roundEur(op.amount),
        withholding: roundShares(op.withholding),
        netAmount: roundEur(op.netAmount),
        exDate: op.exDate,
      };
  }
}
