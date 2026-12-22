-- ════════════════════════════════════════════════════════════════════════
-- ETF Simulator · Esquema Supabase
-- Ejecutar completo en: Supabase Dashboard → SQL Editor → New query → Run
-- Es idempotente: se puede volver a ejecutar sin romper nada.
-- ════════════════════════════════════════════════════════════════════════

-- ─── 1. Perfiles de usuario ─────────────────────────────────────────────
-- Una fila por usuario de auth.users, creada automáticamente al registrarse.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─── 2. Planes guardados por usuario ────────────────────────────────────
-- params: SimulationParams (capital, aportación, años...)
-- etfs:   ETFAsset[] con pesos inicial/recurrente
create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null check (char_length(name) between 1 and 120),
  params jsonb not null,
  etfs jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists plans_user_idx on public.plans (user_id, updated_at desc);

alter table public.plans enable row level security;

drop policy if exists "plans_select_own" on public.plans;
create policy "plans_select_own" on public.plans
  for select using (auth.uid() = user_id);

drop policy if exists "plans_insert_own" on public.plans;
create policy "plans_insert_own" on public.plans
  for insert with check (auth.uid() = user_id);

drop policy if exists "plans_update_own" on public.plans;
create policy "plans_update_own" on public.plans
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "plans_delete_own" on public.plans;
create policy "plans_delete_own" on public.plans
  for delete using (auth.uid() = user_id);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists plans_touch_updated_at on public.plans;
create trigger plans_touch_updated_at
  before update on public.plans
  for each row execute function public.touch_updated_at();

-- ─── 3. Noticias (ingesta diaria con Tavily) ────────────────────────────
-- Solo metadatos: titular, URL, fecha y fuente. Nunca el texto del artículo.
-- Escribe únicamente /api/news/ingest con la clave de servicio (que se salta RLS).
create table if not exists public.news_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  url text not null,
  published_at timestamptz not null,
  source text not null,
  scope text not null check (scope in ('ticker', 'sector', 'macro')),
  tickers text[] not null default '{}',
  url_key text not null unique,   -- URL normalizada: deduplica entre ejecuciones
  title_key text not null,        -- titular normalizado
  fetched_at timestamptz not null default now()
);

create index if not exists news_items_published_idx on public.news_items (published_at desc);
create index if not exists news_items_title_key_idx on public.news_items (title_key);

alter table public.news_items enable row level security;

-- Las noticias son públicas: lectura abierta, sin políticas de escritura.
drop policy if exists "news_select_all" on public.news_items;
create policy "news_select_all" on public.news_items
  for select using (true);


-- ─── 4. Pipeline diario y digests por plan ──────────────────────────────
-- Reportes diarios de noticias agregadas y analizadas para cada composición de cartera.
-- Registro de ejecuciones, métricas de tokens, costes, créditos de Tavily y errores.
-- El digest nunca almacena datos personales de usuarios: solo tickers, pesos agregados y noticias públicas.

