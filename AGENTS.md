# AGENTS.md — guía del proyecto para asistentes de IA

Léelo entero antes de cambiar código. Es la fuente de verdad sobre la arquitectura; [`README.md`](README.md) es el resumen para personas.

## En una frase
SPA en React + TypeScript (Vite) para inversores en España que simula planes de ahorro en ETFs. Tiene tres partes:

- **Sandbox** (portada): cartera con **dinero ficticio** y precios de mercado en EUR. Paga comisiones de bróker y custodia, cobra dividendos, muestra impuestos estimados y se compara con un plan automático de referencia (VWCE).
- **Campaña**: máquina del tiempo (5 niveles sobre episodios pasados, con fechas ocultas) y retos en vivo con precios actuales.
- **Calculadora** (sin registro): proyección del plan con rentabilidad fija, comparativa de brókers, **Monte Carlo sobre trimestres históricos reales** con prueba de estrés, ciclos, noticias diarias y casos de uso.

Sandbox y campaña requieren cuenta y guardan su estado en **Supabase**; los planes de la calculadora también se guardan ahí. Se despliega en **Vercel** (frontend + funciones `api/`).

- Épica del sandbox: [`docs/epicas/simulador-sandbox.md`](docs/epicas/simulador-sandbox.md). Es la fuente de verdad de reglas, contratos y estado; manda sobre las tarjetas de Trello.
- Idioma: **todo en español**, tanto la interfaz como los comentarios y los commits. Moneda en EUR, formato `es-ES`.
- Producción: <https://eftsimulator.vercel.app> · Rama principal: `master` · Vercel despliega al fusionar.

## Comandos
| Tarea | Comando |
|---|---|
| Instalar | `npm install` |
| Desarrollo (sirve también `api/`) | `npm run dev` → <http://localhost:5173> |
| Comprobar tipos | `npx tsc -b` (solo cubre `src/`) |
| Lint (arquitectura y calidad) | `npm run lint` (`eslint src`, incluye `eslint-plugin-boundaries`) |
| Comprobar tipos de `api/` | `npx tsc --noEmit --strict --skipLibCheck --module esnext --moduleResolution bundler --target es2022 --esModuleInterop --types node api/*.ts` |
| Build de producción | `npm run build` (ejecuta `tsc -b` y `vite build`) |
| Tests del libro, comisiones, impuestos y puntuación | `npm run test:sandbox` (`scripts/sandbox/sandbox.test.ts`) |
| Tests de los formularios y del cambio de cuenta | `npm run test:ui` (`scripts/ui/ui.test.ts`) |
| Tests de composición de ETF | `npm run test:holdings` (`scripts/holdings/holdings.test.ts`) |
| Tests del pipeline de noticias | `npm run test:pipeline` (`scripts/pipeline/pipeline.test.ts`) |
| Actualizar composición de ETF (usa red) | `npm run datos:composicion [-- ticker ...]` |
| Verificar catálogo del sandbox (usa red) | `node scripts/sandbox/verificar-catalogo.mjs` |
| Avisar por Telegram | `npm run ai:telegram -- "Mensaje"` |

Las suites `test:*` usan `node --test`, sin navegador: cubren motores, reglas de servidor y la lógica de los formularios y del cambio de cuenta, pero no pintan la interfaz. Para verificar la UI usa `npm run lint`, `npx tsc -b`, `npm run build` y abre la web en el navegador. Si cambias `api/`, ejecuta también la comprobación de tipos de `api/`.

## Arquitectura (feature-first + `shared/ui`)

