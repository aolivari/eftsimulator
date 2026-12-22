import { supabase } from '../../../shared/lib';
import type {
  BuySandboxEtfInput,
  CreateSandboxPortfolioInput,
  ResetSandboxPortfolioInput,
  SandboxApiErrorBody,
  SandboxClientErrorCode,
  SandboxComparisonResponse,
  SandboxCreateResponse,
  SandboxErrorCode,
  SandboxOrderResponse,
  SandboxQuoteResponse,
  SandboxResetResponse,
  SandboxStateResponse,
  SellSandboxEtfInput,
} from '../types';

const SANDBOX_ENDPOINT = '/api/sandbox';

const ERROR_MESSAGES: Record<SandboxErrorCode, string> = {
  method_not_allowed: 'Método no permitido para esta operación del simulador.',
  server_misconfigured: 'El servidor del simulador no está configurado todavía.',
  unauthorized: 'Tu sesión ha caducado o no es válida. Inicia sesión de nuevo.',
  invalid_json: 'Los datos enviados no tienen un formato válido.',
  invalid_action: 'La acción solicitada al simulador no es válida.',
  invalid_broker: 'Selecciona un bróker válido antes de crear la cartera.',
  invalid_creation_key: 'No se pudo validar la clave de envío. Vuelve a intentarlo.',
  invalid_idempotency_key: 'No se pudo validar la clave de la orden. Vuelve a intentarlo.',
  invalid_order: 'Revisa los datos de la orden antes de enviarla.',
  invalid_amount: 'El importe indicado no es válido.',
  invalid_shares: 'El número de participaciones indicado no es válido.',
  invalid_portfolio: 'Los datos de la cartera no son válidos.',
  invalid_operation: 'La operación solicitada no se puede aplicar al libro de la cartera.',
  insufficient_cash: 'No hay suficiente efectivo ficticio disponible en la cartera.',
  insufficient_shares: 'No tienes participaciones suficientes de ese ETF para vender.',
  unknown_ticker: 'El ETF seleccionado no pertenece al catálogo del simulador.',
  invalid_currency: 'El ETF solo puede cotizar en euros (EUR) dentro del simulador.',
  price_unavailable: 'No hay cotización disponible en este momento para ese ETF. Inténtalo de nuevo en unos instantes.',
  portfolio_not_found: 'No tienes una cartera activa en el simulador.',
  portfolio_not_active: 'La cartera está cerrada o archivada y no admite nuevas operaciones.',
  active_portfolio_exists: 'Ya tienes una cartera activa en el simulador.',
  duplicate: 'Esta operación ya se había registrado anteriormente.',
  corrupted_ledger: 'El libro de operaciones de la cartera presenta una inconsistencia.',
  internal_error: 'Error interno en el servidor del simulador. Inténtalo de nuevo.',
};

export class SandboxServiceError extends Error {
  readonly code: SandboxClientErrorCode;
  readonly status?: number;

  constructor(code: SandboxClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'SandboxServiceError';
    this.code = code;
    this.status = status;
  }
}

export function translateSandboxError(
  code: SandboxErrorCode | undefined,
  serverReason?: string,
  status?: number,
): string {
  const cleanReason = typeof serverReason === 'string' ? serverReason.trim() : '';
  if (cleanReason) return cleanReason;
  if (code && code in ERROR_MESSAGES) return ERROR_MESSAGES[code];
  if (status === 401) return ERROR_MESSAGES.unauthorized;
  if (status === 409) return ERROR_MESSAGES.active_portfolio_exists;
  if (status === 502) return ERROR_MESSAGES.price_unavailable;
  return 'No se pudo completar la petición al simulador. Inténtalo de nuevo.';
}

async function getAccessToken(): Promise<string> {
  if (!supabase) {
    throw new SandboxServiceError(
      'server_misconfigured',
      'Las cuentas no están configuradas en este entorno.',
    );
  }
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new SandboxServiceError(
      'unauthorized',
      'Inicia sesión para acceder al simulador con dinero ficticio.',
      401,
    );
  }
  return token;
}

function isErrorBody(body: unknown): body is SandboxApiErrorBody {
  return (
    typeof body === 'object' &&
    body !== null &&
    'ok' in body &&
    (body as { ok?: unknown }).ok === false
  );
}