-- 4.1. Análisis estructurado de noticias por LLM (deduplicado entre planes)
create table if not exists public.news_analyses (
  id uuid primary key default gen_random_uuid(),
  news_item_id uuid references public.news_items (id) on delete set null,
  url_key text not null unique,
  summary text not null,
  effect text not null check (effect in ('positive', 'negative', 'neutral', 'uncertain')),
  effect_rationale text,
  affected_tickers text[] not null default '{}',
  es_educativo boolean not null default true,
  provider text not null,
  model text not null,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists news_analyses_created_idx on public.news_analyses (created_at desc);

alter table public.news_analyses enable row level security;

drop policy if exists "news_analyses_select_all" on public.news_analyses;
create policy "news_analyses_select_all" on public.news_analyses
  for select using (true);

-- 4.2. Reportes diarios (digests) por composición de cartera y fecha
-- Idempotencia: una única fila por combinación (composition_hash, date).
create table if not exists public.digests (
  id uuid primary key default gen_random_uuid(),
  composition_hash text not null,
  date date not null default current_date,
  composition jsonb not null,
  summary text not null,
  news jsonb not null default '[]'::jsonb,
  disclaimer text not null,
  generated_at timestamptz not null default now(),
  constraint digests_hash_date_unique unique (composition_hash, date)
);

create index if not exists digests_hash_date_idx on public.digests (composition_hash, date desc);

alter table public.digests enable row level security;

-- Los digests son públicos y agregados: lectura abierta para cualquier visitante,
-- sin políticas de escritura del lado cliente (solo escribe el servidor con clave de servicio).
drop policy if exists "digests_select_all" on public.digests;
create policy "digests_select_all" on public.digests
  for select using (true);

-- 4.3. Registro de auditoría y métricas de ejecución del pipeline
create table if not exists public.pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null default 'daily_news_pipeline',
  status text not null check (status in ('success', 'partial', 'error')),
  date date not null default current_date,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  duration_ms integer,
  tavily_credits integer not null default 0,
  tavily_queries integer not null default 0,
  articles_fetched integer not null default 0,
  articles_inserted integer not null default 0,
  articles_analyzed integer not null default 0,
  digests_generated integer not null default 0,
  llm_provider text,
  llm_model text,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists pipeline_runs_started_idx on public.pipeline_runs (started_at desc);

alter table public.pipeline_runs enable row level security;

drop policy if exists "pipeline_runs_select_all" on public.pipeline_runs;
create policy "pipeline_runs_select_all" on public.pipeline_runs
  for select using (true);


-- ─── 5. Simulador con dinero ficticio (épica simulador-sandbox, SBX-09) ───
-- Carteras y libro de operaciones del sandbox y de la campaña.
-- Contrato de tipos: src/types/sandbox.ts. Fuente de verdad: SOLO las operaciones;
-- el efectivo y las posiciones se derivan de ellas y no se guardan.
--
-- Seguridad:
--  - El navegador solo LEE sus filas (RLS). No hay políticas de escritura de cliente
--    y además se retiran los permisos de escritura a anon y authenticated.
--  - Escribe únicamente api/sandbox.ts con la clave de servicio, a través de las
--    funciones sandbox_create_portfolio y sandbox_append_operations, que solo puede
--    ejecutar service_role.
--  - Todo se borra en cascada al dar de baja la cuenta (api/delete-account.ts).

-- 5.1. Carteras. Un usuario puede tener varias (sandbox, partidas de campaña, archivadas).
create table if not exists public.sandbox_portfolios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  mode text not null check (mode in ('sandbox', 'campaign_history', 'campaign_live')),
  broker_id text not null check (char_length(broker_id) between 1 and 40),
  initial_capital numeric(14, 2) not null check (initial_capital >= 0),
  monthly_contribution numeric(14, 2) not null default 0 check (monthly_contribution >= 0),
  level text check (level is null or char_length(level) between 1 and 40),
  simulated_month integer check (simulated_month is null or simulated_month >= 1),
  status text not null default 'active' check (status in ('active', 'finished', 'archived')),
  -- Clave de idempotencia del alta: un doble clic en "Crear cartera" no crea dos.
  creation_key text not null check (char_length(creation_key) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sandbox_portfolios_id_user_unique unique (id, user_id),
  constraint sandbox_portfolios_creation_key_unique unique (user_id, creation_key),
  -- El nivel solo existe en la campaña; el mes simulado solo en la máquina del tiempo.
  constraint sandbox_portfolios_level_mode check (mode <> 'sandbox' or level is null),
  constraint sandbox_portfolios_month_mode check (mode = 'campaign_history' or simulated_month is null)
);

-- Columnas de cierre y puntuación para la campaña (SBX-21, idempotente).
alter table public.sandbox_portfolios
  add column if not exists stars smallint check (stars is null or (stars >= 0 and stars <= 3));
alter table public.sandbox_portfolios
  add column if not exists score_summary jsonb;
alter table public.sandbox_portfolios
  add column if not exists finished_at timestamptz;

create index if not exists sandbox_portfolios_user_idx
  on public.sandbox_portfolios (user_id, status, created_at desc);

-- Identificadores opacos de los niveles de la máquina del tiempo (SBX-28): el id del nivel viaja al
-- navegador durante la partida y antes era el año de la crisis ('2008', '2020'...), lo que revelaba el
-- periodo oculto. Migración idempotente de las filas antiguas; las estrellas y el progreso se conservan.
update public.sandbox_portfolios
   set level = case level
                 when '2008' then 'nivel_1'
                 when '2011' then 'nivel_2'
                 when '2013-2017' then 'nivel_3'
                 when '2020' then 'nivel_4'
                 when '2022' then 'nivel_5'
               end
 where mode = 'campaign_history'
   and level in ('2008', '2011', '2013-2017', '2020', '2022');

-- Saneamiento previo idempotente antes de crear los índices únicos parciales (SBX-28):
-- si existiera más de una cartera activa por (user_id, mode) en sandbox/campaign_history o por
-- (user_id, level) en campaign_live, conserva activa la más reciente y archiva las anteriores.
with ranked_single_active as (
  select id,
         row_number() over (
           partition by user_id, mode
           order by created_at desc, id desc
         ) as rn
    from public.sandbox_portfolios
   where status = 'active'
     and mode in ('sandbox', 'campaign_history')
)
update public.sandbox_portfolios p
   set status = 'archived'
  from ranked_single_active r
 where p.id = r.id
   and r.rn > 1;

with ranked_live_active as (
  select id,
         row_number() over (
           partition by user_id, level
           order by created_at desc, id desc
         ) as rn
    from public.sandbox_portfolios
   where status = 'active'
     and mode = 'campaign_live'
     and level is not null
)
update public.sandbox_portfolios p
   set status = 'archived'
  from ranked_live_active r
 where p.id = r.id
   and r.rn > 1;

-- Garantía a nivel de base de datos contra carreras de alta simultánea con distinta creation_key (SBX-28):
-- 1) Máximo una cartera activa por usuario en 'sandbox' y máximo una partida activa en 'campaign_history'.
create unique index if not exists sandbox_one_active_per_user_idx
  on public.sandbox_portfolios (user_id, mode)
  where status = 'active' and mode in ('sandbox', 'campaign_history');

