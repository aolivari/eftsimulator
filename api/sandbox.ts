import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createYahooDailyHistoryProvider } from './_sandbox/history.js';
import {
  createYahooCorporateEventsProvider,
  createYahooQuoteProvider,
} from './_sandbox/quotes.js';
import { handleSandboxRequest } from './_sandbox/service.js';
import type { SandboxApiErrorBody, SandboxServiceDeps } from './_sandbox/service.js';
import { createSupabaseSandboxStore } from './_sandbox/store.js';

const MAX_BODY_BYTES = 64 * 1024;

type BodyParseResult =
  | { ok: true; body: unknown }
  | { ok: false; status: number; payload: SandboxApiErrorBody };

function jsonParseError(reason: string, status = 400): BodyParseResult {
  return {
    ok: false,
    status,
    payload: { ok: false, code: 'invalid_json', error: reason, reason },
  };
}

/**
 * Lee y parsea el cuerpo JSON tanto en Vercel (`req.body` pre-parseado) como en el dev server
 * de Vite (`vite.config.ts`, donde `req` es un `IncomingMessage` crudo sin `req.body`).
 */
export async function readRequestJsonBody(req: VercelRequest): Promise<BodyParseResult> {
  // Vercel ya procesa el JSON antes de llegar aquí, así que el límite se comprueba también con la
  // cabecera Content-Length (tamaño declarado), no solo contando los bytes del cuerpo.
  const declaredLength = Number(req.headers?.['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonParseError('El cuerpo de la petición supera el tamaño máximo permitido (64 KB).', 413);
  }
  const existing = (req as { body?: unknown }).body;
  if (existing !== undefined) {
    if (existing === null || existing === '') {
      return { ok: true, body: {} };
    }
    if (Buffer.isBuffer(existing) || typeof existing === 'string') {
      const byteLen = Buffer.isBuffer(existing) ? existing.byteLength : Buffer.byteLength(existing, 'utf8');
      if (byteLen > MAX_BODY_BYTES) {
        return jsonParseError('El cuerpo de la petición supera el tamaño máximo permitido (64 KB).', 413);
      }
      const text = Buffer.isBuffer(existing) ? existing.toString('utf8') : existing;
      if (text.trim() === '') return { ok: true, body: {} };
      try {
        return { ok: true, body: JSON.parse(text) };
      } catch {
        return jsonParseError('El cuerpo de la petición no es un JSON válido.');
      }
    }
    return { ok: true, body: existing };
  }

  if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
    return { ok: true, body: {} };
  }

  if (typeof (req as AsyncIterable<unknown>)[Symbol.asyncIterator] !== 'function') {
    return { ok: true, body: {} };
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer | string | Uint8Array>) {
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : typeof chunk === 'string'
        ? Buffer.from(chunk, 'utf8')
        : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      return jsonParseError('El cuerpo de la petición supera el tamaño máximo permitido (64 KB).', 413);
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) {
    return { ok: true, body: {} };
  }

  const rawText = Buffer.concat(chunks).toString('utf8').trim();
  if (!rawText) {
    return { ok: true, body: {} };
  }

  try {
    return { ok: true, body: JSON.parse(rawText) };
  } catch {
    return jsonParseError('El cuerpo de la petición no es un JSON válido.');
  }
}

function resolveDefaultDeps(): SandboxServiceDeps {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const store = url && serviceKey ? createSupabaseSandboxStore({ url, serviceKey }) : null;
  return {
    store,
    quotes: createYahooQuoteProvider(),
    events: createYahooCorporateEventsProvider(),
    history: createYahooDailyHistoryProvider(),
  };
}

/** Construye el handler HTTP de `/api/sandbox` (permite inyectar dependencias en tests). */
export function createSandboxHandler(depsFactory: () => SandboxServiceDeps = resolveDefaultDeps) {
  return async function sandboxHandler(req: VercelRequest, res: VercelResponse): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

    if (req.method === 'OPTIONS') {
      res.status(200).end();
      return;
    }

    const parsedBody = await readRequestJsonBody(req);
    if (!parsedBody.ok) {
      res.status(parsedBody.status).json(parsedBody.payload);
      return;
    }

    const authHeader =
      typeof req.headers?.authorization === 'string' ? req.headers.authorization : undefined;

    const result = await handleSandboxRequest(
      {
        method: req.method ?? 'GET',
        authorizationHeader: authHeader,
        query: (req.query ?? {}) as Record<string, string | string[] | undefined>,
        body: parsedBody.body,
      },
      depsFactory(),
    );

    if (result.headers) {
      for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
      }
    }

    res.status(result.status).json(result.body);
  };
}

/**
 * Único endpoint serverless del simulador con dinero ficticio (`/api/sandbox`).
 *
 * Enruta por parámetro `action` (en query string o cuerpo JSON):
 * - `create` (POST): crea la cartera `sandbox` activa del usuario autenticado.
 * - `state` / `get` (GET o POST): devuelve cartera, operaciones, estado derivado, valoración en EUR e impuestos estimados.
 * - `buy` (POST): ejecuta compra al precio actual de Yahoo Finance en EUR con comisión del bróker.
 * - `sell` (POST): ejecuta venta parcial o total al precio actual de Yahoo Finance en EUR con comisión del bróker.
 * - `quote` (GET o POST): consulta cotizaciones verificadas en EUR para tickers del catálogo cerrado.
 * - `comparison` / `history` (GET o POST): reconstruye la serie diaria de la cartera frente al plan automático en VWCE.
 * - `reset` / `archive` (POST): archiva la cartera `sandbox` activa sin borrar sus operaciones para empezar de cero.
 * - `campaign_levels` (GET o POST): lista los 5 niveles de la campaña con progreso y partida activa.
 * - `campaign_start` (POST): inicia una nueva partida de la máquina del tiempo (10.000 € + 300 €/mes).
 * - `campaign_state` (GET o POST): devuelve la instantánea de la partida (oculta futuro y fechas si sigue activa).
 * - `campaign_buy` / `campaign_sell` (POST): compra o venta en el mes simulado con precios base 100.
 * - `campaign_advance` (POST): avanza 1 o 3 meses (aportación de 300 € y custodia trimestral) o finaliza en el último mes.
 * - `live_challenges` (GET o POST): lista los 3 retos en vivo (`live_2w`, `live_1m`, `live_3m`), retos activos con días restantes y mejores estrellas.
 * - `live_start` (POST): inicia un reto en vivo con 10.000 € iniciales (`monthlyContribution = 0`), máximo uno activo por tipo.
 * - `live_state` (GET o POST): estado actual en vivo o evaluación automática congelada en `endsAt` si ya venció el plazo.
 * - `live_buy` / `live_sell` (POST): opera ETFs de `SANDBOX_CATALOG` en EUR mientras `now < endsAt` (`409 challenge_finished` tras el fin).
 * - `live_abandon` / `live_archive` (POST): archiva un reto en vivo activo.
 */
export default createSandboxHandler();