```
src/
  main.tsx, App.tsx          Entrada. App envuelve todo en <AuthProvider>.
  app/
    ETFSimulator.tsx         Composición raíz: navegación (9 pestañas, la inicial es `sandbox`), estado global (params, etfs, ciclos) y ensamblaje de features.
    index.ts                 Punto de entrada de app.
  features/                  Módulos de negocio (1 feature por pestaña, más cuentas). Cada uno expone SOLO index.ts.
    sandbox/                 Pestaña Sandbox: SandboxView (invitación sin sesión o cartera activa), SandboxCreateForm, SandboxPortfolioPanel, SandboxMarketPanel, SandboxHistoryPanel, SandboxBenchmarkChart, SandboxResetModal y sandboxService.
    campana/                 Pestaña Campaña: CampanaView, CampanaLevelMap, CampanaArchiveModal, CampanaPlayPanel y CampanaResultPanel (máquina del tiempo), CampanaLivePanel (retos en vivo), campanaService.
    simulacion/              Pestaña Resumen: SimulacionView, HeroLedger, HeroScenarioChart, InputControls, MetricsCards, PortfolioSnapshot y useMonthlyHistory. MonteCarloPanel se pinta en la pestaña Riesgo y crisis.
    cartera/                 Pestaña Cartera de ETFs: CarteraView, PortfolioAllocation, FamousPortfoliosSelector, PortfolioShieldCard (escudo defensivo, ver `docs/epicas/escudo-defensivo.md`) y portfolioService.
    proyeccion-anual/        Pestaña Año a año: ProyeccionAnualView.
    ciclos/                  Pestaña Riesgo y crisis: CiclosView, CycleSimulator, CycleTimelineModal y ProtectedComparisonPanel.
    brokers/                 Pestaña Brókers: BrokersView.
    noticias/                Pestaña Noticias: NoticiasView, DigestSummaryCard, NewsItemCard, LegalDisclaimer; digestService (`/api/digest`) y useDigests.
    casos-uso/               Pestaña Casos y valor: CasosUsoView, BusinessCaseSelector, CaseDetailCard, InteractiveSavingsCalculator, StorytellingSection, ValuePropositionComparison.
    cuentas/                 Transversal: AuthProvider, useAuth, AuthModal, AccountBar, plansService y accountService (baja de cuenta).
    holdings/                Reservado para la UI de composición de ETF. Hoy solo exporta `index.ts` vacío; los datos viven en `src/data/holdings/`.
  shared/
    ui/                      Componentes reutilizables (atoms, molecules, compound, organisms)
      atoms/                 Button, Input, BufferedNumberInput, Badge
      molecules/             FormField, HelpTooltip, GlossaryPanel
      compound/              ViewTemplate (Root/Header/Section/Grid/Footer), Card (Root/Header/Body), Tabs (Root/List/Trigger/Panel, Side*; abre cada pestaña por su principio, y `useOpenFromTop` hace lo mismo con las pantallas de dentro), Modal (Root/Title/Actions)
      organisms/             GrowthChart (gráfica principal compartida entre vistas), SandboxOrderTicket (orden de compra/venta compartida por sandbox y campaña)
      hooks/                 useDebouncedValue, useInView
      index.ts               ÚNICO punto de entrada de la UI compartida
    lib/                     Clientes configurados (supabase.ts, marketData.ts) e index.ts
    utils/                   Funciones puras genéricas (formatCurrency, formatPercent, formatDateShort, parseNumberInput, clampNumberInput, parseOrderAmount) y cambio de cuenta (accountScopeKey, createRequestGuard)
  engine/                    Lógica pura, sin React. Aquí van los cálculos.
    simulation.ts            runSimulation(): proyección trimestral con rentabilidad fija para CADA bróker.
    monteCarlo.ts            runMonteCarlo(): bootstrap de trimestres históricos + estrés.
    cycleSimulator.ts        Backtest de la cartera dentro de un ciclo y de la línea temporal plurianual.
    portfolioShield.ts       Clasificación de la cartera por rol (ofensivo, colchón, efectivo) del escudo defensivo.
    businessCases.ts         Modelo económico de los casos de uso (pestaña Casos y valor).
    digest.ts                Composición y hash de cartera para los reportes de noticias.
    sandbox/                 Motor del sandbox y de la campaña, puro y sin Supabase:
      ledger.ts              Libro de operaciones: deriva efectivo y posiciones; rechaza lo inválido (`deriveLedgerState`, `appendOperation`, `valuePositions`).
      orders.ts              Cotizaciones de compra y venta a partir de precio y comisión (`quoteBrokerBuy`, `quoteBrokerSell`) y detección de reintentos (`isSameManualOrder`).
      fees.ts                Comisiones del bróker en compras, ventas y custodia trimestral.
      taxes.ts               Impuesto estimado sobre plusvalías con lotes FIFO.
      dividends.ts           Cobro de dividendos (retención del 19 %) una sola vez por evento, también si la posición ya se vendió.
      contributions.ts       Aportaciones mensuales vencidas.
      accrual.ts             Devengo al abrir: aportaciones, custodia y dividendos hasta hoy.
      benchmark.ts           Plan automático de referencia en VWCE con los mismos ingresos.
      metrics.ts             Rentabilidad ponderada por tiempo, peor caída y costes acumulados.
      scoring.ts             Estrellas de los niveles y de los retos en vivo.
    news/                    Pipeline de noticias: queries, filtros, dedupe, análisis y síntesis de digests (`pipelineRunner.ts`).
  data/                      Datos estáticos curados a mano.
    etfList.ts               POPULAR_ETFS: ETFs por defecto (TER, rentabilidad esperada, condiciones por bróker).
    brokers.ts               BROKER_CONFIGS: reglas de comisión y custodia de cada bróker.
    historicalCycles.ts      HISTORICAL_CYCLES: crisis y expansiones con factores acumulados por clase de activo.
    famousPortfolios.ts      Carteras modelo (Bogle, Buffett, core-satellite).
    multiYearTimelinePresets.ts  Plantillas de la línea temporal de ciclos.
    sandboxCatalog.ts        Catálogo cerrado del sandbox: ETF UCITS cotizados en EUR, sin apalancados ni inversos.
    businessCasesData.ts     Datos de los casos de uso.
    holdings/                Composición verificada de los ETF (`composiciones.json`, regenerado con `npm run datos:composicion`), parsers, validación y tolerancia frente al emisor.
  types/index.ts             TODOS los tipos compartidos (ETFAsset, SimulationParams, MonteCarloResult, SavedPlan...). Reexporta `sandbox.ts` (libro, campañas, retos).
  types/sandbox.ts           Contrato del libro de operaciones, carteras, niveles y respuestas de `/api/sandbox`.
  types/holdings.ts          Tipos de la composición de ETF (posiciones, sectores, países).
api/                         Funciones serverless de Vercel (Node). Una por archivo = un endpoint. Los archivos y carpetas con prefijo `_` son módulos auxiliares que importan los endpoints.
  search.ts                  GET ?q=        Búsqueda de ETFs en Yahoo Finance.
  etf.ts                     GET ?ticker=   Ficha del ETF: precio, TER, rentabilidades anuales.
  quotes.ts                  GET ?tickers=  Cotizaciones en vivo y tendencia (SMA200).
  history.ts                 GET ?items=VWCE:global_equity,...  Rentabilidades mensuales para el Monte Carlo.
  plan.ts                    GET ?profile=  Carteras preset con datos en vivo. Ningún componente la usa.
  sandbox.ts                 GET/POST       Único endpoint del sandbox y de la campaña. El parámetro `action` (`?action=` o en el cuerpo) elige la operación: create, state, get, buy, sell, quote, comparison, history, reset, archive, campaign_* y live_*. Identifica al usuario por su token, fija el precio en el servidor y escribe solo vía RPC con clave de servicio.
  _sandbox/                  Servicio del sandbox: service.ts (validación y acciones), store.ts (Supabase con service_role), accrual.ts (devengo), quotes.ts y history.ts (Yahoo), mappers.ts.
  _campaign/                 Campaña: levels.ts (5 niveles y estrellas), timeMachine.ts, liveChallenges.ts y series.json (series mensuales fijas en EUR, SBX-19).
  delete-account.ts          POST: baja de cuenta. Borra el usuario y, en cascada, sus planes y carteras.
  digest.ts                  GET: reporte diario de noticias por composición de cartera (lee tablas públicas).
  news/ingest.ts             GET/POST con `CRON_SECRET`: ingesta de titulares con Tavily. No está en `vercel.json` (ver trampas).
  news/pipeline.ts           Cron diario (06:00 UTC): análisis con LLM y digests por composición. Auxiliares: _store.ts, _pipelineStore.ts, _tavily.ts.
supabase/schema.sql          Tablas, RLS, triggers y funciones SQL. Idempotente: se puede volver a ejecutar. Secciones: 1-2 perfiles y planes, 3 noticias, 4 pipeline y digests, 5 sandbox.
scripts/                     Herramientas de desarrollo que no van en el bundle: sandbox/ (generar-series, verificar-catálogo, tests), holdings/ (actualizar composición, tests), pipeline/ (tests), ui/ (tests), prueba-modelos/ (comparativa de LLM), ai-runner/ (daemon de IA, Telegram, Trello).
vite.config.ts               Plugin que emula las funciones de api/ en `npm run dev` (ver trampas).
```