-- 2) Máximo un reto en vivo activo de cada tipo (level = challengeId) por usuario.
create unique index if not exists sandbox_one_active_live_per_level_idx
  on public.sandbox_portfolios (user_id, level)
  where status = 'active' and mode = 'campaign_live';

alter table public.sandbox_portfolios enable row level security;

drop policy if exists "sandbox_portfolios_select_own" on public.sandbox_portfolios;
create policy "sandbox_portfolios_select_own" on public.sandbox_portfolios
  for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate on public.sandbox_portfolios from anon, authenticated;

drop trigger if exists sandbox_portfolios_touch_updated_at on public.sandbox_portfolios;
create trigger sandbox_portfolios_touch_updated_at
  before update on public.sandbox_portfolios
  for each row execute function public.touch_updated_at();

-- 5.2. Operaciones (libro). Inmutables: solo se añaden.
-- Columnas en snake_case equivalentes a LedgerOperation (src/types/sandbox.ts).
-- cash_delta y shares_delta se calculan solas: efectivo y participaciones salen de un sum().
create table if not exists public.sandbox_operations (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('deposit', 'buy', 'sell', 'fee', 'custody', 'dividend')),
  executed_at timestamptz not null,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  ticker text check (ticker is null or char_length(ticker) between 1 and 20),
  shares numeric(18, 4),
  price numeric(18, 4),
  amount numeric(14, 2) not null check (amount > 0),
  fee numeric(14, 2) not null default 0 check (fee >= 0),
  withholding numeric(5, 4),
  net_amount numeric(14, 2),
  ex_date timestamptz,
  cash_delta numeric(14, 2) generated always as (
    case type
      when 'deposit' then amount
      when 'buy' then -(amount + fee)
      when 'sell' then amount - fee
      when 'fee' then -amount
      when 'custody' then -amount
      when 'dividend' then net_amount
    end
  ) stored,
  shares_delta numeric(18, 4) generated always as (
    case type
      when 'buy' then shares
      when 'sell' then -shares
      else 0
    end
  ) stored,
  created_at timestamptz not null default now(),
  -- La operación pertenece a la cartera Y al mismo usuario que la cartera.
  constraint sandbox_operations_portfolio_fk foreign key (portfolio_id, user_id)
    references public.sandbox_portfolios (id, user_id) on delete cascade,
  constraint sandbox_operations_idempotency_unique unique (portfolio_id, idempotency_key),
  -- Campos obligatorios y prohibidos según el tipo.
  constraint sandbox_operations_shape check (
    (
      type in ('deposit', 'fee', 'custody')
      and ticker is null and shares is null and price is null and fee = 0
      and withholding is null and net_amount is null and ex_date is null
    ) or (
      type in ('buy', 'sell')
      and ticker is not null and shares > 0 and price > 0
      and withholding is null and net_amount is null and ex_date is null
    ) or (
      type = 'dividend'
      and ticker is not null and shares is null and price is null and fee = 0
      and withholding >= 0 and withholding < 1
      and net_amount > 0 and net_amount <= amount and ex_date is not null
    )
  )
);

