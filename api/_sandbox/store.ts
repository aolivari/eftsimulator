// Adaptador de persistencia y autenticación en Supabase para `api/sandbox.ts` (SBX-10).
//
// Seguridad:
//  - El usuario se identifica EXCLUSIVAMENTE validando su JWT (`auth.getUser(token)`).
//  - Las escrituras se hacen únicamente con `SUPABASE_SERVICE_ROLE_KEY` invocando las funciones
//    RPC atómicas de SBX-09 (`sandbox_create_portfolio` y `sandbox_append_operations`).
//  - Todas las lecturas filtran explícitamente por `user_id` además del chequeo en las RPC.
import { createClient } from '@supabase/supabase-js';
import type {
  CampaignScoreResult,
  CampaignStars,
  EUR,
  IsoDateTime,
  LedgerOperation,
  PortfolioMode,
  PortfolioStatus,
  SandboxPortfolio,
} from '../../src/types/sandbox.js';
import {
  mapOperationRow,
  mapPortfolioRow,
  sortOperationRows,
  toRpcOperationPayload,
} from './mappers.js';
import type {
  AppendOperationsRpcResult,
  CreatePortfolioRpcResult,
  SandboxOperationRow,
  SandboxPortfolioRow,
} from './mappers.js';

export interface CreatePortfolioRpcInput {
  userId: string;
  creationKey: string;
  mode: PortfolioMode;
  brokerId: string;
  initialCapital: EUR;
  monthlyContribution: EUR;
  level?: string | null;
  simulatedMonth?: number | null;
  startedAt: IsoDateTime;
}

export interface AppendOperationsRpcInput {
  userId: string;
  portfolioId: string;
  operations: readonly LedgerOperation[];
}

export interface PortfolioRecord {
  portfolio: SandboxPortfolio;
  creationKey: string;
}

export interface UpdatePortfolioInput {
  userId: string;
  portfolioId: string;
  simulatedMonth?: number | null;
  status?: PortfolioStatus;
  stars?: CampaignStars | null;
  scoreSummary?: CampaignScoreResult | null;
  finishedAt?: IsoDateTime | null;
  /** Precondición atómica opcional sobre `status` (bloqueo optimista CAS, SBX-28). */
  expectedStatus?: PortfolioStatus;
  /** Precondición atómica opcional sobre `simulated_month` (bloqueo optimista CAS, SBX-28). */
  expectedSimulatedMonth?: number | null;
}

export interface SandboxStore {
  /** Valida el token Bearer contra Supabase Auth y devuelve el `userId` autenticado, o `null`. */
  verifyAccessToken(token: string): Promise<{ userId: string } | null>;
  /** Busca la cartera activa del usuario para el modo dado (p. ej. `sandbox`). */
  findActivePortfolio(userId: string, mode: PortfolioMode): Promise<PortfolioRecord | null>;
  /** Lista todas las carteras del usuario para un modo (p. ej. `campaign_history`), más recientes primero. */
  listPortfolios?(userId: string, mode: PortfolioMode): Promise<PortfolioRecord[]>;
  /** Busca una cartera del usuario por su `id`. */
  findPortfolioById(userId: string, portfolioId: string): Promise<PortfolioRecord | null>;
  /** Busca una cartera del usuario por su `creationKey` (idempotencia del alta). */
  findPortfolioByCreationKey(userId: string, creationKey: string): Promise<PortfolioRecord | null>;
  /** Lista las operaciones del libro de la cartera en orden cronológico determinista. */
  listOperations(userId: string, portfolioId: string): Promise<LedgerOperation[]>;
  /** Invoca la RPC `sandbox_create_portfolio` con rol de servicio. */
  createPortfolio(input: CreatePortfolioRpcInput): Promise<CreatePortfolioRpcResult>;
  /** Invoca la RPC `sandbox_append_operations` con rol de servicio y bloqueo `FOR UPDATE`. */
  appendOperations(input: AppendOperationsRpcInput): Promise<AppendOperationsRpcResult>;
  /** Actualiza campos de progreso o cierre de una cartera (`simulated_month`, `status`, `stars`, `score_summary`, `finished_at`). */
  updatePortfolio?(input: UpdatePortfolioInput): Promise<PortfolioRecord | null>;
}

export interface SupabaseSandboxEnv {
  url: string;
  serviceKey: string;
}

const PORTFOLIO_COLUMNS =
  'id, user_id, mode, broker_id, initial_capital, monthly_contribution, level, simulated_month, status, stars, score_summary, finished_at, creation_key, created_at, updated_at';

const OPERATION_COLUMNS =
  'id, portfolio_id, user_id, type, executed_at, idempotency_key, ticker, shares, price, amount, fee, withholding, net_amount, ex_date, created_at';