### Patrón de Vistas y `ViewTemplate` (1 Pestaña = 1 Feature)
Cada una de las **9 pestañas** de la aplicación corresponde a una carpeta en `src/features/` y exporta su propia vista completa (`*View`), ensamblada usando el compound component [`ViewTemplate`](src/shared/ui/compound/ViewTemplate.tsx). El orden es el de la barra lateral; la pestaña inicial es **Sandbox** (`activeTab` = `'sandbox'`):

| Pestaña en la UI (`TabId`) | Feature (`src/features/`) | Vista exportada | Contenido principal |
|---|---|---|---|
| *Sandbox* (`sandbox`) | `sandbox/` | `SandboxView` | Sin sesión: invitación (`SandboxGuestInvite`). Con sesión: alta de cartera (`SandboxCreateForm`) o cartera activa con valor, posiciones, costes e impuestos estimados (`SandboxPortfolioPanel`), mercado y órdenes (`SandboxMarketPanel`), historial y gráfica frente al plan automático |
| *Campaña* (`campana`) | `campana/` | `CampanaView` | Máquina del tiempo (mapa de niveles, partida y resultado) y retos en vivo. Sin sesión, invitación (`CampanaGuestInvite`) |
| *Resumen* (`overview`) | `simulacion/` | `SimulacionView` | `MetricsCards` (tarjeta negra con la curva del plan), `GrowthChart`, `InputControls`, `PortfolioSnapshot` y "Siguientes preguntas" |
| *Cartera de ETFs* (`allocation`) | `cartera/` | `CarteraView` | `FamousPortfoliosSelector`, `PortfolioAllocation`, `PortfolioShieldCard` y búsqueda/cotizaciones (`portfolioService`) |
| *Año a año* (`annual`) | `proyeccion-anual/` | `ProyeccionAnualView` | Tabla anualizada del efecto bola de nieve |
| *Riesgo y crisis* (`cycles`) | `simulacion/` (`MonteCarloPanel`) + `ciclos/` | `CiclosView` | `MonteCarloPanel` primero; después `CycleSimulator`, `GrowthChart` y `CycleTimelineModal` |
| *Brókers* (`brokers`) | `brokers/` | `BrokersView` | Ranking de brókers por comisiones de compra, custodia y capital neto |
| *Noticias* (`news`) | `noticias/` | `NoticiasView` | Reportes diarios por composición de cartera, con fuentes y aviso legal |
| *Casos y valor* (`cases`) | `casos-uso/` | `CasosUsoView` | Casos de uso, calculadora de ahorro y comparativa de propuesta de valor |
| *(Barra superior transversal)* | `cuentas/` | `AccountBar`, `AuthProvider` | Login/registro (`AuthModal`), sesión (`useAuth`), CRUD de planes en Supabase (`plansService`) y baja de cuenta. Si no hay variables `VITE_SUPABASE_*` en local, `AccountBar` devuelve `null` |

En escritorio, la navegación es la barra lateral (`Tabs.SideList`). En móvil y tableta, la barra inferior muestra las principales y el menú "Más" da acceso a las herramientas de calculadora secundarias.

Estructura del compound component `ViewTemplate` (`src/shared/ui/compound/ViewTemplate.tsx`):
- `ViewTemplate.Root`: contenedor raíz de la vista (`id`, espaciado vertical y animación de entrada).
- `ViewTemplate.Header`: cabecera reutilizable (`icon`, `title`, `description`, `badge`, `actions`, `variant="card" | "inline"`).
- `ViewTemplate.Section`: sección de contenido dentro de la vista (`variant="plain" | "card"`).
- `ViewTemplate.Grid`: rejilla responsive (`cols={2 | 3 | 4}`).
- `ViewTemplate.Footer`: pie de sección/tarjeta para conclusiones o notas.

En [`src/app/ETFSimulator.tsx`](src/app/ETFSimulator.tsx), la navegación usa `<Tabs.Root>`, `<Tabs.SideList>`/`<Tabs.SideTrigger>` (escritorio) y `<Tabs.Trigger>` (móvil), y cada `<Tabs.Panel>` renderiza directamente la vista de su feature (`<SandboxView />`, `<CampanaView />`, `<SimulacionView />`, `<CarteraView />`, `<ProyeccionAnualView />`, `<CiclosView />`, `<BrokersView />`, `<NoticiasView />`, `<CasosUsoView />`).

