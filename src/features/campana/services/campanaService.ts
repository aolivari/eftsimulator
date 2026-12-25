import { supabase } from '../../../shared/lib';
import type {
  CampaignAdvanceResponseBody,
  CampaignLevelsResponseBody,
  CampaignOrderResponseBody,
  CampaignStartResponseBody,
  CampaignStateResponseBody,
  LiveChallengeAbandonResponseBody,
  LiveChallengeOrderResponseBody,
  LiveChallengeStartResponseBody,
  LiveChallengeStateResponseBody,
  LiveChallengesResponseBody,
} from '../../../types';
import type {
  AdvanceCampaignMonthInput,
  CampaignApiErrorBody,
  CampaignClientErrorCode,
  CampaignErrorCode,
  CampaignOrderInput,
  LiveChallengeOrderInput,
  LiveChallengeQuoteResponseBody,
  StartCampaignLevelInput,
  StartLiveChallengeInput,
} from '../types';

const CAMPAIGN_ENDPOINT = '/api/sandbox';

const ERROR_MESSAGES: Record<CampaignErrorCode, string> = {
  method_not_allowed: 'Método no permitido para esta operación de campaña.',
  server_misconfigured: 'El servidor de la campaña no está configurado todavía.',
  unauthorized: 'Tu sesión ha caducado o no es válida. Inicia sesión de nuevo.',
  invalid_json: 'Los datos enviados no tienen un formato válido.',
  invalid_action: 'La acción solicitada en la campaña no es válida.',
  invalid_broker: 'Selecciona un bróker válido para iniciar este nivel.',
  invalid_creation_key: 'No se pudo validar la clave de inicio de la partida. Vuelve a intentarlo.',
  invalid_idempotency_key: 'No se pudo validar la clave de la orden. Vuelve a intentarlo.',
  invalid_level: 'El nivel histórico seleccionado no existe.',
  invalid_advance: 'El avance de meses solicitado no es válido; no se puede retroceder.',
  invalid_order: 'Revisa los datos de la orden antes de enviarla.',
  invalid_amount: 'El importe indicado no es válido.',
  invalid_shares: 'El número de participaciones indicado no es válido.',
  invalid_portfolio: 'Los datos de la partida no son válidos.',
  invalid_operation: 'La operación solicitada no se puede aplicar a esta partida.',
  insufficient_cash: 'No hay suficiente efectivo ficticio disponible en esta partida.',
  insufficient_shares: 'No tienes participaciones suficientes de ese activo para vender.',
  unknown_ticker: 'El instrumento o clase de activo seleccionada no está disponible en el simulador.',
  invalid_currency: 'El instrumento seleccionado no cotiza en euros (EUR).',
  price_unavailable: 'No se pudo obtener la cotización actual en EUR. Inténtalo de nuevo.',
  level_locked:
    'Este nivel todavía está bloqueado. Completa el nivel anterior con al menos 1 estrella para desbloquearlo.',
  portfolio_not_found: 'No se encontró la partida o el reto solicitado.',
  portfolio_not_active: 'La partida ya ha finalizado o está archivada y no admite cambios.',
  active_portfolio_exists:
    'Tienes una partida en curso. Confirma que quieres archivarla antes de empezar otra.',
  active_challenge_exists:
    'Ya tienes un reto en vivo activo de este tipo. Ábrelo o abandónalo antes de empezar otro.',
  challenge_finished:
    'Este reto en vivo ya ha finalizado o está archivado y no admite operaciones.',
  duplicate: 'Esta operación ya se había registrado anteriormente.',
  corrupted_ledger: 'El libro de operaciones de la partida presenta una inconsistencia.',
  internal_error: 'Error interno en el servidor de la campaña. Inténtalo de nuevo.',
};

export class CampanaServiceError extends Error {
  readonly code: CampaignClientErrorCode;
  readonly status?: number;

  constructor(code: CampaignClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'CampanaServiceError';
    this.code = code;
    this.status = status;
  }
}

export function translateCampanaError(
  code: CampaignErrorCode | undefined,
  serverReason?: string,
  status?: number,
): string {
  const cleanReason = typeof serverReason === 'string' ? serverReason.trim() : '';
  if (cleanReason) return cleanReason;
  if (code && code in ERROR_MESSAGES) return ERROR_MESSAGES[code];
  if (status === 401) return ERROR_MESSAGES.unauthorized;
  if (status === 403) return ERROR_MESSAGES.level_locked;
  if (status === 404) return ERROR_MESSAGES.portfolio_not_found;
  if (status === 409) return ERROR_MESSAGES.portfolio_not_active;
  return 'No se pudo completar la petición de campaña. Inténtalo de nuevo.';
}