create index if not exists sandbox_operations_portfolio_idx
  on public.sandbox_operations (portfolio_id, executed_at, created_at);
create index if not exists sandbox_operations_ticker_idx
  on public.sandbox_operations (portfolio_id, ticker) where ticker is not null;
create index if not exists sandbox_operations_user_idx
  on public.sandbox_operations (user_id);
-- Un mismo evento de dividendo (ticker + fecha ex) solo se cobra una vez por cartera.
create unique index if not exists sandbox_operations_dividend_event_unique
  on public.sandbox_operations (portfolio_id, ticker, ex_date) where type = 'dividend';

alter table public.sandbox_operations enable row level security;

drop policy if exists "sandbox_operations_select_own" on public.sandbox_operations;
create policy "sandbox_operations_select_own" on public.sandbox_operations
  for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate on public.sandbox_operations from anon, authenticated;

-- Inmutabilidad: ni siquiera la clave de servicio puede editar una operación.
-- (Borrar sí: lo hace la cascada al borrar la cartera o la cuenta.)
create or replace function public.sandbox_operations_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Las operaciones del sandbox son inmutables: solo se añaden'
    using errcode = 'P0001';
end;
$$;

drop trigger if exists sandbox_operations_no_update on public.sandbox_operations;
create trigger sandbox_operations_no_update
  before update on public.sandbox_operations
  for each row execute function public.sandbox_operations_immutable();

