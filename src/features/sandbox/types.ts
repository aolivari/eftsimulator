import type { ReactNode } from 'react';
import type {
  BuyOperation,
  EUR,
  IsoDateTime,
  LedgerOperation,
  LedgerState,
  SandboxComparisonPoint,
  SandboxComparisonSummary,
  SandboxPortfolio,
  SellOperation,
  Shares,
  TaxEstimate,
} from '../../types';

/** Acciones soportadas por el endpoint único `/api/sandbox`. */
export type SandboxAction =
  | 'create'
  | 'state'
  | 'get'
  | 'buy'
  | 'sell'
  | 'quote'
  | 'comparison'
  | 'history'
  | 'reset'
  | 'archive';

/** Códigos de error devueltos por `/api/sandbox` (contrato SBX-10). */
export type SandboxErrorCode =
  | 'method_not_allowed'
  | 'server_misconfigured'
  | 'unauthorized'
  | 'invalid_json'
  | 'invalid_action'
  | 'invalid_broker'
  | 'invalid_creation_key'
  | 'invalid_idempotency_key'
  | 'invalid_order'
  | 'invalid_amount'
  | 'invalid_shares'
  | 'invalid_portfolio'
  | 'invalid_operation'
  | 'insufficient_cash'
  | 'insufficient_shares'
  | 'unknown_ticker'
  | 'invalid_currency'
  | 'price_unavailable'
  | 'portfolio_not_found'
  | 'portfolio_not_active'
  | 'active_portfolio_exists'
  | 'duplicate'
  | 'corrupted_ledger'
  | 'internal_error';

export type SandboxClientErrorCode = SandboxErrorCode | 'network_error' | 'invalid_response';

export interface SandboxApiErrorBody {
  ok: false;
  code: SandboxErrorCode;
  error: string;
  reason: string;
}

/** Cotización validada en EUR fijada por el servidor para un ETF del catálogo cerrado. */
export interface SandboxMarketQuote {
  ticker: string;
  yahooSymbol: string;
  price: EUR;
  currency: 'EUR';
  priceAsOf: IsoDateTime;
  marketState: string;
  isMarketOpen: boolean;
  exchange: string | null;
}

/** Resumen de movimientos vencidos aplicados automáticamente al abrir la cartera (SBX-11). */
export interface AccrualSummary {
  appliedCount: number;
  warnings: string[];
}

/** Valoración a mercado en EUR del estado actual de la cartera. */
export interface PortfolioValuationSnapshot {
  positionsValue: EUR;
  totalValue: EUR;
  netValue: EUR;
  missingPrices: string[];
  quotes: Record<string, SandboxMarketQuote>;
  quoteErrors: Record<string, string>;
  asOf: IsoDateTime;
}

/** Snapshot completo de una cartera activa devuelto por `/api/sandbox`. */
export interface ActivePortfolioSnapshot {
  portfolio: SandboxPortfolio;
  operations: LedgerOperation[];
  state: LedgerState;
  valuation: PortfolioValuationSnapshot;
  taxes: TaxEstimate;
  taxNote: string;
  accrual: AccrualSummary;
}

/** Snapshot vacío cuando el usuario autenticado aún no tiene cartera activa en el sandbox. */
export interface EmptyPortfolioSnapshot {
  portfolio: null;
  operations: [];
  state: null;
  valuation: null;
  taxes: null;
  taxNote: string;
  accrual: null;
}

export type SandboxStateResponse =
  | ({ ok: true } & ActivePortfolioSnapshot)
  | ({ ok: true } & EmptyPortfolioSnapshot);

export interface SandboxCreateResponse extends ActivePortfolioSnapshot {
  ok: true;
  /** `true` si se creó en esta petición; `false` si ya existía con esa `creationKey`. */
  created: boolean;
}

export interface SandboxOrderResponse extends ActivePortfolioSnapshot {
  ok: true;
  /** `true` si la `idempotencyKey` ya estaba registrada y no se duplicó la orden. */
  duplicate: boolean;
  operation: BuyOperation | SellOperation;
  priceInfo: SandboxMarketQuote;
}

export interface SandboxQuoteResponse {
  ok: true;
  quotes: Record<string, SandboxMarketQuote>;
}

export type { SandboxComparisonPoint, SandboxComparisonSummary };

/** Serie diaria y métricas comparativas frente al plan automático en VWCE (SBX-16). */
export interface SandboxComparisonResponse {
  ok: true;
  points: SandboxComparisonPoint[];
  summary: SandboxComparisonSummary;
}

export interface SandboxBenchmarkChartProps {
  /** Clave de recarga cuando cambian las operaciones o la valoración de la cartera. */
  refreshKey?: string;
  /** Datos precargados opcionales para vistas o pruebas sin petición HTTP. */
  initialData?: SandboxComparisonResponse | null;
}

export interface CreateSandboxPortfolioInput {
  brokerId: string;
  initialCapital: EUR;
  monthlyContribution?: EUR;
  creationKey: string;
}

export interface BuySandboxEtfInput {
  ticker: string;
  shares?: Shares;
  budget?: EUR;
  idempotencyKey: string;
}

export interface SellSandboxEtfInput {
  ticker: string;
  shares?: Shares;
  sellAll?: boolean;
  idempotencyKey: string;
}

/** Pestañas internas del área de sandbox una vez creada la cartera. */
export type SandboxSectionId = 'portfolio' | 'market' | 'history';

/** Contrato común para los paneles internos que conectan SBX-13, SBX-14, SBX-15, SBX-16 y SBX-17. */
export interface SandboxPanelProps {
  snapshot: ActivePortfolioSnapshot;
  onSnapshotChange: (next: ActivePortfolioSnapshot) => void;
  onReload: () => Promise<void>;
  onNavigateSection: (section: SandboxSectionId) => void;
}

export interface SandboxPortfolioPanelProps extends SandboxPanelProps {
  /** Hueco opcional para insertar la gráfica comparativa frente al plan automático (SBX-16). */
  chartSlot?: ReactNode;
}

export interface SandboxGuestInviteProps {
  /** Si se omite, el propio componente gestiona la apertura de `AuthModal`. */
  onOpenAuth?: () => void;
}

export interface ResetSandboxPortfolioInput {
  portfolioId?: string;
}

export interface SandboxResetResponse extends EmptyPortfolioSnapshot {
  ok: true;
  archivedPortfolioId: string | null;
}

export interface SandboxResetModalProps {
  isOpen: boolean;
  portfolioId: string;
  brokerName: string;
  onClose: () => void;
  onResetComplete: (response: SandboxResetResponse) => void;
}

export interface SandboxCreateFormProps {
  onCreated: (snapshot: ActivePortfolioSnapshot) => void;
}

export interface SandboxViewProps {
  initialSection?: SandboxSectionId;
  /** Permite delegar la apertura del modal de acceso a un controlador superior (p. ej. en SBX-18). */
  onOpenAuth?: () => void;
  /** Puntos de extensión opcionales para conectar paneles externos o de prueba. */
  renderPortfolioPanel?: (props: SandboxPanelProps) => ReactNode;
  renderMarketPanel?: (props: SandboxPanelProps) => ReactNode;
  renderHistoryPanel?: (props: SandboxPanelProps) => ReactNode;
  renderHeaderActions?: (props: SandboxPanelProps) => ReactNode;
}