### Reglas de `shared/ui`
1. **Reutilizable entre vistas.** Contiene átomos (`Button`, `Input`, `BufferedNumberInput`, `Badge`), moléculas (`FormField`), compound components (`ViewTemplate`, `Tabs`, `Card`, `Modal`) y organismos compartidos entre múltiples pestañas (`GrowthChart`).
2. **Sin dependencias hacia `features/` ni `app/`.** Los features importan de `shared/ui`; nunca al revés (validado por `eslint-plugin-boundaries`).
3. **Un solo punto de entrada.** Se importa siempre desde `shared/ui`, nunca desde rutas internas de otro componente.
4. **Compound solo cuando hay estructura o estado compartido** entre las partes (`ViewTemplate`, `Tabs`, `Modal`, `Card`). No usar compound para piezas simples: un átomo basta.
5. **Props tipadas y sin estilos de página.** Estilos con la paleta de la sección Sistema visual; el componente no fija márgenes externos que dependan de dónde se coloque.

### Reglas de `features/`
1. Un feature **no importa** los internos de otro feature. Solo se expone e importa a través de su `index.ts`.
2. Cada feature de pestaña construye su `*View` usando `ViewTemplate` y sus componentes internos.
3. La lógica de cálculo va en `engine/` (pura). El feature la consume; no la reimplementa en componentes.
4. Los tipos compartidos entre features van en `src/types/index.ts`; los propios de cada vista/feature, en su `types.ts`.
5. Antes de crear un componente reutilizable, comprobar si ya existe en `shared/ui`.
6. Las piezas que comparten sandbox y campaña (`SandboxOrderTicket`, `GlossaryPanel`, `HelpTooltip`) viven en `shared/ui`. Ninguna de esas dos features importa al otro.

## Flujo de datos
1. `ETFSimulator` guarda `params: SimulationParams` y `etfs: ETFAsset[]`. Al cambiar la cartera, `annualReturn` se recalcula como la media de `expectedReturn` ponderada por `recurringWeight`.
2. `effectiveParams` convierte la aportación a base **trimestral** y añade `selectedEtfs`.
3. `runSimulation(effectiveParams)` → un `BrokerResult` por bróker. El "mejor bróker" es el de mayor saldo final, y es el que usan el hero, las métricas y el Monte Carlo.
4. `MonteCarloPanel` pide `/api/history` para los ETFs activos y ejecuta `runMonteCarlo` en el navegador: el caso base, el estresado y 3 variantes para la tabla de cuándo llega la crisis. Es determinista (semilla fija).
5. `AccountBar` lee y escribe la tabla `plans` con el cliente de Supabase del navegador. La seguridad la da RLS: cada usuario solo ve sus filas.
6. **Sandbox (manda el servidor)**: `sandboxService` llama a `/api/sandbox` con el token de sesión. El servidor identifica al usuario por ese token, fija el precio (Yahoo, último cierre con mercado cerrado), valida con `src/engine/sandbox/` y escribe con la RPC `sandbox_append_operations` (clave de servicio). El cliente nunca envía precio, importe, fecha ni `userId` que cuenten: el servidor los ignora.
7. **Devengo al abrir**: al pedir `state`, el servidor registra las aportaciones, custodias y dividendos vencidos con su fecha real (`api/_sandbox/accrual.ts`). No hay cron; abrir dos veces seguidas no duplica nada.
8. **Campaña**: `api/_campaign/` lee `series.json` en el servidor. El navegador solo recibe precios hasta el mes actual (base 100) y ids `nivel_N`. El año real y los instrumentos llegan al terminar el nivel.
9. **Noticias**: `/api/news/pipeline` (cron diario) analiza los titulares guardados y genera digests por composición de cartera. `NoticiasView` los lee con `/api/digest`. Las reglas de producto están abajo.

## Monte Carlo (`src/engine/monteCarlo.ts`)
- **Bootstrap**: ventanas de 3 meses solapadas construidas con los meses en los que TODOS los ETFs tienen dato. En cada trimestre de cada escenario se elige una ventana al azar y **todos los ETFs usan la misma** (conserva la correlación).
- **Recentrado**: la media log de cada ETF se desplaza a `ln(1 + expectedReturn/100)/4`. Del histórico se toman la volatilidad, las crisis y la correlación; **la media sale de `expectedReturn`**, que es la suposición que más pesa en el resultado.
- **Relleno**: antes del lanzamiento de cada ETF europeo, `api/history.ts` usa un ETF de EE. UU. de la misma clase (ACWI, SPY, QQQ, AGG, GLD, XLP, BIL), en USD y sin conversión a EUR.
- **Comisiones**: reutiliza `calculateBasketBuyFee` y `calculateCustodyFee` del bróker elegido; los ETFs de distribución pagan el 19 % sobre el dividendo. No incluye impuestos al vender ni rebalanceo.
- **Estrés**: `cycleQuarterlyReturns()` interpola en escala log los factores de `HISTORICAL_CYCLES` a trimestres y los aplica **sin recentrar** desde `startQuarter`. Los ciclos de crisis van del máximo al mínimo: la recuperación posterior sale del bootstrap.
- **Sin histórico suficiente** (menos de 12 ventanas) → modo paramétrico lognormal con volatilidad por clase de activo.

## Convenciones
- **Unidades** (fuente de errores habitual):
  - `expectedReturn`, `annualReturn`, `ter` y `dividendYield` son **porcentajes como número**: `7.0` = 7 %.
  - Los pesos (`weight`, `initialWeight`, `recurringWeight`) van de 0 a 100.
  - Dentro de `monteCarlo.ts` y en `MonteCarloResult`, las rentabilidades y probabilidades son **fracciones**: `0.07`, y `probLoss` de 0 a 1.
