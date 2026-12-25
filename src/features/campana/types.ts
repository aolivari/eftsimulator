import type { ReactNode } from 'react';
import type {
  AssetClass,
  CampaignFinishedResult,
  CampaignHistoryLevelId,
  CampaignLevelsResponseBody,
  CampaignLiveChallengeId,
  CampaignStateSnapshot,
  EUR,
  LiveChallengeMarketQuote,
  Shares,
} from '../../types';

/** Pestañas internas del área de campaña (SBX-22 máquina del tiempo + SBX-26 retos en vivo). */
export type CampaignTabMode = 'history' | 'live';

/** Pantallas internas de la máquina del tiempo dentro de CampanaView. */
export type CampaignViewScreen = 'map' | 'play' | 'result';

/** Pantallas internas de los retos en vivo dentro de CampanaLivePanel (SBX-26). */
export type LiveChallengeViewScreen = 'list' | 'active' | 'finished';

/** Acciones HTTP de campaña y retos en vivo en `/api/sandbox`. */
export type CampaignAction =
  | 'campaign_levels'
  | 'campaign_start'
  | 'campaign_state'
  | 'campaign_buy'
  | 'campaign_sell'
  | 'campaign_advance'
  | 'live_challenges'
  | 'live_start'
  | 'live_state'
  | 'live_buy'
  | 'live_sell'
  | 'live_abandon'
  | 'live_archive'
  | 'quote';

/** Códigos de error devueltos por `/api/sandbox` para campaña y retos en vivo (SBX-21 / SBX-25). */
export type CampaignErrorCode =
  | 'method_not_allowed'
  | 'server_misconfigured'
  | 'unauthorized'
  | 'invalid_json'
  | 'invalid_action'
  | 'invalid_broker'
  | 'invalid_creation_key'
  | 'invalid_idempotency_key'
  | 'invalid_level'
  | 'invalid_advance'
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
  | 'level_locked'
  | 'portfolio_not_found'
  | 'portfolio_not_active'
  | 'active_portfolio_exists'
  | 'active_challenge_exists'
  | 'challenge_finished'
  | 'duplicate'
  | 'corrupted_ledger'
  | 'internal_error';

export type CampaignClientErrorCode = CampaignErrorCode | 'network_error' | 'invalid_response';

export interface CampaignApiErrorBody {
  ok: false;
  code: CampaignErrorCode;
  error: string;
  reason: string;
}

export interface StartCampaignLevelInput {
  levelId: CampaignHistoryLevelId | string;
  brokerId?: string;
  creationKey: string;
  /** El usuario confirmó que se archive su partida en curso; sin esto el servidor responde 409. */
  confirmArchive?: boolean;
}

export interface CampaignOrderInput {
  portfolioId: string;
  ticker?: string;
  assetClass?: AssetClass;
  shares?: Shares;
  budget?: EUR;
  sellAll?: boolean;
  idempotencyKey: string;
}

export interface AdvanceCampaignMonthInput {
  portfolioId: string;
  months?: 1 | 3;
  finish?: boolean;
}

export interface StartLiveChallengeInput {
  challengeId: CampaignLiveChallengeId | string;
  brokerId?: string;
  creationKey: string;
}

export interface LiveChallengeOrderInput {
  portfolioId: string;
  ticker: string;
  shares?: Shares;
  budget?: EUR;
  sellAll?: boolean;
  idempotencyKey: string;
}

export interface LiveChallengeQuoteResponseBody {
  ok: true;
  quotes: Record<string, LiveChallengeMarketQuote>;
}

export interface CampanaGuestInviteProps {
  /** Permite delegar la apertura del modal de acceso a un controlador superior. */
  onOpenAuth?: () => void;
  /** Enlace opcional para abrir la calculadora sin necesidad de cuenta. */
  onOpenCalculator?: () => void;
}

export interface CampanaLevelMapProps {
  levelsData: CampaignLevelsResponseBody;
  selectedBrokerId: string;
  onSelectBrokerId: (brokerId: string) => void;
  startingLevelId: string | null;
  continuingPortfolioId: string | null;
  actionError: string | null;
  onStartLevel: (levelId: CampaignHistoryLevelId) => void;
  onContinueGame: (portfolioId: string) => void;
  onReload: () => Promise<void>;
  reloading?: boolean;
  availableResultLevelIds?: ReadonlySet<CampaignHistoryLevelId>;
  onViewResult?: (levelId: CampaignHistoryLevelId) => void;
}

/** Contrato de extensión para la pantalla completa de partida (SBX-23). */
export interface CampanaPlayProps {
  snapshot: CampaignStateSnapshot;
  onSnapshotChange: (next: CampaignStateSnapshot) => void;
  onReload: () => Promise<void>;
  onBackToMap: () => void;
  onFinished: (snapshot: CampaignStateSnapshot) => void;
}

/** Contrato de extensión para la pantalla de resultado revelado (SBX-24). */
export interface CampanaResultProps {
  snapshot: CampaignStateSnapshot;
  result: CampaignFinishedResult;
  onBackToMap: () => void;
  onReplayLevel: (levelId: CampaignHistoryLevelId, brokerId: string) => void;
  replaying?: boolean;
  nextLevel?: {
    levelId: CampaignHistoryLevelId;
    publicTitle: string;
  } | null;
  onNextLevel?: (levelId: CampaignHistoryLevelId, brokerId: string) => void;
  startingNextLevel?: boolean;
}

/** Contrato de extensión para la pestaña de retos en vivo (SBX-26). */
export interface CampanaLivePanelProps {
  onBackToHistory: () => void;
  onOpenAuth?: () => void;
  onOpenCalculator?: () => void;
}

export interface CampanaViewProps {
  initialMode?: CampaignTabMode;
  onOpenAuth?: () => void;
  onOpenCalculator?: () => void;
  /** Punto de enganche de SBX-23 para la pantalla interactiva de partida. */
  renderPlayView?: (props: CampanaPlayProps) => ReactNode;
  /** Punto de enganche de SBX-24 para el cierre con contexto histórico revelado. */
  renderResultView?: (props: CampanaResultProps) => ReactNode;
  /** Punto de enganche de SBX-26 para la interfaz de retos en vivo. */
  renderLivePanel?: (props: CampanaLivePanelProps) => ReactNode;
}