async function requestSandbox<T>(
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
    throw new SandboxServiceError(
      'network_error',
      'No se pudo conectar con el servidor del simulador. Comprueba tu conexión e inténtalo de nuevo.',
    );
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new SandboxServiceError(
      'invalid_response',
      translateSandboxError(undefined, undefined, response.status),
      response.status,
    );
  }

  if (!response.ok || isErrorBody(parsed)) {
    const errBody = isErrorBody(parsed) ? parsed : undefined;
    const code = errBody?.code ?? 'internal_error';
    const message = translateSandboxError(errBody?.code, errBody?.reason ?? errBody?.error, response.status);
    throw new SandboxServiceError(code, message, response.status);
  }

  if (typeof parsed !== 'object' || parsed === null || (parsed as { ok?: unknown }).ok !== true) {
    throw new SandboxServiceError(
      'invalid_response',
      'La respuesta del servidor del simulador no tiene el formato esperado.',
      response.status,
    );
  }

  return parsed as T;
}

/** Obtiene el estado actual de la cartera activa del usuario (o `portfolio: null` si no tiene). */
export async function getSandboxState(): Promise<SandboxStateResponse> {
  return requestSandbox<SandboxStateResponse>(`${SANDBOX_ENDPOINT}?action=state`, {
    method: 'GET',
  });
}

/** Crea de forma idempotente la cartera sandbox del usuario con dinero ficticio. */
export async function createSandboxPortfolio(
  input: CreateSandboxPortfolioInput,
): Promise<SandboxCreateResponse> {
  return requestSandbox<SandboxCreateResponse>(SANDBOX_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'create',
      brokerId: input.brokerId,
      initialCapital: input.initialCapital,
      monthlyContribution: input.monthlyContribution ?? 0,
      creationKey: input.creationKey,
    },
  });
}

/** Envía una orden manual de compra al servidor (precio y comisión fijados en servidor). */
export async function buySandboxEtf(
  input: BuySandboxEtfInput,
): Promise<SandboxOrderResponse> {
  return requestSandbox<SandboxOrderResponse>(SANDBOX_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'buy',
      ticker: input.ticker,
      ...(input.shares !== undefined ? { shares: input.shares } : {}),
      ...(input.budget !== undefined ? { budget: input.budget } : {}),
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/** Envía una orden manual de venta al servidor (consumo FIFO y comisión fijados en servidor). */
export async function sellSandboxEtf(
  input: SellSandboxEtfInput,
): Promise<SandboxOrderResponse> {
  return requestSandbox<SandboxOrderResponse>(SANDBOX_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'sell',
      ticker: input.ticker,
      ...(input.shares !== undefined ? { shares: input.shares } : {}),
      ...(input.sellAll ? { sellAll: true } : {}),
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/** Consulta cotizaciones actuales en EUR del catálogo cerrado del simulador. */
export async function getSandboxQuotes(tickers: string[]): Promise<SandboxQuoteResponse> {
  const normalized = Array.from(
    new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)),
  );
  if (normalized.length === 0) {
    throw new SandboxServiceError('unknown_ticker', 'Indica al menos un ETF para consultar su precio.');
  }
  const query = encodeURIComponent(normalized.join(','));
  return requestSandbox<SandboxQuoteResponse>(`${SANDBOX_ENDPOINT}?action=quote&tickers=${query}`, {
    method: 'GET',
  });
}

/** Obtiene la serie diaria comparativa de tu cartera frente al plan automático en VWCE (SBX-16). */
export async function getSandboxComparison(): Promise<SandboxComparisonResponse> {
  return requestSandbox<SandboxComparisonResponse>(`${SANDBOX_ENDPOINT}?action=comparison`, {
    method: 'GET',
  });
}

/** Archiva la cartera sandbox activa (sin borrar su histórico) para empezar una nueva (SBX-17). */
export async function resetSandboxPortfolio(
  input?: ResetSandboxPortfolioInput,
): Promise<SandboxResetResponse> {
  return requestSandbox<SandboxResetResponse>(SANDBOX_ENDPOINT, {
    method: 'POST',
    body: {
      action: 'reset',
      ...(input?.portfolioId ? { portfolioId: input.portfolioId } : {}),
    },
  });
}

export const sandboxService = {
  getSandboxState,
  createSandboxPortfolio,
  buySandboxEtf,
  sellSandboxEtf,
  getSandboxQuotes,
  getSandboxComparison,
  resetSandboxPortfolio,
};