-- 5.3. Añadir operaciones de forma atómica.
-- p_operations: array JSON de LedgerOperation SIN id ni portfolioId (camelCase, como en
-- src/types/sandbox.ts): type, executedAt, idempotencyKey, ticker, shares, price, amount,
-- fee, withholding, netAmount, exDate. Se aplican en el orden del array.
--
-- Garantías:
--  - Bloquea la fila de la cartera (FOR UPDATE): dos peticiones simultáneas sobre la misma
--    cartera se ejecutan una detrás de otra y la segunda ve el saldo que dejó la primera.
--  - Tras cada operación, el efectivo y las participaciones del ticker no pueden quedar en
--    negativo. Si una falla, no se guarda NINGUNA del lote.
--  - Idempotencia: una clave ya registrada en la cartera no se vuelve a insertar; se
--    devuelve como duplicada y el resto del lote sigue.
--  - Importes con 2 decimales y participaciones/precios con 4 como máximo: si traen más,
--    se rechaza (no se redondea en silencio, para no crear ni destruir dinero).
--
-- Devuelve jsonb:
--  { ok: true, cash, inserted: [{ id, idempotencyKey }], duplicates: [idempotencyKey] }
--  { ok: false, code, reason, idempotencyKey }
--  code: portfolio_not_found | portfolio_not_active | invalid_operation | invalid_amount
--        | invalid_shares | insufficient_cash | insufficient_shares | duplicate
create or replace function public.sandbox_append_operations(
  p_portfolio_id uuid,
  p_user_id uuid,
  p_operations jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_portfolio public.sandbox_portfolios%rowtype;
  v_op jsonb;
  v_key text;
  v_type text;
  v_ticker text;
  v_shares numeric;
  v_price numeric;
  v_amount numeric;
  v_fee numeric;
  v_withholding numeric;
  v_net numeric;
  v_cash numeric;
  v_ticker_shares numeric;
  v_id uuid;
  v_cash_delta numeric;
  v_inserted jsonb := '[]'::jsonb;
  v_duplicates jsonb := '[]'::jsonb;
  v_code text;
  v_reason text;
begin
  if p_operations is null or jsonb_typeof(p_operations) <> 'array'
     or jsonb_array_length(p_operations) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_operation',
      'reason', 'No hay operaciones que registrar.', 'idempotencyKey', null);
  end if;

  -- Bloqueo de la cartera hasta el final de la transacción. Comprueba también el dueño.
  select * into v_portfolio
    from public.sandbox_portfolios
    where id = p_portfolio_id and user_id = p_user_id
    for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'portfolio_not_found',
      'reason', 'La cartera no existe o no es tuya.', 'idempotencyKey', null);
  end if;

  if v_portfolio.status <> 'active' then
    return jsonb_build_object('ok', false, 'code', 'portfolio_not_active',
      'reason', 'La cartera está cerrada y no admite operaciones.', 'idempotencyKey', null);
  end if;

  -- Subtransacción: si algo falla dentro, se deshace el lote entero.
  begin
    select coalesce(sum(cash_delta), 0) into v_cash
      from public.sandbox_operations
      where portfolio_id = p_portfolio_id;

    for v_op in select value from jsonb_array_elements(p_operations) loop
      v_key := v_op ->> 'idempotencyKey';
      v_type := v_op ->> 'type';

      if jsonb_typeof(v_op) <> 'object' or v_key is null or btrim(v_key) = '' then
        raise exception using errcode = 'P0001', message = 'invalid_operation',
          detail = 'Cada operación necesita una clave de idempotencia.';
      end if;

      -- Ya registrada: no se duplica.
      if exists (
        select 1 from public.sandbox_operations
        where portfolio_id = p_portfolio_id and idempotency_key = v_key
      ) then
        v_duplicates := v_duplicates || to_jsonb(v_key);
        continue;
      end if;

      if v_type is null or v_type not in ('deposit', 'buy', 'sell', 'fee', 'custody', 'dividend') then
        raise exception using errcode = 'P0001', message = 'invalid_operation',
          detail = 'Tipo de operación desconocido.';
      end if;

      v_ticker := nullif(btrim(v_op ->> 'ticker'), '');
      v_amount := (v_op ->> 'amount')::numeric;
      v_shares := (v_op ->> 'shares')::numeric;
      v_price := (v_op ->> 'price')::numeric;
      v_fee := coalesce((v_op ->> 'fee')::numeric, 0);
      v_withholding := (v_op ->> 'withholding')::numeric;
      v_net := (v_op ->> 'netAmount')::numeric;

      -- Importes: positivos y con 2 decimales como máximo.
      if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2)
         or v_fee < 0 or v_fee <> round(v_fee, 2)
         or (v_net is not null and (v_net <= 0 or v_net <> round(v_net, 2))) then
        raise exception using errcode = 'P0001', message = 'invalid_amount',
          detail = 'El importe debe ser positivo y tener como máximo 2 decimales.';
      end if;

      -- Participaciones y precio: positivos y con 4 decimales como máximo.
      if v_type in ('buy', 'sell') and (
        v_shares is null or v_shares <= 0 or v_shares <> round(v_shares, 4)
        or v_price is null or v_price <= 0 or v_price <> round(v_price, 4)
      ) then
        raise exception using errcode = 'P0001', message = 'invalid_shares',
          detail = 'Las participaciones y el precio deben ser positivos y tener como máximo 4 decimales.';
      end if;

      -- La forma por tipo (campos obligatorios y prohibidos) la valida sandbox_operations_shape.
      insert into public.sandbox_operations (
        portfolio_id, user_id, type, executed_at, idempotency_key,
        ticker, shares, price, amount, fee, withholding, net_amount, ex_date
      ) values (
        p_portfolio_id, p_user_id, v_type,
        coalesce((v_op ->> 'executedAt')::timestamptz, now()),
        v_key, v_ticker, v_shares, v_price, v_amount, v_fee, v_withholding, v_net,
        (v_op ->> 'exDate')::timestamptz
      )
      returning id, cash_delta into v_id, v_cash_delta;

      v_cash := v_cash + v_cash_delta;
      if v_cash < 0 then
        raise exception using errcode = 'P0001', message = 'insufficient_cash',
          detail = 'No hay efectivo suficiente para esta operación (comisión incluida).';
      end if;

      if v_type = 'sell' then
        select coalesce(sum(shares_delta), 0) into v_ticker_shares
          from public.sandbox_operations
          where portfolio_id = p_portfolio_id and ticker = v_ticker;
        if v_ticker_shares < 0 then
          raise exception using errcode = 'P0001', message = 'insufficient_shares',
            detail = 'No tienes tantas participaciones de este ETF.';
        end if;
      end if;

      v_inserted := v_inserted || jsonb_build_object('id', v_id, 'idempotencyKey', v_key);
    end loop;
  exception
    when raise_exception then
      get stacked diagnostics v_code = message_text, v_reason = pg_exception_detail;
      return jsonb_build_object('ok', false, 'code', v_code, 'reason', v_reason,
        'idempotencyKey', v_key);
    when check_violation or not_null_violation then
      return jsonb_build_object('ok', false, 'code', 'invalid_operation',
        'reason', 'La operación no tiene los campos que corresponden a su tipo.',
        'idempotencyKey', v_key);
    when unique_violation then
      -- La clave ya se filtró antes: solo puede ser el mismo evento de dividendo.
      return jsonb_build_object('ok', false, 'code', 'duplicate',
        'reason', 'Ese dividendo ya se cobró en esta cartera.', 'idempotencyKey', v_key);
    when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
         or numeric_value_out_of_range then
      return jsonb_build_object('ok', false, 'code', 'invalid_operation',
        'reason', 'La operación tiene un número o una fecha con formato no válido.',
        'idempotencyKey', v_key);
  end;

  return jsonb_build_object('ok', true, 'cash', v_cash,
    'inserted', v_inserted, 'duplicates', v_duplicates);