async function getAccessToken(): Promise<string> {
  if (!supabase) {
    throw new CampanaServiceError(
      'server_misconfigured',
      'Las cuentas no están configuradas en este entorno.',
    );
  }
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new CampanaServiceError(
      'unauthorized',
      'Inicia sesión para jugar los niveles de la campaña con dinero ficticio.',
      401,
    );
  }
  return token;
}

function isErrorBody(body: unknown): body is CampaignApiErrorBody {
  return (
    typeof body === 'object' &&
    body !== null &&
    'ok' in body &&
    (body as { ok?: unknown }).ok === false
  );
}

async function requestCampana<T>(
  url: string,
  init: { method: 'GET' | 'POST'; body?: unknown },
): Promise<T> {
  const token = await getAccessToken();

  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new CampanaServiceError(
      'network_error',
      'No se pudo conectar con el servidor de la campaña. Comprueba tu conexión e inténtalo de nuevo.',
    );
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new CampanaServiceError(
      'invalid_response',
      translateCampanaError(undefined, undefined, response.status),
      response.status,
    );
  }

  if (!response.ok || isErrorBody(parsed)) {
    const errBody = isErrorBody(parsed) ? parsed : undefined;
    const code = errBody?.code ?? 'internal_error';
    const message = translateCampanaError(
      errBody?.code,
      errBody?.reason ?? errBody?.error,
      response.status,
    );
    throw new CampanaServiceError(code, message, response.status);
  }

  if (typeof parsed !== 'object' || parsed === null || (parsed as { ok?: unknown }).ok !== true) {
    throw new CampanaServiceError(
      'invalid_response',
      'La respuesta del servidor de campaña no tiene el formato esperado.',
      response.status,
    );
  }

  return parsed as T;
}

/** Obtiene los 5 niveles públicos, el progreso secuencial, las mejores estrellas y la partida en curso. */
export async function getCampaignLevels(): Promise<CampaignLevelsResponseBody> {
  return requestCampana<CampaignLevelsResponseBody>(`${CAMPAIGN_ENDPOINT}?action=campaign_levels`, {
    method: 'GET',
  });
}

/** Inicia una partida en un nivel desbloqueado con 10.000 € iniciales y 300 €/mes ficticios. */
export async function startCampaignLevel(
  input: StartCampaignLevelInput,
): Promise<CampaignStartResponseBody> {
  return requestCampana<CampaignStartResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'campaign_start',
      levelId: input.levelId,
      ...(input.brokerId ? { brokerId: input.brokerId } : {}),
      creationKey: input.creationKey,
      ...(input.confirmArchive ? { confirmArchive: true } : {}),
    },
  });
}

/** Obtiene la instantánea de una partida concreta o de la partida activa de la máquina del tiempo. */
export async function getCampaignState(portfolioId?: string): Promise<CampaignStateResponseBody> {
  const query = portfolioId
    ? `${CAMPAIGN_ENDPOINT}?action=campaign_state&portfolioId=${encodeURIComponent(portfolioId)}`
    : `${CAMPAIGN_ENDPOINT}?action=campaign_state`;
  return requestCampana<CampaignStateResponseBody>(query, {
    method: 'GET',
  });
}

/** Registra una compra en el mes simulado actual al precio base 100 fijado por el servidor. */
export async function buyCampaignAsset(
  input: CampaignOrderInput,
): Promise<CampaignOrderResponseBody> {
  return requestCampana<CampaignOrderResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'campaign_buy',
      portfolioId: input.portfolioId,
      ...(input.ticker ? { ticker: input.ticker } : {}),
      ...(input.assetClass ? { assetClass: input.assetClass } : {}),
      ...(input.shares !== undefined ? { shares: input.shares } : {}),
      ...(input.budget !== undefined ? { budget: input.budget } : {}),
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/** Registra una venta en el mes simulado actual al precio base 100 fijado por el servidor. */
export async function sellCampaignAsset(
  input: CampaignOrderInput,
): Promise<CampaignOrderResponseBody> {
  return requestCampana<CampaignOrderResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'campaign_sell',
      portfolioId: input.portfolioId,
      ...(input.ticker ? { ticker: input.ticker } : {}),
      ...(input.assetClass ? { assetClass: input.assetClass } : {}),
      ...(input.shares !== undefined ? { shares: input.shares } : {}),
      ...(input.sellAll ? { sellAll: true } : {}),
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/** Avanza 1 o 3 meses hacia delante o cierra la partida al alcanzar el último mes. */
export async function advanceCampaignMonth(
  input: AdvanceCampaignMonthInput,
): Promise<CampaignAdvanceResponseBody> {
  return requestCampana<CampaignAdvanceResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'campaign_advance',
      portfolioId: input.portfolioId,
      ...(input.months !== undefined ? { months: input.months } : {}),
      ...(input.finish !== undefined ? { finish: input.finish } : {}),
    },
  });
}

