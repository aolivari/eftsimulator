# ETF Simulator

Simulador de inversión en ETFs para inversores en España. Practica con dinero ficticio y precios de mercado en euros, compara lo que cuesta cada bróker, proyecta un plan de ahorro y comprueba qué pasa si llega una crisis.

**Producción:** <https://eftsimulator.vercel.app>

> Simulador educativo con dinero ficticio. Las cifras no son asesoramiento financiero ni recomendación de inversión. Los precios proceden de Yahoo Finance, una fuente pública no oficial que puede tener retraso o mostrar el último cierre.

## Qué hace

La web se abre en el **Sandbox**. Las herramientas de calculadora siguen disponibles sin cuenta.

| Funcionalidad | Pestaña | Feature (`src/features/`) | Cuenta |
|---|---|---|---|
| **Sandbox**: cartera con dinero ficticio y precios de mercado en EUR. Paga comisiones del bróker y custodia, cobra dividendos, muestra impuestos estimados (FIFO) y se compara con un plan automático en VWCE | *Sandbox* (portada) | `sandbox/` (`SandboxView`) | Sí |
| **Campaña**: máquina del tiempo con 5 niveles basados en episodios pasados, cuyas fechas están ocultas hasta terminar cada nivel, y retos en vivo de 2 semanas, 1 mes y 3 meses con precios actuales | *Campaña* | `campana/` (`CampanaView`) | Sí |
| **Resumen**: parámetros del plan, indicadores, gráfica de crecimiento y guía para empezar | *Resumen* | `simulacion/` (`SimulacionView`) | No |
| **Cartera de ETFs**: búsqueda en vivo (Yahoo Finance), pesos de compra inicial y recurrente, carteras modelo (Bogle, Buffett…) y escudo defensivo | *Cartera de ETFs* | `cartera/` (`CarteraView`) | No |
| **Año a año**: desglose anual del efecto bola de nieve (aportado, beneficio, plusvalía, comisiones y valor neto) | *Año a año* | `proyeccion-anual/` (`ProyeccionAnualView`) | No |
| **Riesgo y crisis**: Monte Carlo sobre trimestres históricos reales desde 2005, prueba de estrés y backtest de tu plan dentro de un ciclo real | *Riesgo y crisis* | `simulacion/` (`MonteCarloPanel`), `ciclos/` (`CiclosView`) | No |
| **Brókers**: ranking de Trade Republic, MyInvestor, ING y banca tradicional con comisiones reales de compra y custodia | *Brókers* | `brokers/` (`BrokersView`) | No |
| **Noticias**: reportes diarios sobre la composición de tu cartera, con fuentes y aviso legal | *Noticias* | `noticias/` (`NoticiasView`) | No |
| **Casos y valor**: casos de uso y calculadora interactiva de ahorro | *Casos y valor* | `casos-uso/` (`CasosUsoView`) | No |
| **Cuentas**: login con email o Google, planes guardados y baja de cuenta. Sin variables de Supabase en local, el botón no aparece | Barra superior | `cuentas/` (`AccountBar`) | — |

## Cómo funciona el sandbox

- **El servidor decide.** Los precios, el saldo y la puntuación salen de `api/sandbox.ts`. El navegador no envía precios ni importes que cuenten.
- **Operaciones al instante**, con el precio de Yahoo del momento. Con el mercado cerrado se usa el último cierre, y la pantalla indica la fecha del precio. Las participaciones son fraccionadas, con 4 decimales.
- **Libro de operaciones.** El efectivo y las posiciones se calculan siempre desde las operaciones guardadas. Nada se puede gastar más de lo que hay, y las operaciones guardadas no se editan.
- **Devengo al abrir.** Al consultar la cartera se registran las aportaciones, custodias y dividendos vencidos. No hay tareas programadas.
- **Impuestos como estimación.** Se muestran como provisión simplificada sobre plusvalías (lotes FIFO). Restan del valor neto, no del efectivo.
- **Campaña sin spoilers.** Los niveles se identifican por ids opacos (`nivel_1` … `nivel_5`). Hasta terminar un nivel, la web no muestra ni el año ni los instrumentos.

El diseño completo, con reglas de producto y contratos entre historias, está en [`docs/epicas/simulador-sandbox.md`](docs/epicas/simulador-sandbox.md).

## Arquitectura

El frontend sigue una arquitectura **feature-first + `shared/ui`** validada con `eslint-plugin-boundaries`:

- **1 pestaña = 1 feature (`src/features/`)**: cada pestaña tiene su carpeta y exporta su vista (`SandboxView`, `CampanaView`, `SimulacionView`, `CarteraView`, `ProyeccionAnualView`, `CiclosView`, `BrokersView`, `NoticiasView`, `CasosUsoView`) construida con el compound component `ViewTemplate`. `cuentas/` gestiona de forma transversal la autenticación, los planes y la baja de cuenta.
- **UI compartida (`src/shared/ui/`)**: átomos, moléculas, compound components (`ViewTemplate`, `Tabs`, `Card`, `Modal`) y organismos compartidos entre vistas (`GrowthChart`, `SandboxOrderTicket`), expuestos desde un único punto de entrada (`src/shared/ui/index.ts`).
- **Motores puros (`src/engine/`)**: cálculos sin React. Incluye la calculadora (`simulation.ts`, `monteCarlo.ts`, `cycleSimulator.ts`), el sandbox (`sandbox/`: libro, comisiones, impuestos, dividendos, devengo, plan automático y puntuación) y el pipeline de noticias (`news/`).
- **Servidor (`api/`)**: funciones serverless de Vercel. Hay endpoints para búsqueda y cotizaciones, el sandbox y la campaña (`sandbox.ts`, con una acción por operación), noticias (`news/`), reportes (`digest.ts`) y baja de cuenta. Los módulos con prefijo `_` son auxiliares.

## Stack

- **Frontend:** React 18 + TypeScript + Vite 6 + Tailwind CSS 3 + Recharts + lucide-react
- **API:** funciones serverless de Vercel en `api/` (Node, `yahoo-finance2`)
- **Cuentas y datos:** Supabase (Auth + Postgres con RLS). Las operaciones del sandbox se escriben solo desde el servidor
- **Noticias:** Tavily para la ingesta; Gemini Flash para el análisis, con Groq de respaldo. Un cron diario genera los reportes

## Arrancar en local

```bash
npm install
cp .env.example .env.local
npm run dev
```

Abre <http://localhost:5173>. El servidor de Vite también sirve las funciones de `api/`, igual que Vercel.

Las variables de Supabase en `.env.local` son opcionales: sin ellas la web funciona, pero sin cuentas, ni sandbox ni campaña. Para el sandbox también necesitas `SUPABASE_SERVICE_ROLE_KEY`. El resto de variables está documentado en [`.env.example`](.env.example).

Comprobaciones:

```bash
npx tsc -b          # tipos de src/
npm run lint        # arquitectura y calidad
npm run build       # build de producción
npm run test:sandbox   # libro, comisiones, impuestos, puntuación y reglas del servidor
npm run test:ui        # formularios y cambio de cuenta
npm run test:holdings  # composición de ETF
npm run test:pipeline  # pipeline de noticias
```

Las suites usan `node --test` y no pintan la interfaz: para ver un cambio visual, abre la web en el navegador.

## Base de datos

El esquema está en [`supabase/schema.sql`](supabase/schema.sql): perfiles, planes, noticias, digests, registro del pipeline y carteras y operaciones del sandbox, con RLS en todas las tablas. Es idempotente. Los cambios se ejecutan a mano en el *SQL Editor* de Supabase; no se aplican solos al desplegar.

## Desplegar

Vercel despliega solo al fusionar en `master`. Las variables de entorno van en *Vercel → Settings → Environment Variables* (para *Production* y *Preview*). Las `VITE_*` se incrustan al compilar, así que después de cambiarlas hay que redesplegar.

Vercel Cron ejecuta `/api/news/pipeline` cada día a las 06:00 UTC, con `CRON_SECRET`. Las variables de servidor (`SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, claves de Tavily, Gemini y Groq) nunca llevan prefijo `VITE_`.

## Documentación

| Documento | Para qué |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Arquitectura, convenciones y trampas del código. **Léelo antes de cambiar nada** (también para asistentes de IA). |
| [`docs/epicas/simulador-sandbox.md`](docs/epicas/simulador-sandbox.md) | Épica del sandbox y la campaña: reglas de producto, historias, contratos y registro de traspasos |
| [`docs/epicas/escudo-defensivo.md`](docs/epicas/escudo-defensivo.md) | Épica del escudo defensivo de la cartera |
| [`docs/business-cases.md`](docs/business-cases.md) | Casos de uso, propuesta de valor y modelo económico |
| [`supabase/schema.sql`](supabase/schema.sql) | Esquema de base de datos y políticas RLS |
| [`.env.example`](.env.example) | Variables de entorno, con su uso |