/** Crea el almacén real respaldado por Supabase Auth + PostgREST/RPC con `service_role`. */
export function createSupabaseSandboxStore(env: SupabaseSandboxEnv): SandboxStore {
  const admin = createClient(env.url, env.serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return {
    async verifyAccessToken(token: string): Promise<{ userId: string } | null> {
      const clean = token.trim();
      if (!clean) return null;
      const { data, error } = await admin.auth.getUser(clean);
      if (error || !data?.user?.id) return null;
      return { userId: data.user.id };
    },

    async findActivePortfolio(userId: string, mode: PortfolioMode): Promise<PortfolioRecord | null> {
      const { data, error } = await admin
        .from('sandbox_portfolios')
        .select(PORTFOLIO_COLUMNS)
        .eq('user_id', userId)
        .eq('mode', mode)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) {
        throw new Error(`No se pudo consultar la cartera activa: ${error.message}`);
      }
      const row = (data as SandboxPortfolioRow[] | null)?.[0];
      return row ? mapPortfolioRow(row) : null;
    },

    async listPortfolios(userId: string, mode: PortfolioMode): Promise<PortfolioRecord[]> {
      const { data, error } = await admin
        .from('sandbox_portfolios')
        .select(PORTFOLIO_COLUMNS)
        .eq('user_id', userId)
        .eq('mode', mode)
        .order('created_at', { ascending: false });

      if (error) {
        throw new Error(`No se pudieron listar las carteras del usuario: ${error.message}`);
      }
      return ((data ?? []) as SandboxPortfolioRow[]).map(mapPortfolioRow);
    },

    async findPortfolioById(userId: string, portfolioId: string): Promise<PortfolioRecord | null> {
      const { data, error } = await admin
        .from('sandbox_portfolios')
        .select(PORTFOLIO_COLUMNS)
        .eq('user_id', userId)
        .eq('id', portfolioId)
        .maybeSingle();

      if (error) {
        if ((error as { code?: string }).code === '22P02') return null;
        throw new Error(`No se pudo leer la cartera: ${error.message}`);
      }
      return data ? mapPortfolioRow(data as SandboxPortfolioRow) : null;
    },

    async findPortfolioByCreationKey(userId: string, creationKey: string): Promise<PortfolioRecord | null> {
      const { data, error } = await admin
        .from('sandbox_portfolios')
        .select(PORTFOLIO_COLUMNS)
        .eq('user_id', userId)
        .eq('creation_key', creationKey)
        .maybeSingle();

      if (error) {
        throw new Error(`No se pudo comprobar la clave de creación de la cartera: ${error.message}`);
      }
      return data ? mapPortfolioRow(data as SandboxPortfolioRow) : null;
    },

    async listOperations(userId: string, portfolioId: string): Promise<LedgerOperation[]> {
      const { data, error } = await admin
        .from('sandbox_operations')
        .select(OPERATION_COLUMNS)
        .eq('user_id', userId)
        .eq('portfolio_id', portfolioId)
        .order('executed_at', { ascending: true })
        .order('created_at', { ascending: true });

      if (error) {
        if ((error as { code?: string }).code === '22P02') return [];
        throw new Error(`No se pudieron leer las operaciones de la cartera: ${error.message}`);
      }
      const rows = sortOperationRows((data ?? []) as SandboxOperationRow[]);
      return rows.map(mapOperationRow);
    },

    async createPortfolio(input: CreatePortfolioRpcInput): Promise<CreatePortfolioRpcResult> {
      const { data, error } = await admin.rpc('sandbox_create_portfolio', {
        p_user_id: input.userId,
        p_creation_key: input.creationKey,
        p_mode: input.mode,
        p_broker_id: input.brokerId,
        p_initial_capital: input.initialCapital,
        p_monthly_contribution: input.monthlyContribution,
        p_level: input.level ?? null,
        p_simulated_month: input.simulatedMonth ?? null,
        p_started_at: input.startedAt,
      });

      if (error || !data || typeof data !== 'object') {
        throw new Error(`Error al crear la cartera en base de datos: ${error?.message ?? 'respuesta vacía'}`);
      }
      return data as CreatePortfolioRpcResult;
    },

    async appendOperations(input: AppendOperationsRpcInput): Promise<AppendOperationsRpcResult> {
      const payload = input.operations.map(toRpcOperationPayload);
      const { data, error } = await admin.rpc('sandbox_append_operations', {
        p_portfolio_id: input.portfolioId,
        p_user_id: input.userId,
        p_operations: payload,
      });

      if (error || !data || typeof data !== 'object') {
        throw new Error(`Error al registrar la operación en base de datos: ${error?.message ?? 'respuesta vacía'}`);
      }
      return data as AppendOperationsRpcResult;
    },

    async updatePortfolio(input: UpdatePortfolioInput): Promise<PortfolioRecord | null> {
      const patch: Record<string, unknown> = {};
      if (input.simulatedMonth !== undefined) patch.simulated_month = input.simulatedMonth;
      if (input.status !== undefined) patch.status = input.status;
      if (input.stars !== undefined) patch.stars = input.stars;
      if (input.scoreSummary !== undefined) patch.score_summary = input.scoreSummary;
      if (input.finishedAt !== undefined) patch.finished_at = input.finishedAt;

      if (Object.keys(patch).length === 0) {
        return this.findPortfolioById(input.userId, input.portfolioId);
      }

      let query = admin
        .from('sandbox_portfolios')
        .update(patch)
        .eq('user_id', input.userId)
        .eq('id', input.portfolioId);

      if (input.expectedStatus !== undefined) {
        query = query.eq('status', input.expectedStatus);
      }
      if (input.expectedSimulatedMonth !== undefined) {
        query =
          input.expectedSimulatedMonth === null
            ? query.is('simulated_month', null)
            : query.eq('simulated_month', input.expectedSimulatedMonth);
      }

      const { data, error } = await query.select(PORTFOLIO_COLUMNS).maybeSingle();

      if (error) {
        if ((error as { code?: string }).code === '22P02') return null;
        throw new Error(`No se pudo actualizar la cartera: ${error.message}`);
      }
      return data ? mapPortfolioRow(data as SandboxPortfolioRow) : null;
    },
  };
}