- **Pesos de cartera**: `initialWeight` reparte el capital inicial y `recurringWeight` las aportaciones. Si faltan, se usa `weight` (`e.recurringWeight ?? e.weight`).
- **Clase de activo** (`AssetClass`): decide qué factor de ciclo y qué índice de relleno usa cada ETF. Ver la trampa 6 sobre qué pasa si falta.
- **Campos numéricos**: siempre `BufferedNumberInput`, salvo la cantidad de una orden (punto siguiente), y nunca `<input type="number">`: en un navegador en español entrega `10.000` como vacío a medio escribir, y su `min` no impide teclear un negativo. El punto separa miles (`1.250` es 1250), salvo en los campos con `max` por debajo de 1000 (porcentajes, años), donde es decimal (`7.125` es 7,125). Se confirma al salir, y solo si se ha escrito algo.
- **Cantidad de una orden**: en las tres fichas de compra y venta (sandbox, máquina del tiempo y retos en vivo) es un campo de texto que recalcula el resumen con cada tecla. Se lee con `parseOrderAmount`, en la vista previa y al enviar. También en participaciones `1.250` son 1250; una y cuarto se escribe `1,25`.
- **Estilos**: Tailwind con los tokens de la sección [Sistema visual](#sistema-visual-colores-tipografía-y-reglas). Léela antes de tocar cualquier color. En inputs se usa `text-base sm:text-sm` para evitar el zoom en iOS. La web es solo en modo claro.
- **Gráficos**: Recharts (`ComposedChart`/`AreaChart`), con los colores de [Sistema visual](#sistema-visual-colores-tipografía-y-reglas). Los ejes formatean en `k`.
- **Tipos nuevos** → en `src/types/index.ts`, o en `src/types/sandbox.ts` / `holdings.ts` si son del sandbox o de la composición (se reexportan desde `index.ts`). **Lógica nueva** → en `src/engine/` (pura y sin React), no dentro de los componentes.
- **Ids de niveles de campaña**: `nivel_1`…`nivel_5`. Nunca metas el año en un id ni en un nombre visible antes de terminar el nivel (ver trampa 7).
- **Escrituras del sandbox**: el servidor escribe con `service_role` a través de RPC. Ningún código de cliente escribe en `sandbox_*`.
- **Commits**: mensajes en español, con estilo `feat:` / `fix:` / `chore:` / `docs:`.
- **Ramas y worktrees**: cualquier rama nueva o worktree debe crearse **siempre desde `origin/master`** (ejecutando antes `git fetch origin master`), **nunca** desde la rama `master` local.
- **Épicas y coordinación entre agentes**: si una tarea forma parte de una épica (por ejemplo, [`docs/epicas/escudo-defensivo.md`](docs/epicas/escudo-defensivo.md)), leer ese documento antes de empezar; es la fuente de verdad de reglas, contratos y estado. Al terminar o al bloquearse, añadir una entrada en su *Registro de traspasos* y actualizar la tabla de historias en la misma PR. Las tarjetas de Trello pueden quedar desfasadas; el documento manda.
- **Antes de crear una PR**: ejecutar `git fetch origin master`, integrar `origin/master` en la rama (merge), resolver los conflictos si los hay, repetir `npx tsc -b` y `npm run lint`, y solo entonces crear la PR. Nunca abrir una PR con la rama desfasada de `origin/master`.

## Sistema visual (colores, tipografía y reglas)
Estilo "libro contable acromático", inspirado en getquin: el cromo (navegación, botones, tarjetas) no lleva color; el color se reserva para los datos y para decir si algo va bien o mal. Los tokens viven en [`tailwind.config.js`](tailwind.config.js) y en `:root` de [`src/index.css`](src/index.css).

### Paleta
| Rol | Valor | Clase Tailwind | Uso |
|---|---|---|---|
| Fondo de página | `#f2f4f7` | `bg-ground` | Gris azulado de libro de cuentas. Nunca crema ni beis. |
| Superficie | `#ffffff` | `bg-white` | Tarjetas y paneles. |
| Borde de tarjeta | `#e6e6e6` | `border-slate-200` | 1px. Sin sombra en reposo. |
| Línea de fila | `#f0f0f0` | `divide-slate-100` | Separadores dentro de tablas y listas. |
| Borde de control | `#d4d4d4` | `border-slate-300` | Inputs, selects y botones secundarios. |
| Tinta (texto) | `#0a0a0a` | `text-slate-900` | Texto principal y cifras. |
| Texto secundario | `#5c5c5c` | `text-slate-600` | Etiquetas y subtítulos. Mínimo 4,5:1. |
| Principal / activo | `#141414` | `bg-slate-900` | Botón principal (uno por pantalla), selección. |
| Azul de datos | `#1d5fbf` | `data-500` (escala `data-50`…`data-950`) | **Solo** el dato principal de cada gráfica (saldo, mediana, serie de tu plan). No en el cromo. |
| Azul de datos sobre negro | `#5b9bff` | `text-[#5b9bff]` | Curva y plusvalía en las tarjetas negras. |
| Positivo | `#247b50` (texto) · `#dcfae5` / `#04250e` (pastilla) | `emerald-*` | Cuando una cifra va bien. Nunca decorativo. |
| Negativo | `#c4242a` (texto) · `#ffedea` / `#831c1e` (pastilla) | `rose-*`, `red-*` | Cuando una cifra va mal, y la crisis. |
| Aviso | `#fffbeb` / `#92400e` | `amber-*` | Solo avisos (aviso legal, datos aproximados). |
| Tarjeta negra | `#0a0a0a`, divisiones `#262626` | `bg-[#0a0a0a]` | Solo para la respuesta principal de una pantalla (Resumen, Brókers). Una por pantalla. |

**Remapeos de `tailwind.config.js`** (para que el código antiguo herede la paleta sin reescribirlo): `orange` = escala de tinta (el antiguo acento ahora es negro); `slate` y `gray` = grises neutros sin tinte azul; `violet`, `purple`, `indigo`, `sky`, `teal` y `cyan` = grises; `emerald`/`green` = verde positivo; `rose`/`red` = rojo negativo. **No uses estas familias para dar color decorativo**: en código nuevo usa directamente `slate`, `data`, `emerald`/`rose` según el rol.

### Colores en gráficas
- Una serie, un color. La serie principal en azul de datos (`#1d5fbf`), 2px, líneas rectas (`type="linear"`), relleno plano de 8–14 % como mucho. Nada de degradados.
- Lo aportado: tinta `#141414`, discontinua `4 3`. Referencias (S&P 500, otros brókers): gris `#8a8a8a`.
- Varias series (brókers, reparto de cartera): rampa `#1d5fbf`, `#141414`, `#8a8a8a`, `#5b8bd6`, `#c4c4c4`, `#5c5c5c`, `#a3bde6`. Nunca un arcoíris.
- Rejilla horizontal `#eeeeee`; ejes en Geist Mono 12px `#6b6b6b`; ticks del eje Y en pasos redondos con el tope por encima del máximo.
- Zona de crisis: velo `#c4242a` al 6 %, sin borde, etiqueta en `#a51d22`.
- **Fases del ciclo** (una marca por tipo, en `multiYearTimelinePresets.ts` y `CycleSimulator`): expansión `#1d5fbf` (`bg-data-500`), rebote `#8aafe0` (`bg-data-300`), lateral `#737373` (`bg-slate-500`), crisis `#c4242a` (`bg-rose-600`).

### Tipografía y cifras
- Texto en **Geist**. **Todas las cifras** en **Geist Mono** con dígitos tabulares: añade la clase `num` (o `tabular-nums`) a cualquier número, importe o porcentaje. Esa clase también impide que la cifra y su unidad se partan de línea.
- Formatea números con `formatCurrency` / `NUMBER_LOCALE` (de `shared/utils`, o de `engine/simulation` dentro de `engine/`). `es-ES` no agrupa los miles en cifras de 4 dígitos ("8000" frente a "12.439"); `NUMBER_LOCALE` (`de-DE`, mismos separadores) agrupa siempre.
- Tamaños: título de pantalla 22–24px; título de tarjeta 16px; cuerpo 14px; etiquetas 12px. Nada por debajo de 11px. La cifra respuesta va a 36–44px; ninguna otra cifra de la pantalla es mayor.
- Tipo frase en títulos y etiquetas ("Rentabilidad anual", no "RENTABILIDAD ANUAL" ni "Rentabilidad Anual").
- Un cero se pinta en gris (`text-slate-500`), nunca en rojo ni verde.

### Prohibido
Degradados, cristal o `backdrop-blur`, sombras en tarjetas en reposo (solo flotan menús, modales y tooltips), etiquetas pequeñas en mayúsculas espaciadas, iconos dentro de cuadrados o círculos de color, numeración `01 / 02`, emoji, violeta o índigo como acento, y fondos crema.

### Movimiento
Feedback, no espectáculo: la curva de la tarjeta negra se dibuja al cambiar el resultado (`hero-draw`), los bloques entran escalonados al cambiar de pestaña (`stagger`), las cifras ruedan (`useCountUp`) y los controles responden al pulsarlos. Solo `transform` y `opacity`, y todo tiene alternativa en `prefers-reduced-motion`. La entrada de los bloques usa `backwards`, no `both`: si al terminar quedara un `transform`, los modales de dentro se centrarían en el bloque y no en la ventana.

## Notificaciones por Telegram (para asistentes de IA)
Los asistentes de IA pueden enviar avisos directos al usuario por Telegram usando [scripts/ai-runner/telegram.mjs](scripts/ai-runner/telegram.mjs) (lee automáticamente TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID de .env.local, tanto desde la raíz del repositorio como desde cualquier worktree en .worktrees/).

1. **Cuándo avisar**:
   - Al completar una historia de usuario (HU), tarea larga o despliegue.
   - Al crear o actualizar un Pull Request listo para revisión.
   - Si encuentras un bloqueo crítico que requiere decisión o credenciales del usuario.
2. **Cómo enviar un aviso rápido (texto libre)**:
   `ash
   npm run ai:telegram -- "Resumen claro del avance, duda o bloqueo"
   `
3. **Cómo enviar un reporte estructurado de tarea / PR**:
   `ash
   node scripts/ai-runner/telegram.mjs --title "FASE X · HU: título" --model "NOMBRE_MODELO" --branch "rama/actual" --pr "https://github.com/aolivari/eftsimulator/pull/XX" --summary "Resumen de cambios y verificación"
   `
4. **Nota con el AI Runner (
pm run ai:runner)**: si estás ejecutando dentro del daemon automático de Trello, al terminar y escribir AI_SUMMARY.md el propio daemon envía la notificación con el enlace al PR automáticamente; usa el comando manual solo si trabajas fuera del daemon o necesitas avisar de un bloqueo intermedio.

## Reglas de producto (noticias y reportes)
Estas reglas son de negocio y legales. El linter no las comprueba; cualquier cambio que las afecte necesita revisión humana.
1. **Información educativa, nunca recomendación.** Ningún texto generado puede decir comprar, vender, reequilibrar ni dar una rentabilidad futura como promesa.
2. **Lo que se envía a un modelo de IA es público o agregado.** Noticias, datos públicos de los ETF y composición de la cartera. Nunca identificadores de usuario, nombres, emails, importes ni pesos personales.
3. **Los reportes se generan por composición y fecha, no por usuario ni por visita.** Un proceso programado genera los reportes del día; si falta el de hoy al entrar, se genera con un bloqueo para evitar duplicados.
4. **Cada reporte muestra sus fuentes** (titular, enlace, fecha) y un aviso legal visible.
5. **Antes de cambiar de proveedor de IA** (hoy Gemini Flash, con Groq de respaldo), hay que revisar su política de uso de datos en el plan de pago.

## Reglas de producto del sandbox y la campaña
Vienen de la épica ([`docs/epicas/simulador-sandbox.md`](docs/epicas/simulador-sandbox.md), sección "Reglas de producto"). Los textos con implicación legal se revisan a mano antes de fusionar; su inventario está en la sección SBX-29 de la épica.
1. **Dinero siempre ficticio.** Cada pantalla del sandbox y de la campaña muestra el aviso educativo.
2. **Nada de recomendaciones.** Ningún texto dice "te conviene", "debiste", ni promete rentabilidad futura. Los botones Comprar y Vender sí están permitidos. Se describen hechos ("vendiste el día 12; desde entonces subió un 4 %"), sin juzgar.
3. **El servidor decide** el precio, el saldo y la puntuación.
4. **Catálogo cerrado** en EUR (`src/data/sandboxCatalog.ts`). Sin ETF apalancados ni inversos.
5. **Cuenta obligatoria** para sandbox y campaña. Las calculadoras siguen abiertas sin registro.
6. **Sin datos personales** en textos ni en llamadas a terceros.

## Trampas conocidas
1. **`quarterlyContribution` no siempre es trimestral.** En `params` guarda la cantidad **por periodo** (mensual si `contributionFrequency === 'monthly'`). Solo `effectiveParams` la convierte a trimestral. Los motores reciben `effectiveParams`.
2. **El dev server duplica parte de la API.** `vite.config.ts` reimplementa a mano `/api/search`, `/api/etf` y `/api/quotes`. Si cambias esos archivos, replica el cambio ahí o local y producción se comportarán distinto. Cualquier otro endpoint (`history`, nuevos) se carga directamente desde `api/*.ts`.
3. **Las variables `VITE_*` se incrustan al compilar.** Si faltan en Vercel, la web se despliega sin cuentas: `AccountBar` devuelve `null` y no aparece el botón de login. Tras cambiarlas hay que redesplegar.
4. **Nunca uses una clave secreta con prefijo `VITE_`**, porque acabaría en el bundle público. El navegador usa la *publishable key*. `SUPABASE_SERVICE_ROLE_KEY` y `CRON_SECRET` solo existen en el servidor.
5. **Huella de los planes**: `planFingerprint()` solo compara los parámetros y, de cada ETF, ticker, pesos, `expectedReturn` y `dividendPolicy`. El refresco de cotizaciones (`currentPrice`, `marketStatus`) no marca el plan como "sin guardar". Si añades a `ETFAsset` un campo que defina el plan, inclúyelo en la huella.
6. **Clase de activo ausente**: la pestaña de ciclos usa `detectAssetClass()` (cycleSimulator.ts), que la infiere del ticker y del nombre. El Monte Carlo y `api/history.ts` **no la usan**: si falta `assetClass`, asumen `global_equity`. Un ETF de bonos u oro añadido desde el buscador se trataría como bolsa mundial en el estrés y en el relleno. Pendiente de unificar.
7. **Ids de nivel de la campaña**: son `nivel_1`…`nivel_5` (SBX-28). Antes eran los años de la crisis, y viajaban en cada respuesta y en el bundle. El año real solo aparece en `level.reveal` cuando la partida está `finished`. `schema.sql` migra las filas antiguas de `campaign_history.level`.
8. **Repositorio público**: `api/_campaign/levels.ts` y `api/_campaign/series.json` contienen fechas reales y series completas, y GitHub las muestra. Ocultarlas por id no impide leerlas en el código. Es un riesgo aceptado (SBX-28); cerrarlo exige mover las series a almacenamiento privado.
9. **Límite de funciones de Vercel**: el plan Hobby admite 12 funciones y `api/` tiene ya 10 entradas sin prefijo `_` (`search`, `etf`, `quotes`, `history`, `plan`, `delete-account`, `digest`, `sandbox`, `news/ingest`, `news/pipeline`). No añadas un endpoint nuevo: añade una acción a `api/sandbox.ts`, como indica la épica. Los módulos con `_` son auxiliares importados por los endpoints.
10. **Precio atrasado con mercado cerrado**: el sandbox y los retos usan el último cierre de Yahoo (fuente no oficial, con posible retraso de unos 15 minutos). Quien conoce lo que pasa después del cierre puede operar con un precio ya desfasado. Es un riesgo aceptado (SBX-28). Cualquier cambio de precios debe respetar `isMarketOpen` y `priceAsOf`.
11. **Escrituras del sandbox**: RLS solo da `SELECT` propio. Las escrituras van por RPC con `service_role` y bloqueo optimista (`SandboxStore.updatePortfolio` con `expectedStatus` / `expectedSimulatedMonth`). Hay índices únicos parciales: una cartera activa por usuario y modo (`sandbox`, `campaign_history`) y un reto en vivo activo por tipo. Una violación responde `409 active_portfolio_exists` o `409 active_challenge_exists`. Límites del motor: `MAX_LEDGER_EUR`, `MAX_LEDGER_SHARES` y `MAX_LEDGER_PRICE` (`src/engine/sandbox/ledger.ts`). El cuerpo HTTP admite 64 KB como máximo (`413`), y los `500` no devuelven el mensaje interno. `campaign_start` solo archiva la partida en curso con `confirmArchive: true`; sin él responde `409 active_portfolio_exists`. Repetir una `idempotencyKey` con otra cantidad da `409 duplicate`.
12. **`portfolioId` ajeno**: `state`, `buy`, `sell`, `reset`, `campaign_*` y `live_*` responden `404 portfolio_not_found` si la cartera no es del usuario o no es del modo pedido, sin revelar si existe en otra cuenta. El `userId` del cuerpo se ignora.
13. **Ingesta de noticias sin programar**: `vercel.json` solo programa `/api/news/pipeline`. `/api/news/ingest` no tiene cron en el repo, así que si nada más lo dispara, el pipeline analiza titulares viejos. Confírmalo antes de cambiar el cron.
14. **Cambio de cuenta sin recargar**: monta toda vista con datos de cuenta con `key={accountScopeKey(auth.user?.id)}` y descarta las respuestas tardías con `createRequestGuard`, como `SandboxView` y `CampanaView`. Sin eso, al cerrar sesión y entrar con otra cuenta se ven las cifras de la anterior.
15. **Reto en vivo sin precios al cerrar**: si faltan cierres o eventos de algún ETF, el reto sigue `active` con `hasEnded: true` y sin estrellas, y se reintenta en cada lectura. No guardes nunca una puntuación con precios a coste: una vez guardada ya no se recalcula.

## Variables de entorno
Ver [`.env.example`](.env.example), que documenta cada variable. Las que usa la app:

| Variable | Dónde | Para qué |
|---|---|---|
| `VITE_SUPABASE_URL` | navegador y servidor | URL del proyecto Supabase. `api/sandbox.ts` acepta `SUPABASE_URL` como alternativa |
| `VITE_SUPABASE_ANON_KEY` | navegador y servidor (`delete-account`) | *Publishable key* (`sb_publishable_…`) |
| `VITE_AUTH_GOOGLE` | navegador | `true` muestra "Continuar con Google" |
| `SUPABASE_SERVICE_ROLE_KEY` | solo servidor | Clave de servicio: sandbox, campaña, baja de cuenta y noticias. Se salta RLS |
| `CRON_SECRET` | solo servidor | Autoriza `/api/news/pipeline` e `/api/news/ingest` (`Bearer`) |
| `TAVILY_API_KEY` | solo servidor | Ingesta de titulares (`/api/news/ingest`) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | solo servidor | Análisis de noticias, primario |
| `GROQ_API_KEY`, `GROQ_MODEL` | solo servidor | Análisis de noticias, respaldo |
| `NEWS_DAYS`, `NEWS_MAX_QUERIES`, `NEWS_ALLOWED_DOMAINS` | solo servidor, opcionales | Ventana de días, tope de consultas y dominios permitidos |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | local, opcionales | Avisos de los asistentes de IA (`npm run ai:telegram`) |
| `TRELLO_API_KEY`, `TRELLO_TOKEN`, `TRELLO_BOARD_URL_OR_ID` | local, opcionales | Daemon de IA (`npm run ai:runner`) |

## Base de datos (Supabase)
Esquema en [`supabase/schema.sql`](supabase/schema.sql), con RLS activado en todas las tablas:

| Tabla | Contenido |
|---|---|
| `profiles` | Una fila por usuario, creada por un trigger al registrarse |
| `plans` | Planes guardados: `params` (jsonb, `SimulationParams` sin `selectedEtfs`) y `etfs` (jsonb, `ETFAsset[]`). Solo el dueño los ve y edita. |
| `news_items` | Titulares (titular, URL, fecha y fuente; nunca el texto). Lectura pública, escribe solo el servidor. |
| `news_analyses` | Análisis estructurado de cada noticia por LLM, deduplicado entre planes. |
| `digests` | Reportes diarios por composición y fecha. Idempotencia: una fila por `(composition_hash, date)`. Lectura pública. |
| `pipeline_runs` | Registro de ejecuciones del pipeline: tokens, costes, créditos y errores. |
| `sandbox_portfolios` | Carteras del sandbox, de campaña y de retos en vivo. Columnas de modo, bróker, nivel, mes simulado y estado (`active`, `finished`, `archived`). Un usuario puede tener varias. |
| `sandbox_operations` | Libro de operaciones, inmutable (solo se añade; borra la cascada). Efectivo y participaciones se derivan con `sum()`. |

Funciones SQL (solo `service_role` puede ejecutarlas): `sandbox_create_portfolio` (alta idempotente con `creationKey`) y `sandbox_append_operations` (añade un lote de operaciones con `FOR UPDATE`, sin dejar efectivo ni participaciones en negativo e idempotencia por `idempotencyKey`).

Reglas de la base de datos:
- RLS activado en todas las tablas. Las del sandbox solo permiten `SELECT` de las filas propias. Las de noticias son públicas en lectura, sin políticas de escritura.
- Borrar una cuenta (`api/delete-account.ts`) borra en cascada sus planes, carteras y operaciones.
- Todo el esquema está en `supabase/schema.sql` (secciones 1 a 5). El propietario lo ejecuta a mano en el SQL Editor. Es idempotente y las migraciones de datos (carteras activas duplicadas, `level` de campaña) están dentro.

Los cambios de esquema se añaden a `schema.sql` de forma idempotente (`if not exists`, `drop policy if exists`) y se ejecutan a mano en el SQL Editor de Supabase.

## Infraestructura
- **Vercel**: proyecto `eftsimulator`. `vercel.json` reescribe `/api/*` a las funciones y el resto a `index.html`. Cron: `/api/news/pipeline` a las 06:00 UTC.
- **Supabase**: proyecto `eulkeftzlmqtlxiqmsvs`. Auth con email y Google, cuyo cliente OAuth está en el proyecto de GCP `eft-simulator-auth`, sin facturación.

## Ideas pendientes
- Rentabilidad esperada configurable (histórica, conservadora o personalizada), porque hoy domina el resultado del Monte Carlo.
- Bootstrap por bloques de varios trimestres e historia desde 1970.
- Conversión de los índices de relleno a EUR, valores reales descontando la inflación, impuestos al vender y rebalanceo.