/** Obtiene los 3 retos en vivo, sus mejores estrellas y los retos actualmente abiertos (SBX-25). */
export async function getLiveChallenges(): Promise<LiveChallengesResponseBody> {
  return requestCampana<LiveChallengesResponseBody>(`${CAMPAIGN_ENDPOINT}?action=live_challenges`, {
    method: 'GET',
  });
}

/** Inicia un reto en vivo (`live_2w`, `live_1m` o `live_3m`) con 10.000 € iniciales ficticios. */
export async function startLiveChallenge(
  input: StartLiveChallengeInput,
): Promise<LiveChallengeStartResponseBody> {
  return requestCampana<LiveChallengeStartResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'live_start',
      challengeId: input.challengeId,
      ...(input.brokerId ? { brokerId: input.brokerId } : {}),
      creationKey: input.creationKey,
    },
  });
}

/** Obtiene el estado actual de un reto en vivo y lo cierra si ha vencido su fecha límite (`endsAt`). */
export async function getLiveChallengeState(
  portfolioId: string,
): Promise<LiveChallengeStateResponseBody> {
  return requestCampana<LiveChallengeStateResponseBody>(
    `${CAMPAIGN_ENDPOINT}?action=live_state&portfolioId=${encodeURIComponent(portfolioId)}`,
    { method: 'GET' },
  );
}

/** Ejecuta una compra en EUR dentro de un reto en vivo activo al precio fijado por el servidor. */
export async function buyLiveChallengeAsset(
  input: LiveChallengeOrderInput,
): Promise<LiveChallengeOrderResponseBody> {
  return requestCampana<LiveChallengeOrderResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'live_buy',
      portfolioId: input.portfolioId,
      ticker: input.ticker,
      ...(input.shares !== undefined ? { shares: input.shares } : {}),
      ...(input.budget !== undefined ? { budget: input.budget } : {}),
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/** Ejecuta una venta en EUR dentro de un reto en vivo activo al precio fijado por el servidor. */
export async function sellLiveChallengeAsset(
  input: LiveChallengeOrderInput,
): Promise<LiveChallengeOrderResponseBody> {
  return requestCampana<LiveChallengeOrderResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'live_sell',
      portfolioId: input.portfolioId,
      ticker: input.ticker,
      ...(input.shares !== undefined ? { shares: input.shares } : {}),
      ...(input.sellAll ? { sellAll: true } : {}),
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/** Archiva un reto en vivo activo para permitir iniciar una nueva edición del mismo tipo. */
export async function abandonLiveChallenge(
  portfolioId: string,
): Promise<LiveChallengeAbandonResponseBody> {
  return requestCampana<LiveChallengeAbandonResponseBody>(CAMPAIGN_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'live_abandon',
      portfolioId,
    },
  });
}

/** Consulta cotizaciones actuales en EUR del catálogo cerrado mediante `action=quote`. */
export async function getLiveChallengeQuotes(
  tickers: readonly string[],
): Promise<LiveChallengeQuoteResponseBody> {
  const cleaned = Array.from(
    new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)),
  );
  if (cleaned.length === 0) {
    return { ok: true, quotes: {} };
  }
  return requestCampana<LiveChallengeQuoteResponseBody>(
    `${CAMPAIGN_ENDPOINT}?action=quote&tickers=${encodeURIComponent(cleaned.join(','))}`,
    { method: 'GET' },
  );
}

export const campanaService = {
  getCampaignLevels,
  startCampaignLevel,
  getCampaignState,
  buyCampaignAsset,
  sellCampaignAsset,
  advanceCampaignMonth,
  getLiveChallenges,
  startLiveChallenge,
  getLiveChallengeState,
  buyLiveChallengeAsset,
  sellLiveChallengeAsset,
  abandonLiveChallenge,
  getLiveChallengeQuotes,
};