end;
$$;

-- 5.4. Crear una cartera con su ingreso inicial en la misma transacción.
-- El capital inicial se registra como operación deposit con clave 'initial-deposit' y
-- executedAt = p_started_at (en la máquina del tiempo, la fecha simulada).
-- Idempotente por (usuario, p_creation_key): repetir la llamada devuelve la misma cartera.
--
-- Devuelve jsonb:
--  { ok: true, portfolioId, created: boolean }
--  { ok: false, code: 'invalid_portfolio', reason }
create or replace function public.sandbox_create_portfolio(
  p_user_id uuid,
  p_creation_key text,
  p_mode text,
  p_broker_id text,
  p_initial_capital numeric,
  p_monthly_contribution numeric default 0,
  p_level text default null,
  p_simulated_month integer default null,
  p_started_at timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_initial_capital is null or p_initial_capital < 0
     or p_initial_capital <> round(p_initial_capital, 2)
     or p_monthly_contribution is null or p_monthly_contribution < 0
     or p_monthly_contribution <> round(p_monthly_contribution, 2) then
    return jsonb_build_object('ok', false, 'code', 'invalid_portfolio',
      'reason', 'El capital y la aportación deben ser cero o positivos, con 2 decimales como máximo.');
  end if;

  if p_mode in ('campaign_history', 'campaign_live')
     and (p_level is null or btrim(p_level) = '') then
    return jsonb_build_object('ok', false, 'code', 'invalid_portfolio',
      'reason', 'Las partidas y retos de campaña requieren indicar el nivel.');
  end if;

  if p_mode = 'campaign_history'
     and (p_simulated_month is null or p_simulated_month < 1) then
    return jsonb_build_object('ok', false, 'code', 'invalid_portfolio',
      'reason', 'La máquina del tiempo requiere un mes simulado inicial válido.');
  end if;

  -- Si ya existe (doble clic o reintento), se devuelve la misma.
  select id into v_id from public.sandbox_portfolios
    where user_id = p_user_id and creation_key = p_creation_key;
  if found then
    return jsonb_build_object('ok', true, 'portfolioId', v_id, 'created', false);
  end if;

  begin
    insert into public.sandbox_portfolios (
      user_id, creation_key, mode, broker_id, initial_capital, monthly_contribution,
      level, simulated_month
    ) values (
      p_user_id, p_creation_key, p_mode, p_broker_id, p_initial_capital, p_monthly_contribution,
      p_level, p_simulated_month
    )
    returning id into v_id;

    if p_initial_capital > 0 then
      insert into public.sandbox_operations (
        portfolio_id, user_id, type, executed_at, idempotency_key, amount
      ) values (
        v_id, p_user_id, 'deposit', coalesce(p_started_at, now()), 'initial-deposit', p_initial_capital
      );
    end if;
  exception
    when unique_violation then
      -- 1) Si otra petición con la MISMA creation_key ganó la carrera, se devuelve la suya (idempotencia).
      select id into v_id from public.sandbox_portfolios
        where user_id = p_user_id and creation_key = p_creation_key;
      if found then
        return jsonb_build_object('ok', true, 'portfolioId', v_id, 'created', false);
      end if;
      -- 2) Si fue OTRA creation_key, saltó el índice único parcial de cartera/reto activo (409 limpio).
      if p_mode = 'campaign_live' then
        return jsonb_build_object('ok', false, 'code', 'active_challenge_exists',
          'reason', 'Ya tienes un reto en vivo de este tipo activo.');
      end if;
      return jsonb_build_object('ok', false, 'code', 'active_portfolio_exists',
        'reason', 'Ya tienes una cartera activa en este modo.');
    when check_violation or not_null_violation or foreign_key_violation then
      return jsonb_build_object('ok', false, 'code', 'invalid_portfolio',
        'reason', 'Los datos de la cartera no son válidos.');
  end;

  return jsonb_build_object('ok', true, 'portfolioId', v_id, 'created', true);
end;
$$;

-- Solo el servidor (service_role) puede ejecutar las funciones de escritura.
revoke all on function public.sandbox_append_operations(uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.sandbox_append_operations(uuid, uuid, jsonb) to service_role;

revoke all on function public.sandbox_create_portfolio(
  uuid, text, text, text, numeric, numeric, text, integer, timestamptz
) from public, anon, authenticated;
grant execute on function public.sandbox_create_portfolio(
  uuid, text, text, text, numeric, numeric, text, integer, timestamptz
) to service_role;
