# Épica: Simulador con dinero ficticio (sandbox y campaña)

Fuente de verdad de la épica para todos los agentes y personas que trabajen en ella. Si una tarjeta de Trello dice algo distinto, manda este documento.

## Objetivo
La web pasa a ser un simulador con precios de mercado y dinero ficticio. La calculadora actual queda como herramienta secundaria, accesible sin registro.

- **Sandbox**: lo más parecido a la realidad. El usuario elige bróker, capital y aportación mensual; paga comisiones y custodia, cobra dividendos, ve los impuestos estimados y se compara con un plan automático.
- **Campaña**: niveles con capital obligatorio, en solitario. Máquina del tiempo (crisis pasadas con fechas ocultas) y retos con precios en vivo.

Fuera de esta épica: retos entre amigos, ranking público, órdenes pendientes o limitadas, cambio de divisa y proveedor de precios de pago.

## Decisiones tomadas
- Órdenes al instante con precio de Yahoo (no oficial, puede ir con retraso). Con mercado cerrado, último cierre.
- Participaciones fraccionadas con 4 decimales.
- Impuestos como provisión estimada, no se descuentan del efectivo.
- Referencia: plan automático en VWCE con los mismos ingresos y el mismo bróker.
- Campaña: 10.000 € y 300 € al mes en la máquina del tiempo; 10.000 € en los retos en vivo.

## Reglas de producto (obligatorias)
- Dinero siempre ficticio. Texto educativo: nunca "compra", "vende", "te conviene" ni rentabilidad futura como promesa. Los botones Comprar y Vender de la operativa simulada sí están permitidos.
- Se describen hechos ("vendiste el día 12; desde entonces subió un 4 %"), sin juzgar.
- El precio, el saldo y la puntuación los decide el servidor.
- Sin ETF apalancados ni inversos. Catálogo cerrado en EUR.
- Sandbox y Campaña requieren cuenta; las herramientas actuales siguen abiertas sin registro.
- Nada de datos personales en textos ni en llamadas a terceros.

## Historias

| # | Historia | Agente | Depende de | Estado | Rama | PR |
|---|---|---|---|---|---|---|
| SBX-01 | Tipos y contratos del libro de operaciones | sonet | — | fusionada | — | [#35](https://github.com/aolivari/eftsimulator/pull/35) |
| SBX-02 | Catálogo cerrado de ETF en euros | flash | — | fusionada | — | [#36](https://github.com/aolivari/eftsimulator/pull/36) |
| SBX-03 | Motor del libro: comprar, vender y saldo | opus | SBX-01 | fusionada | — | [#40](https://github.com/aolivari/eftsimulator/pull/40) |
| SBX-04 | Comisiones del bróker en compras, ventas y custodia | sonet | SBX-03 | fusionada | — | [#42](https://github.com/aolivari/eftsimulator/pull/42) |
| SBX-05 | Impuestos estimados sobre plusvalías (FIFO) | opus | SBX-03 | fusionada | — | [#43](https://github.com/aolivari/eftsimulator/pull/43) |
| SBX-06 | Dividendos de los ETF de distribución | sonet | SBX-03 | fusionada | — | [#44](https://github.com/aolivari/eftsimulator/pull/44) |
| SBX-07 | Aportaciones mensuales y plan automático de referencia | carbon | SBX-03, SBX-04 | fusionada | — | [#47](https://github.com/aolivari/eftsimulator/pull/47) |
| SBX-08 | Métricas de la cartera | sonet | SBX-03 | fusionada | — | [#45](https://github.com/aolivari/eftsimulator/pull/45) |
| SBX-09 | Tablas de Supabase y escritura atómica | opus | SBX-01 | fusionada | — | [#41](https://github.com/aolivari/eftsimulator/pull/41) |
| SBX-10 | API del sandbox: crear cartera y operar | neon | SBX-02, SBX-03, SBX-04, SBX-09 | fusionada | — | [#48](https://github.com/aolivari/eftsimulator/pull/48) |
| SBX-11 | Devengo al abrir: aportaciones, custodia y dividendos | carbon | SBX-06, SBX-07, SBX-10 | fusionada | — | [#54](https://github.com/aolivari/eftsimulator/pull/54) |
| SBX-12 | Feature sandbox y alta de cartera | helium | SBX-10 | fusionada | — | [#50](https://github.com/aolivari/eftsimulator/pull/50) |
| SBX-13 | Pantalla "Mi cartera" | helium | SBX-08, SBX-12 | fusionada | — | [#51](https://github.com/aolivari/eftsimulator/pull/51) |
| SBX-14 | Pantalla "Mercado": comprar y vender | helium | SBX-12 | fusionada | — | [#52](https://github.com/aolivari/eftsimulator/pull/52) |
| SBX-15 | Historial de operaciones | hydrogen | SBX-12 | fusionada | — | [#53](https://github.com/aolivari/eftsimulator/pull/53) |
| SBX-16 | Gráfica: tu cartera frente al plan automático | helium | SBX-07, SBX-11, SBX-13 | fusionada | — | [#58](https://github.com/aolivari/eftsimulator/pull/58) |
| SBX-17 | Reiniciar la cartera del sandbox | hydrogen | SBX-12 | fusionada | — | [#60](https://github.com/aolivari/eftsimulator/pull/60) |
| SBX-18 | El sandbox pasa a ser la portada | helium | SBX-13, SBX-14 | fusionada | — | [#55](https://github.com/aolivari/eftsimulator/pull/55) |
| SBX-19 | Instantánea de series históricas para la campaña | argon | — | fusionada | — | [#37](https://github.com/aolivari/eftsimulator/pull/37) |
| SBX-20 | Niveles y puntuación de la campaña | carbon | SBX-08 | fusionada | — | [#49](https://github.com/aolivari/eftsimulator/pull/49) |
| SBX-21 | API de la máquina del tiempo | helium | SBX-11, SBX-19, SBX-20 | fusionada | — | [#56](https://github.com/aolivari/eftsimulator/pull/56) |
| SBX-22 | Mapa de niveles | helium | SBX-21 | fusionada | — | [#57](https://github.com/aolivari/eftsimulator/pull/57) |
| SBX-23 | Pantalla de partida | helium | SBX-14, SBX-18, SBX-22 | fusionada | — | [#59](https://github.com/aolivari/eftsimulator/pull/59) |
| SBX-24 | Resultado del nivel | helium | SBX-23 | fusionada | — | [#61](https://github.com/aolivari/eftsimulator/pull/61) |
| SBX-25 | Retos en vivo: definición y evaluación | helium | SBX-11, SBX-21 | fusionada | — | [#63](https://github.com/aolivari/eftsimulator/pull/63) |
| SBX-26 | Retos en vivo: interfaz | helium | SBX-18, SBX-22, SBX-25 | fusionada | — | [#64](https://github.com/aolivari/eftsimulator/pull/64) |
| SBX-27 | Textos de niveles y ayudas | hydrogen | SBX-20, SBX-24 | fusionada | — | [#62](https://github.com/aolivari/eftsimulator/pull/62) |
| SBX-28 | Revisión de trampas y seguridad | opus | SBX-16, SBX-17, SBX-21, SBX-25 | fusionada | — | [#66](https://github.com/aolivari/eftsimulator/pull/66) |
| SBX-29 | Revisión de cumplimiento | haiku | SBX-24, SBX-26, SBX-27 | fusionada | — | [#65](https://github.com/aolivari/eftsimulator/pull/65) |
| SBX-30 | Documentación y limpieza | haiku | SBX-28, SBX-29 | fusionada | — | [#67](https://github.com/aolivari/eftsimulator/pull/67) |

Estados válidos: `pendiente`, `en curso`, `en revisión`, `fusionada`, `bloqueada`.

## Cómo lanzar las historias
Las tarjetas están en la columna Backlog de Trello. Mover una tarjeta a la columna de su agente la ejecuta sola: hazlo **solo cuando sus dependencias estén fusionadas**. Las historias que tocan `api/sandbox.ts` (SBX-10, 11, 16, 17, 21, 25, 28) conviene lanzarlas de una en una para evitar conflictos.

Primera tanda, sin dependencias: SBX-01, SBX-02 y SBX-19.

## Tareas del propietario
- Ejecutar la sección nueva de `supabase/schema.sql` en Supabase tras SBX-09 (y SBX-21 si la cambia).
- Comprobar que `SUPABASE_SERVICE_ROLE_KEY` está en Vercel y en `.env.local`.
- Revisar los textos legales antes de fusionar SBX-29.
- Antes de abrirlo a muchos usuarios, revisar las condiciones de uso de los datos de Yahoo.

## Detalle de las historias

### Fase 0 · Cimientos (motor puro)

#### SBX-01 · Tipos y contratos del libro de operaciones
**Agente:** sonet · **Depende de:** —

Fijar los tipos que usarán motor, API e interfaz.

**Archivos:** src/types/sandbox.ts (nuevo), src/types/index.ts

- Tipos de cartera (modo sandbox | campaign_history | campaign_live), operación (deposit, buy, sell, fee, custody, dividend), posición, lote FIFO y estado derivado.
- El estado (efectivo, posiciones) se calcula siempre desde las operaciones; no se guarda como fuente de verdad.
- Importes en euros con 2 decimales; participaciones fraccionadas con 4 decimales. Documentado en el archivo.
- Contrato anotado en la sección Contratos del documento de la épica.

#### SBX-02 · Catálogo cerrado de ETF en euros
**Agente:** flash · **Depende de:** —

Lista de 20 a 30 ETF UCITS cotizados en EUR, sin apalancados ni inversos.

**Archivos:** src/data/sandboxCatalog.ts (nuevo), scripts/sandbox/verificar-catalogo.mjs (nuevo)

- Cada ETF tiene ticker, símbolo exacto de Yahoo, ISIN, nombre, clase de activo (AssetClass), TER y política de dividendo.
- Cubre bolsa mundial, S&P 500, tecnología, defensiva, bonos, oro y monetario; al menos 3 de distribución.
- El script consulta Yahoo y falla si algún símbolo no devuelve precio en EUR.
- Los datos se contrastan con la ficha del emisor; lo que no se pueda verificar no entra.

#### SBX-03 · Motor del libro: comprar, vender y saldo
**Agente:** opus · **Depende de:** SBX-01

Funciones puras que aplican operaciones y derivan el estado de una cartera.

**Archivos:** src/engine/sandbox/ledger.ts, scripts/sandbox/sandbox.test.ts, package.json (script test:sandbox)

- No se puede gastar más efectivo del que hay (comisión incluida) ni vender más participaciones de las que se tienen.
- Importes negativos, cero o no finitos se rechazan con un motivo.
- El redondeo no crea ni destruye dinero en una secuencia de compra y venta al mismo precio.
- Tests con node --test siguiendo el patrón de scripts/pipeline/pipeline.test.ts.

#### SBX-04 · Comisiones del bróker en compras, ventas y custodia
**Agente:** sonet · **Depende de:** SBX-03

Aplicar las reglas de src/data/brokers.ts a las operaciones del sandbox.

**Archivos:** src/engine/sandbox/fees.ts, tests

- La compra y la venta manual generan comisión según el bróker elegido; en Trade Republic una orden manual cuesta 1 €.
- La custodia se calcula por trimestre natural, incluida la condición de actividad de ING.
- No cambia los resultados actuales de runSimulation.

#### SBX-05 · Impuestos estimados sobre plusvalías (FIFO)
**Agente:** opus · **Depende de:** SBX-03

Calcular el impuesto del ahorro en España que generarían las ventas y los dividendos.

**Archivos:** src/engine/sandbox/taxes.ts, tests

- Lotes FIFO; las pérdidas compensan ganancias del mismo año natural.
- Tramos en una constante única, verificados en una fuente oficial (AEAT) y citados en un comentario.
- Se muestra como provisión estimada: resta del valor neto, no del efectivo. Se indica que es una estimación simplificada.
- Tests con compras a distinto precio, venta parcial, pérdidas y cambio de tramo.

#### SBX-06 · Dividendos de los ETF de distribución
**Agente:** sonet · **Depende de:** SBX-03

Convertir los eventos de dividendo en ingresos de efectivo.

**Archivos:** src/engine/sandbox/dividends.ts, tests

- Solo cobra quien tenía participaciones antes de la fecha ex-dividendo.
- Retención del 19 % reflejada como dato para el cálculo de impuestos.
- Aplicar dos veces el mismo evento no duplica el cobro.

#### SBX-07 · Aportaciones mensuales y plan automático de referencia
**Agente:** sonet · **Depende de:** SBX-03, SBX-04

Generar las aportaciones vencidas y la cartera sombra contra la que se compara el usuario.

**Archivos:** src/engine/sandbox/benchmark.ts, src/engine/sandbox/contributions.ts, tests

- El plan automático invierte los mismos ingresos en las mismas fechas en un ETF mundial (VWCE), con las comisiones del mismo bróker.
- Las aportaciones atrasadas se generan una sola vez, aunque la cartera no se abra en meses.

#### SBX-08 · Métricas de la cartera
**Agente:** sonet · **Depende de:** SBX-03

Rentabilidad, peor caída y coste acumulado.

**Archivos:** src/engine/sandbox/metrics.ts, tests

- Rentabilidad ponderada por tiempo: una aportación no cuenta como ganancia.
- Máxima caída calculada sobre esa serie.
- Comisiones, custodia e impuestos estimados totales.

### Fase 1 · Sandbox

#### SBX-09 · Tablas de Supabase y escritura atómica
**Agente:** opus · **Depende de:** SBX-01

Guardar carteras y operaciones sin que el navegador pueda escribirlas.

**Archivos:** supabase/schema.sql (sección nueva)

- Tablas de carteras y operaciones con RLS: el usuario solo lee las suyas; no hay políticas de escritura de cliente.
- Las carteras admiten desde el principio modo, bróker, nivel, mes simulado y estado; un usuario puede tener varias.
- Función SQL que añade operaciones bloqueando la cartera, con clave de idempotencia: dos peticiones simultáneas no gastan el mismo saldo.
- Idempotente. Se borra en cascada al dar de baja la cuenta. El propietario la ejecuta a mano en el SQL Editor.

#### SBX-10 · API del sandbox: crear cartera y operar
**Agente:** opus · **Depende de:** SBX-02, SBX-03, SBX-04, SBX-09

Un único endpoint que valida sesión, fija el precio en el servidor y registra la operación.

**Archivos:** api/sandbox.ts (nuevo, con parámetro action)

- Identifica al usuario por su token (mismo patrón que api/delete-account.ts), nunca por un id de la petición.
- El precio lo obtiene el servidor de Yahoo; se ignora cualquier precio enviado por el cliente. Con mercado cerrado usa el último cierre e informa de la fecha del precio.
- Sin precio o con precio en otra divisa, la operación se rechaza.
- Acciones: crear cartera (bróker, capital, mensual), ver estado, comprar y vender.
- No se añaden más funciones en api/: el plan Hobby de Vercel limita a 12 y ya hay 9. Funciona en npm run dev.

#### SBX-11 · Devengo al abrir: aportaciones, custodia y dividendos
**Agente:** sonet · **Depende de:** SBX-06, SBX-07, SBX-10

Poner la cartera al día cuando se consulta, sin cron.

**Archivos:** api/sandbox.ts

- Al pedir el estado se registran las operaciones vencidas con su fecha real.
- Abrir dos veces seguidas no duplica nada.
- Si Yahoo devuelve un split, las participaciones se ajustan o la posición queda marcada; nunca se valora mal en silencio.

#### SBX-12 · Feature sandbox y alta de cartera
**Agente:** sonet · **Depende de:** SBX-10

Crear la feature y el formulario inicial.

**Archivos:** src/features/sandbox/ (index.ts, service, alta)

- Sin sesión, muestra la invitación a entrar.
- El usuario elige bróker, capital inicial y aportación mensual.
- Usa ViewTemplate y shared/ui; respeta el sistema visual de AGENTS.md.

#### SBX-13 · Pantalla "Mi cartera"
**Agente:** sonet · **Depende de:** SBX-08, SBX-12

Valor, efectivo, posiciones y métricas.

**Archivos:** src/features/sandbox/

- Una sola tarjeta negra con el valor total.
- Cada posición muestra participaciones, precio medio, precio actual, fecha del precio y resultado.
- Visibles comisiones pagadas e impuestos estimados. Funciona a 375 px de ancho.

#### SBX-14 · Pantalla "Mercado": comprar y vender
**Agente:** sonet · **Depende de:** SBX-12

Buscar en el catálogo y lanzar órdenes.

**Archivos:** src/features/sandbox/

- Antes de confirmar se ven precio, fecha del precio, participaciones, comisión y efectivo resultante.
- Doble clic no duplica la orden (clave de idempotencia).
- Los errores del servidor se explican en español. El componente de la orden debe poder reutilizarse en la campaña.

#### SBX-15 · Historial de operaciones
**Agente:** flash · **Depende de:** SBX-12

Lista de todo lo que ha pasado en la cartera.

**Archivos:** src/features/sandbox/

- Orden por fecha descendente, con tipo, ETF, importe y comisión.
- Estado vacío y vista móvil. Cifras con la clase num y formatCurrency.

#### SBX-16 · Gráfica: tu cartera frente al plan automático
**Agente:** sonet · **Depende de:** SBX-07, SBX-11, SBX-13

Mostrar la evolución diaria de ambas.

**Archivos:** api/sandbox.ts, src/features/sandbox/

- La serie se reconstruye en el servidor con las operaciones y los cierres diarios.
- Tu cartera en azul de datos, el plan en gris, lo aportado discontinuo.
- El texto describe la diferencia sin juzgar las decisiones.

#### SBX-17 · Reiniciar la cartera del sandbox
**Agente:** haiku · **Depende de:** SBX-12

Empezar de cero.

**Archivos:** api/sandbox.ts, src/features/sandbox/

- Pide confirmación. La cartera anterior se archiva, no se borra.

#### SBX-18 · El sandbox pasa a ser la portada
**Agente:** opus · **Depende de:** SBX-13, SBX-14

Reordenar la navegación: Sandbox y Campaña delante; calculadora como herramientas sin registro.

**Archivos:** src/app/ETFSimulator.tsx

- Quien no tiene sesión ve qué es el sandbox y puede usar todas las herramientas actuales.
- No se pierde ninguna vista ni el comportamiento de los planes guardados.
- Barra móvil y escritorio coherentes. El texto dice "simulador con precios de mercado", nunca "trading real".

### Fase 2 · Campaña: máquina del tiempo

#### SBX-03 · Motor del libro (`src/engine/sandbox/ledger.ts`)
- **Derivar el estado**: `deriveLedgerState(operations, options?)` aplica las operaciones en orden de alta y devuelve `{ ok: true, state }` o el rechazo con `index` y `operationId` de la operación inválida (incluye `duplicate` si se repite una `idempotencyKey`). `applyOperation(state, op, options?)` aplica una sola sin mutar el estado de entrada. `appendOperation(operations, op, options?)` es lo que debe llamar la API (SBX-10) antes de guardar: rechaza claves repetidas y valida contra el estado derivado.
- **Validación estricta, sin redondeo silencioso**: importes al céntimo y participaciones a 4 decimales; lo que tenga más decimales, sea ≤ 0, `NaN` o infinito se rechaza (`invalid_amount` / `invalid_shares`). La comisión puede ser 0. En `buy`/`sell`, `amount` debe ser exactamente `roundEur(shares × price)` (usa `orderAmount`). En `dividend`, `netAmount` debe ser `roundEur(amount × (1 − withholding))` y hace falta tener participaciones del ticker.
- **Efectivo**: ninguna operación deja el efectivo en negativo. La compra exige `amount + fee ≤ cash`; la venta cobra su comisión del importe (si no llega, del efectivo); `fee` y `custody` sueltas también exigen efectivo suficiente: **SBX-04/SBX-11 deben limitar o aplazar la custodia** si no hay efectivo, porque una operación así haría inválido el libro.
- **Construir órdenes**: `quoteBuy(state, { ticker, price, fee, shares | budget })` y `quoteSell(state, { ticker, price, fee, shares? })` devuelven `{ ticker, shares, price, amount, fee, cashAfter }` listos para crear la operación (con `budget`, participaciones máximas hacia abajo, comisión incluida; `quoteSell` sin `shares` vende toda la posición). La comisión la calcula el llamador (SBX-04).
- **FIFO**: la venta consume los lotes más antiguos; la comisión de compra de un lote se reparte en proporción a las participaciones que quedan (sin perder céntimos). `consumeFifo(lots, shares)` devuelve `{ consumed, remaining }` para que SBX-05 calcule el coste de lo vendido.
- **Catálogo**: `options.isKnownTicker` (p. ej. `isSandboxTicker`) rechaza compras fuera del catálogo con `unknown_ticker`. El motor no importa el catálogo; `Position.assetClass`/`dividendPolicy` los rellena el llamador y se conservan al aplicar operaciones.
- **Nombre en los avisos (27-12-2026)**: `options.tickerLabel` decide cómo citan un ticker los motivos de rechazo; sin él, se cita el propio ticker. `quoteSell` y `quoteBrokerSell` aceptan `options` como tercer argumento, igual que las compras. Lo usa la máquina del tiempo, cuyos tickers son códigos internos (ver SBX-21); el sandbox y los retos en vivo no lo pasan y citan el ticker real.
- **Valoración**: `valuePositions(state, prices)` valora a mercado y devuelve `missingPrices` (las posiciones sin precio se valoran a coste y se señalan, nunca en silencio).
- **Aritmética**: internamente en céntimos y diezmilésimas enteros; utilidades `roundEur`, `roundShares` y `orderAmount` exportadas.
- **Tests**: `npm run test:sandbox` (`scripts/sandbox/sandbox.test.ts`). Las historias siguientes añaden sus `describe` en ese mismo archivo.

### SBX-19 · Instantánea de series históricas para la campaña
**Agente:** argon · **Depende de:** —

Datos mensuales fijos en EUR para que todos jueguen lo mismo.

**Archivos:** scripts/sandbox/generar-series.mjs, api/_campaign/series.json (nuevos)

- Desde 2006, por clase de activo, usando los ETF de referencia de api/history.ts.
- Las series en USD se convierten a EUR con el cambio de cada mes.
- El archivo vive en el servidor (carpeta con guion bajo) y no entra en el bundle del navegador.
- El script documenta fuente y fecha; informa de los huecos en lugar de rellenarlos.

#### SBX-20 · Niveles y puntuación de la campaña
**Agente:** sonet · **Depende de:** SBX-08

Definir 5 niveles y sus estrellas.

**Archivos:** api/_campaign/levels.ts, src/engine/sandbox/scoring.ts, src/types/sandbox.ts, tests

- Niveles: 2008, 2011, 2013-2017, 2020 y 2022, desbloqueados en orden.
- Capital obligatorio de 10.000 € y 300 € al mes, igual para todos.
- Estrellas: 1 por terminar; 2 por no superar la caída máxima del nivel; 3 por igualar o superar al plan automático.
- Operar más no suma puntos.

#### SBX-21 · API de la máquina del tiempo
**Agente:** opus · **Depende de:** SBX-11, SBX-19, SBX-20

Empezar, avanzar mes a mes y operar sin revelar el futuro.

**Archivos:** api/sandbox.ts, supabase/schema.sql si hace falta guardar estrellas

- El cliente solo recibe precios hasta el mes actual de la partida.
- Fechas y nombres ocultos: "Mes 1", "Bolsa mundial", "Bonos". Precios normalizados a base 100.
- No se puede retroceder. Repetir un nivel crea una partida nueva.
- Al terminar, el servidor calcula estrellas y revela periodo e instrumentos.

#### SBX-22 · Mapa de niveles
**Agente:** sonet · **Depende de:** SBX-21

Elegir nivel y ver el progreso.

**Archivos:** src/features/campana/ (nuevo), src/app/ETFSimulator.tsx

- Muestra niveles bloqueados, superados y mejor resultado.
- Permite continuar una partida a medias.

#### SBX-23 · Pantalla de partida
**Agente:** opus · **Depende de:** SBX-14, SBX-18, SBX-22

Jugar un nivel: gráfica, órdenes y botón de avanzar.

**Archivos:** src/features/campana/, src/shared/ui/ (piezas compartidas con el sandbox)

- Avanza de 1 en 1 o de 3 en 3 meses.
- La orden de compra/venta se comparte vía shared/ui: un feature no importa internos de otro.
- Se juega cómodo en móvil; respeta prefers-reduced-motion.

#### SBX-24 · Resultado del nivel
**Agente:** sonet · **Depende de:** SBX-23

Cerrar la partida con lo ocurrido.

**Archivos:** src/features/campana/

- Revela periodo e instrumentos; compara con el plan automático.
- Cuenta hechos ("vendiste en el mes 7; después el precio subió un 12 %"), sin decir qué debió hacerse.

### Fase 3 · Campaña: retos en vivo

#### SBX-25 · Retos en vivo: definición y evaluación
**Agente:** sonet · **Depende de:** SBX-11, SBX-21

Retos con precios actuales y capital obligatorio de 10.000 €.

**Archivos:** api/_campaign/levels.ts, api/sandbox.ts, src/engine/sandbox/scoring.ts, tests

- Tres retos: 2 semanas (repartir entre 3 clases de activo), 1 mes y 3 meses.
- Se evalúa al consultarlo tras la fecha de fin, con los precios de cierre de esa fecha, aunque se abra más tarde.
- Tras el fin no admite operaciones. Las mismas estrellas que la historia.

#### SBX-26 · Retos en vivo: interfaz
**Agente:** sonet · **Depende de:** SBX-18, SBX-22, SBX-25

Apuntarse, operar, ver los días restantes y el resultado.

**Archivos:** src/features/campana/

- Distingue claramente retos en vivo y máquina del tiempo.
- Un solo reto activo de cada tipo a la vez.

### Fase 4 · Cierre

#### SBX-27 · Textos de niveles y ayudas
**Agente:** haiku · **Depende de:** SBX-20, SBX-24

Explicar comisión, custodia, dividendo, FIFO, caída máxima y plan automático.

**Archivos:** src/features/sandbox/, src/features/campana/

- Frases cortas, en tipo frase, sin emoji y sin recomendaciones.
- El contexto histórico de un nivel solo aparece al terminarlo.

#### SBX-28 · Revisión de trampas y seguridad
**Agente:** opus · **Depende de:** SBX-16, SBX-17, SBX-21, SBX-25

Intentar romper el sandbox y la campaña.

**Archivos:** api/sandbox.ts, supabase/schema.sql

- Probado: precio falso, peticiones simultáneas, operar en cartera ajena, ver meses futuros, operar en reto terminado.
- Cada fallo encontrado se corrige con un test o se anota como riesgo aceptado.
- Anotado el riesgo de operar con precio atrasado fuera de horario y cómo afecta a los retos.

#### SBX-29 · Revisión de cumplimiento
**Agente:** haiku · **Depende de:** SBX-24, SBX-26, SBX-27

Revisar todos los textos nuevos contra las reglas de producto.

**Archivos:** src/features/

- Ningún texto recomienda ni promete rentabilidad.
- Aviso visible de simulador educativo con dinero ficticio en sandbox y campaña.
- Lista para revisión humana de los textos con implicación legal.

#### SBX-30 · Documentación y limpieza
**Agente:** flash · **Depende de:** SBX-28, SBX-29

Dejar AGENTS.md y README al día.

**Archivos:** AGENTS.md, README.md, .env.example

- Describe features, api/sandbox.ts, tablas y el nuevo enfoque de la web.
- Corrige lo desfasado de AGENTS.md (noticias, casos de uso, holdings y tests).

## Contratos entre historias
Completar cuando una historia fija una decisión que otra necesita.

### SBX-01 · Tipos del libro (`src/types/sandbox.ts`, reexportado desde `src/types/index.ts`)
- **Fuente de verdad**: solo `LedgerOperation[]` (unión discriminada por `type`: `deposit`, `buy`, `sell`, `fee`, `custody`, `dividend`). Las operaciones son inmutables y solo se añaden. `LedgerState` (efectivo, posiciones, lotes y totales) se deriva siempre de ellas; no se persiste como dato original.
- **Unidades**: importes en EUR con 2 decimales (`EUR_DECIMALS`); participaciones con 4 (`SHARES_DECIMALS`); precio en EUR por participación. Tasas como fracción (`withholding: 0.19`).
- **Comisión de orden**: va dentro de `buy`/`sell` (`fee`); `amount` es el importe bruto (participaciones × precio). Una operación `fee` suelta es para comisiones no ligadas a una orden.
- **Dividendo**: `amount` bruto, `withholding` fracción, `netAmount` entra en efectivo; `exDate` identifica el evento (idempotencia, SBX-06).
- **Idempotencia**: toda operación lleva `idempotencyKey`.
- **Lotes FIFO** (`FifoLot`): referencian la operación `buy` de origen y guardan participaciones restantes, precio y comisión proporcional.
- **Rechazos**: `ApplyOperationResult` devuelve `{ ok: false, code, reason }` con `reason` en español.
- **Cartera** (`SandboxPortfolio`): `mode` = `sandbox | campaign_history | campaign_live`, `brokerId` (string de `BROKER_CONFIGS`), `level`, `simulatedMonth`, `status` = `active | finished | archived`.

### SBX-02 · Catálogo cerrado (`src/data/sandboxCatalog.ts`)
- **Lista cerrada**: `SANDBOX_CATALOG` (`readonly SandboxCatalogEtf[]`, 29 instrumentos: 27 ETFs UCITS + 2 ETCs físicos de oro), `SANDBOX_CATALOG_BY_TICKER`, `getSandboxEtf(ticker)` e `isSandboxTicker(ticker)`.
- **Campos**: `ticker`, `yahooSymbol` (símbolo exacto en bolsa europea en EUR: `.DE`, `.MI`, `.AS`, `.PA`), `isin`, `name`, `issuer`, `assetClass` (`AssetClass`), `ter` (porcentaje como número, p. ej. `0.14` = 0,14 %), `dividendPolicy` (`'acc' | 'dist'`) y `description`.
- **Cobertura**: las 7 clases de activo, sin apalancados ni inversos, con 7 ETFs de distribución (`VWRL`, `VUSA`, `IUSA`, `EQQQ`, `VHYL`, `IEAC`, `EUNH`).
- **Verificación**: `node scripts/sandbox/verificar-catalogo.mjs` comprueba integridad y precio en vivo en EUR en Yahoo Finance.

### SBX-06 · Dividendos (`src/engine/sandbox/dividends.ts`)
- **Evento**: `DividendEvent { ticker, exDate, amountPerShare (bruto en EUR), payDate? }`. De dónde salen los eventos lo decide SBX-11.
- **Quién cobra**: solo las participaciones con `executedAt` **estrictamente anterior** a `exDate` (compra el día ex = no cobra; venta antes de la ex = no cobra). `sharesHeldBefore(operations, ticker, exDate)`.
- **Operación**: `resolveDividend` / `planDividends(operations, events, { portfolioId, isDistributing? })` devuelven `DividendOperation` con `amount` bruto = `roundEur(participaciones × amountPerShare)`, `withholding: 0.19` (`DIVIDEND_WITHHOLDING`) y `netAmount` neto; `executedAt = payDate ?? exDate`; `exDate` normalizada a ISO UTC. Las omitidas van en `skipped` con `reason` (`invalid_event`, `not_distributing`, `no_shares`, `zero_amount`, `already_registered`) y mensaje en español.
- **Idempotencia**: clave determinista `dividend:<ticker>|<exDate ISO UTC>` (`dividendIdempotencyKey`). Un evento ya presente en el libro (mismo ticker y mismo instante ex) se omite, así que SBX-11 puede volver a pasar todos los eventos en cada apertura. La base de datos también rechaza el mismo ticker + `ex_date` con otra clave.
- **Impuestos**: `summarizeDividendWithholding(operations)` devuelve bruto, retención y neto, total y por año natural UTC de `executedAt`; SBX-05 puede usarlo o leer `amount`/`netAmount`/`withholding` de cada operación.
- **Posición ya vendida**: el libro (`appendOperation`, `deriveLedgerState`) admite el dividendo si la posición sigue abierta **o** si había participaciones antes de `exDate`, porque Yahoo puede publicarlo después de la venta. `applyOperation` no recibe el libro y sigue exigiendo la posición abierta. `sharesHeldBefore` está en `ledger.ts` y se reexporta desde `dividends.ts`. La RPC ya lo permitía: solo comprueba participaciones en las ventas.

### SBX-19 · Instantánea de series históricas (`api/_campaign/series.json`)
- Ubicación: `api/_campaign/series.json` (solo servidor; la carpeta `_campaign` impide que Vercel lo exponga como función y no entra en el bundle de Vite).
- Estructura principal:
  - `generado` (ISO), `fechaInstantanea` (`YYYY-MM-DD`), `fuente` (origen, método, símbolo FX `EURUSD=X`, fórmula `precioEur = precioUsd / eurusdDelMes`, notas).
  - `rango`: `{ desde: "2006-01", hasta: "2026-11", totalMeses: 251 }`.
  - `resumenHuecos`: `{ politica: "sin_relleno", cambioEurUsd, seriesConHuecos }`.
  - `meses`: `string[]` (`YYYY-MM` estrictamente ordenado, sin el mes en curso).
  - `cambioEurUsd`: `(number | null)[]` alineado con `meses` (USD por 1 EUR, 6 decimales).
  - `series`: diccionario por `AssetClass` (`global_equity`, `sp500`, `tech`, `bonds`, `gold`, `defensive_equity`, `cash`), cada una con `ticker`, `divisaOrigen`, `tipoPrecio`, `primerMesConDato`, `ultimoMesConDato`, `mesesConDato`, `huecos` (`string[]`) y `preciosEur` (`(number | null)[]`, 4 decimales, alineado con `meses`, basado en `adjclose`).
- Huecos reales sin rellenar (relevante para SBX-20/21):
  - `global_equity` (`ACWI`): 26 meses sin dato (`2006-01..2008-02`); empieza en `2008-03`.
  - `cash` (`BIL`): 16 meses sin dato (`2006-01..2007-04`); empieza en `2007-05`.
  - Resto (`sp500`, `tech`, `bonds`, `gold`, `defensive_equity`) y `EURUSD=X`: 0 huecos (`2006-01..2026-11`).

### SBX-09 · Tablas y escritura atómica (`supabase/schema.sql`, sección 5)
- **Tablas**: `sandbox_portfolios` (equivale a `SandboxPortfolio` en snake_case: `mode`, `broker_id`, `initial_capital`, `monthly_contribution`, `level`, `simulated_month`, `status`, más `creation_key`) y `sandbox_operations` (equivale a `LedgerOperation`: `type`, `executed_at`, `idempotency_key`, `ticker`, `shares`, `price`, `amount`, `fee`, `withholding`, `net_amount`, `ex_date`). Un usuario puede tener varias carteras; la base de datos **no** limita a una cartera activa por modo: lo decide la API (SBX-10/17/26).
- **Restricciones**: `level` solo fuera de `sandbox`; `simulated_month` (≥ 1) solo en `campaign_history`. Cada tipo de operación tiene sus campos obligatorios y prohibidos (`deposit`/`fee`/`custody` sin ticker ni fee; `buy`/`sell` con ticker, `shares` y `price` > 0; `dividend` con ticker, `withholding` en [0, 1), `net_amount` ≤ `amount` y `ex_date`).
- **Columnas calculadas**: `cash_delta` (deposit +amount, buy −(amount+fee), sell amount−fee, fee/custody −amount, dividend +net_amount) y `shares_delta` (buy +shares, sell −shares). El efectivo es `sum(cash_delta)`; el motor (SBX-03) debe dar el mismo resultado.
- **Lectura**: el navegador lee sus filas con RLS (`auth.uid() = user_id`). **No hay escritura de cliente**: ni políticas ni permisos de `insert/update/delete` para `anon`/`authenticated`.
- **Escritura**: solo `service_role` (api/sandbox.ts) mediante dos funciones RPC que devuelven `jsonb` (nunca lanzan error por reglas de negocio):
  - `sandbox_create_portfolio(p_user_id, p_creation_key, p_mode, p_broker_id, p_initial_capital, p_monthly_contribution = 0, p_level = null, p_simulated_month = null, p_started_at = now())` → `{ ok: true, portfolioId, created }` o `{ ok: false, code: 'invalid_portfolio', reason }`. Crea la cartera y el `deposit` del capital inicial (clave `initial-deposit`) en la misma transacción. Repetir la misma `p_creation_key` devuelve la cartera existente con `created: false`.
  - `sandbox_append_operations(p_portfolio_id, p_user_id, p_operations jsonb)` → `{ ok: true, cash, inserted: [{ id, idempotencyKey }], duplicates: [idempotencyKey] }` o `{ ok: false, code, reason, idempotencyKey }`. `p_operations` es un array de operaciones en camelCase como en `src/types/sandbox.ts`, sin `id` ni `portfolioId`; se aplican en orden. Bloquea la cartera (`FOR UPDATE`), comprueba dueño y `status = 'active'`, y rechaza el lote entero si el efectivo o las participaciones de un ticker quedan en negativo tras cualquier operación. Una clave ya registrada no se inserta (va en `duplicates`) y no cuenta como error.
  - Códigos de rechazo: `portfolio_not_found`, `portfolio_not_active`, `invalid_operation`, `invalid_amount`, `invalid_shares`, `insufficient_cash`, `insufficient_shares`, `duplicate` (mismo dividendo `ticker` + `exDate` con otra clave). `reason` va en español.
- **Redondeo**: la base de datos no redondea. Un importe con más de 2 decimales o unas participaciones/precio con más de 4 se rechazan; el motor debe redondear antes de enviarlos.
- **Inmutabilidad**: un trigger impide `update` en `sandbox_operations`, también con la clave de servicio. Las carteras sí se actualizan (`status`, `simulated_month`) con un `update` directo del servidor.
- **Baja de cuenta**: todo se borra en cascada desde `auth.users`.

### SBX-08 · Métricas (`src/engine/sandbox/metrics.ts`)
- **Entrada**: `LedgerOperation[]` y `ValuationPoint[]` (`{ date, value }`): valor total (efectivo + posiciones a mercado) tras aplicar las operaciones con `executedAt <= date`. Quien llame (SBX-13, SBX-16, SBX-20) construye la serie con `valuePositions` y los cierres diarios; si hay `missingPrices`, debe señalarlo.
- **TWR**: `timeWeightedReturn(ops, valuations)` encadena `(valor_final − ingresado_en_el_tramo) / valor_inicial`; los depósitos del tramo `(prev, cur]` se consideran al final. Índice base 100 en la primera valoración con saldo. Comisiones y custodia reducen la rentabilidad. Valores negativos/no finitos o fechas inválidas lanzan `Error`. Rentabilidades y caídas son **fracciones**.
- **Caída máxima**: `maxDrawdown(series)` sobre el índice del TWR → `{ depth (fracción positiva), peakDate, troughDate, recoveryDate | null }`. Es la cifra que SBX-20 compara con el límite del nivel.
- **Costes**: `summarizeCosts(ops, estimatedTaxes = 0)` → `{ fees (órdenes + sueltas), custody, estimatedTaxes, total, dividendWithholding }`. Los impuestos estimados los pasa el llamador (SBX-05); `dividendWithholding` es informativo y no entra en `total`.
- **Todo junto**: `computePortfolioMetrics(ops, valuations, { estimatedTaxes? })` → `{ returns, maxDrawdown, costs, totalDeposited, gain }`.

### SBX-05 · Impuestos estimados (`src/engine/sandbox/taxes.ts`, tipos en `src/types/sandbox.ts`)
- **Entrada**: `estimateTaxes(operations, options?)` recibe el mismo `LedgerOperation[]` que `deriveLedgerState` (en orden de alta) y devuelve `{ ok: true, estimate: TaxEstimate }` o el mismo rechazo del motor si el libro es inválido. Es puro y se puede llamar en el servidor (SBX-10/11) o en el navegador.
- **Salida** (`TaxEstimate`): `realized` (una `RealizedGain` por venta, con los lotes FIFO consumidos y su coste), `years` (un `TaxYearSummary` por año natural con ganancias, pérdidas, dividendos, custodia deducida, compensación, base, cuota, retenciones y `provision`), `totalTax`, `totalWithholdings` y `provision`.
- **Provisión**: `estimate.provision` es lo que resta del valor neto; el efectivo no cambia. Valor neto = `netValueAfterTaxes(valuePositions(state, prices).totalValue, estimate)`. SBX-08 suma `estimate.provision` como "impuestos estimados totales"; SBX-13 la muestra junto al texto `TAX_ESTIMATE_NOTE` (indica que es una estimación simplificada).
- **Reglas**: FIFO con la comisión de compra en el coste y la de venta restada del valor de transmisión. Año natural en hora de Madrid (`taxYear`). Las pérdidas compensan ganancias del mismo año y, si queda saldo negativo, dividendos hasta el 25 %; no se arrastran a años siguientes. Dividendos por su bruto; la custodia se deduce solo hasta los dividendos del año; la retención (`amount − netAmount`) se resta de la cuota y su exceso no suma al valor neto. `deposit` y `fee` suelta no tienen efecto fiscal.
- **Tramos**: `SAVINGS_TAX_BRACKETS` (19/21/23/27/30 % con cortes en 6.000, 50.000, 200.000 y 300.000 €, vigente desde 2025, fuente AEAT citada en el archivo). Se aplica a todos los años, también a los niveles históricos de la campaña. `savingsTax(base)` calcula la cuota de una base.
- **Fuera del cálculo** (estimación simplificada): regla de los dos meses, arrastre de pérdidas a 4 años, otras rentas del usuario e impuestos latentes de las posiciones sin vender.

### SBX-04 · Comisiones del bróker (`src/engine/sandbox/fees.ts`)
- **Orden manual**: `calculateOrderFee(brokerId, 'buy' | 'sell', amount, { isPromoEligible? })` devuelve la comisión al céntimo para pasarla a `quoteBuy`/`quoteSell`. ING: 3 € + 0,1 % (0 € solo en compras con `isPromoEligible`; la venta siempre paga); MyInvestor 0,12 %; Trade Republic 1 € por orden manual (no usa la regla de `brokers.ts`, que es la del plan de ahorro); banca tradicional 12 €. Bróker desconocido o importe ≤ 0 lanzan error.
- **Custodia por trimestre natural (UTC)**: `calendarQuarterOf(iso)`, `calendarQuarter(año, n)`, `previousQuarter`. `calculateCustodyForQuarter({ brokerId, quarter, operations, portfolioValue, etfCount })`. ING Plan Activo no paga si hay al menos una `buy` o `sell` en el trimestre (ingresos, dividendos, comisiones y custodia no cuentan); si no, 4,84 € por ETF con participaciones a cierre. `ing_inactive` siempre paga. Banca tradicional: máx(5 €, 0,20 % / 4 del valor).
- **Sin efectivo**: `limitCustodyToCash(amount, cash)` devuelve `{ charge, deferred }`; SBX-11 cobra `charge` como operación `custody` y arrastra `deferred` al siguiente trimestre (decisión de SBX-04: se aplaza, no se pierde ni se deja el libro inválido).
- `brokers.ts` y `simulation.ts` no se tocan: `runSimulation` da los mismos resultados.

### SBX-20 · Niveles y puntuación de la campaña (`api/_campaign/levels.ts`, `src/engine/sandbox/scoring.ts`, `src/types/sandbox.ts`)
- **Separación cliente/servidor**: `src/` no importa de `api/_campaign/`. Los tipos compartidos y constantes (`CAMPAIGN_INITIAL_CAPITAL = 10_000`, `CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION = 300`, `CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION = 0`, `CAMPAIGN_HISTORY_LEVEL_IDS`, `CAMPAIGN_LIVE_CHALLENGE_IDS`) viven en `src/types/sandbox.ts` (reexportado por `src/types/index.ts`). Las etiquetas anónimas canónicas (`CAMPAIGN_ASSET_LABELS` y `CAMPAIGN_ASSET_OPTIONS`: `"Bolsa mundial"`, `"S&P 500"`, `"Tecnología"`, `"Bonos"`, `"Oro"`, `"Bolsa defensiva"`, `"Monetario"`) y el motor puro viven en `src/engine/sandbox/scoring.ts`. Las fechas reales y textos revelados viven solo en `api/_campaign/levels.ts`.
- **5 niveles históricos (`CAMPAIGN_HISTORY_LEVELS`)**: todos con `10.000 €` iniciales, `300 €/mes`, las 7 clases de activo y **0 huecos `null`** en `api/_campaign/series.json`:
  1. `'nivel_1'` (2008, `order: 1`, `2008-03..2009-12`, 22 meses, `maxDrawdownLimit: 0.30`): arranca en `2008-03` —primer mes con dato de `ACWI` (`global_equity`) sin rellenar huecos (SBX-19)— y captura el pico de mayo de 2008, la quiebra de Lehman Brothers en otoño de 2008, el suelo de febrero-marzo de 2009 (caída de `global_equity` del ~40,7 % en EUR) y el rebote inicial.
  2. `'nivel_2'` (2011, `order: 2`, `2011-01..2012-12`, 24 meses, `maxDrawdownLimit: 0.15`): crisis de deuda de la eurozona (caída de `global_equity` del ~18,0 % en EUR).
  3. `'nivel_3'` (2013-2017, `order: 3`, `2013-01..2017-12`, 60 meses, `maxDrawdownLimit: 0.16`): expansión tranquila (+82,5 % en `global_equity` en EUR con corrección puntual del ~13,9 % en 2015; oro −30,3 %).
  4. `'nivel_4'` (2020, `order: 4`, `2020-01..2021-12`, 24 meses, `maxDrawdownLimit: 0.20`): desplome mensual del ~19,9 % en pandemia y rápido rebote.
  5. `'nivel_5'` (2022, `order: 5`, `2022-01..2023-12`, 24 meses, `maxDrawdownLimit: 0.11`): subida de inflación y tipos con caída simultánea de bolsa (~11,7 %), bonos (~11,4 %) y tecnología (~23,2 %).
- **Ocultación durante la partida (para SBX-21/24/27/28)**: antes de terminar (`status === 'active'`), la API solo debe enviar `toPublicCampaignLevel(level)` / `listPublicCampaignHistoryLevels()` (`CampaignLevelPublicMeta`: `"Nivel 1"`..`"Nivel 5"`, sin `startMonth`, `endMonth` ni `reveal`). `level.reveal` (`CampaignLevelRevealMeta`: `periodLabel`, `historicalTitle`, `historicalContext`, `revealedInstruments`) se envía únicamente con `status === 'finished'`. Nota para SBX-21/28: `id` (`'2008'`, `'2011'`, etc.) se guarda en `sandbox_portfolios.level`; la interfaz debe mostrar `publicTitle` (`"Nivel 1"`..`"Nivel 5"`) hasta finalizar.
- **Compatibilidad con retos en vivo (SBX-25)**: `CampaignLevelPublicMeta` soporta `kind: 'history' | 'live'`, `durationMonths: number | null`, `durationDays: number | null` y `minAssetClasses?: number`; `evaluateCampaignScore` y `scoreCampaignPortfolio` aplican la misma regla de estrellas.
- **Regla exacta de estrellas (`CampaignStars = 0 | 1 | 2 | 3`, progresiva/acumulativa)**:
  - `0`: partida no terminada (`!completed`); `criteria` devuelve `{ completed: false, withinDrawdownLimit: false, beatBenchmark: false }`.
  - `1`: partida terminada (`completed`), pero superó el límite de caída (`userMaxDrawdown > maxDrawdownLimit`, usando `maxDrawdown(twr.series).depth` de SBX-08 con tolerancia `1e-9`). Si aun así batió al plan automático, `stars` sigue siendo `1` (no superó el control de riesgo del nivel) y `criteria.beatBenchmark` queda en `true` para que SBX-24 pueda describir el hecho.
  - `2`: partida terminada y `userMaxDrawdown <= maxDrawdownLimit`, pero `roundEur(userFinalValue) < roundEur(benchmarkFinalValue)`.
  - `3`: partida terminada, `userMaxDrawdown <= maxDrawdownLimit` y `roundEur(userFinalValue) >= roundEur(benchmarkFinalValue)`.
  - **Operar más no suma ni resta puntos**: el recuento de operaciones no interviene en `evaluateCampaignScore` ni en `scoreCampaignPortfolio`.
- **Desbloqueo secuencial**: `bestStarsByLevel(attempts)`, `buildCampaignProgress(bestStars, orderedLevelIds?)`, `isCampaignLevelUnlocked`, `nextUnlockedCampaignLevel` y `totalCampaignStars`. El nivel 1 está abierto de inicio; el nivel `N+1` exige que el nivel `N` esté desbloqueado y tenga `bestStars >= 1` (prefijo contiguo sin saltos).

### SBX-10 · API del sandbox (`api/sandbox.ts`, `api/_sandbox/*`, `src/engine/sandbox/orders.ts`)
- **Único endpoint**: `GET | POST /api/sandbox` con parámetro `action` (query o cuerpo JSON). Los módulos internos `api/_sandbox/{service,quotes,store}.ts` no consumen funciones serverless en Vercel (carpeta `_sandbox`). Compatible tanto con Vercel (`req.body` pre-parseado) como con `npm run dev` en `vite.config.ts` (stream `IncomingMessage`).
- **Autenticación**: cabecera obligatoria `Authorization: Bearer <token>` validada en servidor con `supabase.auth.getUser(token)`; cualquier `userId` del cliente se ignora. Persistencia vía `SUPABASE_SERVICE_ROLE_KEY` llamando a las RPC `sandbox_create_portfolio` y `sandbox_append_operations` (SBX-09).
- **Precio en servidor**: consulta Yahoo Finance por `yahooSymbol` de `SANDBOX_CATALOG`, redondea a 4 decimales, exige `currency === 'EUR'` y `price > 0` finito, e ignora cualquier precio o comisión del cliente. Con mercado cerrado devuelve el último cierre junto con `priceAsOf`, `marketState` e `isMarketOpen`.
- **Órdenes puras (`src/engine/sandbox/orders.ts`)**: `quoteBrokerBuy` (resuelve por búsqueda binaria el punto fijo exacto `orderAmount(shares, price) + calculateOrderFee(...) <= budget` o valida `shares` exactas) y `quoteBrokerSell` (parcial o posición completa si se omite `shares`). Reutilizable en la previsualización de SBX-14.
- **Acciones HTTP**:
  - `create` (`POST`): `{ action: 'create', brokerId, initialCapital, monthlyContribution?, creationKey }` → `201` (o `200` si `creationKey` ya existía con `created: false`). Si el usuario ya tiene otra cartera `sandbox` activa con distinta `creationKey`, rechaza con `409 active_portfolio_exists` (para empezar de nuevo, SBX-17 archivará la activa).
  - `state` / `get` (`GET` o `POST`): devuelve `{ ok: true, portfolio, operations, state, valuation, taxes, taxNote, accrual }` (o campos en `null` si aún no tiene cartera activa). Ejecuta antes el hook `accrueOnOpen` preparado para que SBX-11 conecte el devengo.
  - `buy` (`POST`): `{ action: 'buy', ticker, shares | budget, idempotencyKey }` → `{ ok: true, duplicate, operation, priceInfo, portfolio, operations, state, valuation, taxes, taxNote, accrual }`.
  - `sell` (`POST`): `{ action: 'sell', ticker, shares?, sellAll?, idempotencyKey }` → mismo formato que `buy`.
  - `quote` (`GET` o `POST`): `{ action: 'quote', tickers }` (coma-separados en query o array en JSON) → `{ ok: true, quotes }` para que SBX-14 previsualice precios en EUR antes de confirmar.
- **Idempotencia de las órdenes** (sandbox, campaña y retos en vivo): misma `idempotencyKey` y misma orden → `200` con `duplicate: true`, sin volver a operar. Misma clave con otro lado, ETF, importe o número de participaciones → `409 duplicate`. Lo decide `isSameManualOrder` (`orders.ts`): el libro no guarda si se pidió un importe, unas participaciones o la posición entera, así que recalcula las participaciones con el precio y el bróker de la operación registrada.
- **Errores**: `{ ok: false, code, error, reason }` en español (`401 unauthorized`, `400 invalid_* / insufficient_* / unknown_ticker`, `409 active_portfolio_exists / duplicate`, `422 invalid_currency`, `502 price_unavailable`).

### SBX-07 · Aportaciones mensuales y plan automático (`src/engine/sandbox/contributions.ts`, `src/engine/sandbox/benchmark.ts`)
- **Aportaciones mensuales** (`contributions.ts`):
  - `planContributions({ portfolioId, startedAt, asOf, monthlyContribution, existingOperations? })` → `{ operations: DepositOperation[], skippedKeys: string[], dueCount: number }`. Si `monthlyContribution <= 0`, devuelve `{ operations: [], skippedKeys: [], dueCount: 0 }`.
  - **Inicio efectivo**: `resolvePortfolioStartedAt(portfolio, operations?)` toma `executedAt` de `initial-deposit` (`INITIAL_DEPOSIT_KEY`) si existe —imprescindible en la máquina del tiempo, donde `createdAt` es la hora real y `initial-deposit.executedAt` la simulada— y si no, `portfolio.createdAt`.
  - **Calendario e idempotencia**: el primer vencimiento es al cumplirse 1 mes desde `startedAt` (`monthIndex = 1`), en UTC y anclado al día/hora de `startedAt` con ajuste a fin de mes sin deriva (`31 ene → 28/29 feb → 31 mar → 30 abr`; `contributionDueDate`, `dueContributionSchedule`). Cada vencimiento en `(startedAt, asOf]` lleva su `executedAt` real de vencimiento y la clave determinista `contribution:YYYY-MM` (`contributionIdempotencyKey`), en biyección 1:1 con `monthIndex`. SBX-11 puede pasar `existingOperations` en cada apertura y enviar `plan.operations` a `sandbox_append_operations`: abrir varias veces o tras meses sin entrar nunca duplica ingresos.
- **Plan automático de referencia** (`benchmark.ts`):
  - **Instrumento**: `BENCHMARK_TICKER = 'VWCE'` (`BENCHMARK_ETF`, verificado contra `SANDBOX_CATALOG`, `yahooSymbol: 'VWCE.DE'`, acumulación).
  - **Construcción**: `buildBenchmarkFromOperations({ brokerId, userOperations, resolvePrice, asOf?, includeCustody?, feeOptions? })` y `buildBenchmark({ brokerId, deposits, resolvePrice, ... })` → `{ ticker, brokerId, operations, state, skippedBuys, deferredCustody }`. Replica todos los `deposit` en las mismas fechas e importes (`extractDeposits`), garantizando `benchmark.state.totalDeposited === userState.totalDeposited`. `operations` es un `LedgerOperation[]` 100 % válido para `deriveLedgerState` y sin saldo negativo en ningún paso.
  - **Comisiones y decisión sobre Trade Republic**: cada compra usa `quoteBenchmarkBuy` (punto fijo exacto sobre `quoteBuy` + `calculateBenchmarkOrderFee`), dejando los céntimos sobrantes —o el ingreso entero si no cubre la comisión o falta precio— en efectivo para sumarse a la siguiente compra. Por defecto aplica `calculateOrderFee(brokerId, 'buy', amount)` de SBX-04 en todos los brókers (**incluido `1 €` por orden en `traderepublic`**), porque el usuario en el simulador solo dispone de órdenes individuales y así quien invierta pasivamente cada ingreso en `VWCE` en las mismas fechas empata exactamente a `0,00 €` con el benchmark (invariante necesario para la 3.ª estrella de SBX-20). Si algún llamador quiere simular `0 €` de Sparplan programado, existe la opción explícita `feeOptions.tradeRepublicSavingsPlanFree = true`. Al cierre de cada trimestre natural vencido `<= asOf` aplica `calculateCustodyForQuarter` + `limitCustodyToCash`.
  - **Precios y series para SBX-11, SBX-16 y SBX-20**: `createPriceResolver(points, { fallbackToEarliest? })` resuelve el último cierre disponible `<= at`; `valueLedgerAt(operations, date, prices)` valora cualquier libro en un corte; `buildValuationSeries(operations, timeline)` y `valueBenchmarkSeries(benchmark, vwcePrices)` devuelven `{ points: LedgerValuationSnapshot[], hasMissingPrices }` donde cada punto extiende `ValuationPoint` (`{ date, value, cash, positionsValue, totalDeposited, missingPrices }`), listo para pintar las tres curvas de SBX-16 (cartera, plan automático y capital aportado) y para pasar `points` directamente a `computePortfolioMetrics` (SBX-08) en SBX-13 y SBX-20.

### SBX-11 · Devengo al abrir (`src/engine/sandbox/accrual.ts`, `api/_sandbox/accrual.ts`, `api/_sandbox/quotes.ts`)
- **Activación y alcance**: conectado por defecto como `accrueOnOpen` en `api/_sandbox/service.ts` (y con proveedor Yahoo real en `api/sandbox.ts`). Se ejecuta al consultar `state` / `get`, antes de `buy` / `sell` (para operar siempre con el efectivo devengado real y cobrar dividendos con `exDate <= now` antes de cerrar una posición) y en reintentos idempotentes de `create`. Solo aplica cuando `shouldAccruePortfolio(portfolio)` es `true` (`mode === 'sandbox' && status === 'active'`); la campaña histórica y los retos en vivo controlan su reloj en SBX-21 y SBX-25.
- **Orden cronológico, fechas reales e idempotencia**: `planPortfolioAccrual` genera todas las operaciones vencidas hasta `now` en orden cronológico real (con el mismo desempate por tipo que `sortOperationRows` en `mappers.ts`), las valida una a una con `appendOperation` (SBX-03) y `deriveLedgerState`, y `accrueSandboxPortfolioOnOpen` las persiste en un **único llamado atómico** a `store.appendOperations` (`sandbox_append_operations` con bloqueo `FOR UPDATE`):
  - **Aportaciones mensuales**: `resolvePortfolioStartedAt` + `planContributions` (SBX-07), `executedAt = dueAt` y clave `contribution:YYYY-MM`.
  - **Dividendos**: eventos de ETFs con `dividendPolicy === 'dist'` que hayan estado en cartera (`planDividends`, SBX-06), omitiendo `payDate` para que `executedAt = exDate`, con clave `dividend:<ticker>|<exDate ISO UTC>`. Incluye los de posiciones ya vendidas si se tenían antes de la fecha ex (SBX-06).
  - **Custodia trimestral**: por cada trimestre natural cerrado `< calendarQuarterOf(now)` (`closedQuartersBetween`), fechada en el último milisegundo del trimestre `YYYY-MM-DDT23:59:59.999Z` (`quarterClosingIso`) y clave `custody:YYYY-QN` (`custodyIdempotencyKey`). Usa `calculateCustodyForQuarter` + `limitCustodyToCash` (SBX-04): si falta efectivo, cobra solo lo disponible (sin insertar operación si `charge === 0`) y arrastra `deferred` de forma determinista al siguiente trimestre cerrado; el saldo pendiente actual se expone en `accrual.deferredCustody` y `accrual.warnings`.
- **Proveedor Yahoo de eventos corporativos (`createYahooCorporateEventsProvider` en `api/_sandbox/quotes.ts`)**: inyectable vía `SandboxServiceDeps.events`; consulta `yahooFinance.chart(yahooSymbol, { period1, period2, interval: '1d', events: 'div,splits' }, { validateResult: false })` y valida con `validateYahooCorporateEvents` que `meta.currency === 'EUR'`. Si Yahoo devuelve otra divisa o falla la red, omite los eventos de ese ETF con aviso explícito en `accrual.warnings` sin inventar tipo de cambio ni tumbar la lectura de `state`.
- **Decisión sobre splits (`CorporateSplitEvent`, `SplitWarning` en `src/types/sandbox.ts`)**: como `sandbox_operations` es inmutable en base de datos (`before update` trigger), las participaciones grabadas en `state.positions` no se reescriben. Cuando Yahoo informa de un split (`numerator / denominator !== 1` y `date <= now`) posterior a la adquisición (`lot.acquiredAt < split.date`) de algún lote abierto:
  - `detectPositionSplits` construye un `SplitWarning` por posición afectada (`{ ticker, recordedShares, adjustedShares, factor, splits, message }`), expuesto tanto en `accrual.splitWarnings` como en `valuation.splitWarnings` (además del texto en `accrual.warnings`) para que SBX-13 lo muestre claramente junto a la posición.
  - `valuePositionsWithSplits` valora la posición abierta multiplicando `adjustedShares × price` (en lugar de `recordedShares × price`), de modo que `valuation.positionsValue`, `totalValue` y `netValue` nunca sufran una caída/subida ficticia en silencio tras un split o contrasplit.

### SBX-12 · Feature sandbox y alta de cartera (src/features/sandbox/)
- **Punto de entrada único (`src/features/sandbox/index.ts`)**: exporta `SandboxView`, `SandboxGuestInvite`, `SandboxCreateForm`, `sandboxService` (junto con `getSandboxState`, `createSandboxPortfolio`, `buySandboxEtf`, `sellSandboxEtf`, `getSandboxQuotes`, `translateSandboxError` y `SandboxServiceError`) y todos los tipos de `types.ts`. Respeta `eslint-plugin-boundaries` importando de `../../shared/ui`, `../../shared/lib` (`supabase`), `../../shared/utils`, `../cuentas`, `../../data/brokers` y `../../types` (nunca de `@supabase/supabase-js`, `src/app/` ni `api/`).
- **Cliente HTTP tipado (`services/sandboxService.ts`)**: obtiene el `access_token` actual mediante `supabase.auth.getSession()`, envía `Authorization: Bearer <token>` a `/api/sandbox` y traduce errores `{ ok: false, code, reason }` y fallos de red a `SandboxServiceError` con mensajes claros en español.
- **Invitación sin sesión (`components/SandboxGuestInvite.tsx`)**: explica de forma educativa el simulador con precios de mercado en euros y dinero ficticio (sin lenguaje de "trading real" ni recomendaciones) e invita a iniciar sesión o crear cuenta abriendo `AuthModal` (de `src/features/cuentas`) o llamando a `onOpenAuth` si se delega desde un contenedor superior.
- **Alta inicial (`components/SandboxCreateForm.tsx`)**: cuando el usuario tiene sesión y `portfolio === null`, permite elegir bróker de `BROKER_CONFIGS` (mostrando de forma objetiva la comisión de orden manual —incluido `1 €` en Trade Republic según SBX-04— y la regla de custodia), capital inicial (`> 0`, por defecto `10.000 €`) y aportación mensual (`>= 0`, por defecto `300 €`), ambos hasta `100.000.000 €`. Un valor no válido (negativo, con letras o fuera de rango, y también un capital vacío) no se ajusta en silencio: muestra el error junto al campo y no envía nada (`BufferedNumberInput` con `invalidMode="reject"`, `parseNumberInput` y `constants/createLimits.ts`). Las calculadoras conservan el ajuste al rango (`clamp`). Genera una `creationKey` idempotente estable por intento de envío/configuración, bloquea el doble clic y entrega el `ActivePortfolioSnapshot` creado mediante `onCreated`.
- **Cambio de cuenta sin recargar**: `SandboxView` y `CampanaView` montan su contenido con `key={accountScopeKey(auth.user?.id)}`, de modo que nada de una cuenta sigue a la vista tras cerrar sesión, y `createRequestGuard` descarta las respuestas que llegan tarde (ambos en `src/shared/utils`). Toda vista nueva con datos de cuenta debe hacer lo mismo.
- **Vista principal y puntos de extensión (`components/SandboxView.tsx` y `types.ts`)**: ensamblada con `ViewTemplate.Root`, `ViewTemplate.Header` y `ViewTemplate.Section` y pestañas internas `Tabs.Root` (`portfolio`, `market`, `history`). Exporta `SandboxPanelProps` (`{ snapshot, onSnapshotChange, onReload, onNavigateSection }`) y los slots opcionales en `SandboxViewProps` (`renderPortfolioPanel`, `renderMarketPanel`, `renderHistoryPanel`, `renderHeaderActions`, `onOpenAuth`, `initialSection`):
  - **SBX-13 ("Mi cartera")** y **SBX-16 (gráfica)**: conectan su vista dentro del panel `portfolio` (o vía `renderPortfolioPanel`) consumiendo `snapshot` y `onNavigateSection('market')`.
  - **SBX-14 ("Mercado")**: conecta el catálogo y órdenes manuales dentro del panel `market` usando `sandboxService.getSandboxQuotes`, `buySandboxEtf` y `sellSandboxEtf`, actualizando la vista con `onSnapshotChange(res)`.
  - **SBX-15 ("Historial")**: conecta la tabla/lista de `snapshot.operations` dentro del panel `history`.
  - **SBX-17 ("Reiniciar cartera")**: conecta la acción de reinicio/archivado en `renderHeaderActions` o en la vista de cartera y llama a `onReload()` / `onSnapshotChange`.
  - **SBX-18 (portada)**: monta `<SandboxView />` desde `src/features/sandbox` en `src/app/ETFSimulator.tsx` (opcionalmente pasando `onOpenAuth`).

### SBX-15 · Historial de operaciones (`src/features/sandbox/components/SandboxHistoryPanel.tsx`)
- **Componente y conexión**: `SandboxHistoryPanel` implementa `SandboxPanelProps`, se reexporta desde `src/features/sandbox/index.ts` y queda conectado como panel por defecto de `Tabs.Panel value="history"` en `SandboxView` (manteniendo el slot opcional `renderHistoryPanel`).
- **Orden y filtros**: ordena `snapshot.operations` por `executedAt` descendente (en empate de marca temporal, orden inverso al de inserción para dejar arriba la última operación añadida). Permite filtrar por `Todas`, `Compras`, `Ventas`, `Aportaciones`, `Dividendos` y `Comisiones y custodia` (`fee` y `custody`).
- **Presentación contable**: muestra fecha y hora en formato `es-ES`, tipo con `Badge` sobrio (`slate`), ETF (`ticker` + nombre de `getSandboxEtf` o `—` en gris si no aplica), detalle operativo (participaciones a 4 decimales × precio en compras/ventas; bruto y retención `19 %` en dividendos), impacto en efectivo e importe bruto, y comisión (`0,00 €` y cualquier cero en `text-slate-500`), con cifras en `.num` y `formatCurrency(value, 2)` (`src/shared/utils/index.ts`).
- **Responsive y estados vacíos**: tarjetas compactas en móvil (`md:hidden`) sin scroll horizontal y tabla contable en escritorio (`hidden md:block`), además de estados vacíos en español tanto sin operaciones como sin resultados para el filtro activo.

### SBX-14 · Pantalla "Mercado" y ticket compartido (`src/shared/ui/organisms/SandboxOrderTicket.tsx`, `src/features/sandbox/components/SandboxMarketPanel.tsx`)
- **Ticket compartido desacoplado (`SandboxOrderTicket`, exportado desde `src/shared/ui`)**: organismo puro sin dependencias hacia `features/`, `engine/` ni `data/`. Recibe por props tipadas `instrument` (`{ label, name, subtitle? }`), `side` (`'buy' | 'sell'`), `onSideChange`, `mode` (`'budget' | 'shares'`), `onModeChange`, `rawAmount`, `onRawAmountChange`, `sellAll`, `onSellAll`, `cashAvailable`, `heldShares`, `price`, `priceAsOf`, `priceAsOfLabel?`, `isMarketOpen`, `preview` (`{ ok: true, shares, amount, fee, cashAfter } | { ok: false, reason }`), `submitting`, `errorMessage`, `successMessage` y `onConfirm`. Listo para que **SBX-23** (`src/features/campana/`) lo reutilice respetando `eslint-plugin-boundaries`.
- **Panel de mercado (`SandboxMarketPanel`, conectado por defecto en `Tabs.Panel value="market"` de `SandboxView` y exportado en `src/features/sandbox/index.ts`)**: busca por ticker, nombre, emisor o ISIN y filtra por clase de activo, política de dividendo (`acc`/`dist`) y posiciones en cartera sobre `SANDBOX_CATALOG`. Consulta cotizaciones verificadas en EUR con `getSandboxQuotes` (reutilizando `snapshot.valuation.quotes` con botón de refresco), previsualiza importes y comisiones exactas con `quoteBrokerBuy`/`quoteBrokerSell` de `src/engine/sandbox/orders.ts` y envía la orden con `buySandboxEtf`/`sellSandboxEtf` garantizando idempotencia contra doble clic mediante `idempotencyKey` estable por borrador y bloqueo concurrente.
- **Cantidad escrita a mano (25-12-2026)**: las tres fichas (`SandboxMarketPanel`, `CampanaPlayPanel` y `CampanaLivePanel`) leen `rawAmount` con `parseOrderAmount` (`src/shared/utils`), en la vista previa y al enviar. El punto separa miles y la coma, decimales: `1.000` son 1000 y `1.234,56`, 1234,56. Vale también en participaciones: `1.250` son 1250; una y cuarto se escribe `1,25`. No redondea: si sobran decimales, la orden la rechaza el libro. Con el campo vacío no hay aviso; con cero, un negativo o algo que no es un número, sí.

### SBX-13 · Pantalla "Mi cartera" (`src/features/sandbox/components/SandboxPortfolioPanel.tsx`)
- **Componente y contrato (`SandboxPortfolioPanelProps`)**: extiende `SandboxPanelProps` (`{ snapshot, onSnapshotChange, onReload, onNavigateSection }`) con el hueco opcional `chartSlot?: ReactNode` para que SBX-16 inserte la gráfica comparativa frente al plan automático entre la tarjeta principal y las posiciones abiertas. Conectado como panel por defecto de `Tabs.Panel value="portfolio"` en `SandboxView` (mantiene `renderPortfolioPanel` como override) y reexportado en `src/features/sandbox/index.ts`.
- **Tarjeta negra principal (`#0a0a0a`, divisiones `#262626`)**: única tarjeta negra de la pantalla con el valor total en EUR (`36–44 px`, clase `num`), resultado global frente a lo aportado (`totalValue - totalDeposited`, en EUR y %, positivo en `#5b9bff`, negativo en `#ff8a80`, cero en `text-slate-400`), valor neto estimado tras impuestos (`valuation.netValue`), efectivo disponible (`state.cash`) y aportado acumulado (`state.totalDeposited`).
- **Posiciones abiertas y precios faltantes**: si `valuation.missingPrices.length > 0`, muestra aviso ámbar indicando qué tickers se valoran provisionalmente a coste. Lista cada posición de `state.positions` con nombre de `getSandboxEtf`, participaciones a 4 decimales (`SHARES_DECIMALS` con `NUMBER_LOCALE`), precio medio de compra, precio actual en EUR, fecha del precio (`priceAsOf`) indicando si es último cierre con mercado cerrado, valor de mercado y resultado en EUR y % (descriptivo, sin recomendaciones), con acceso directo a `onNavigateSection('market')` y estado vacío neutro. Responsive a `375 px` mediante tarjetas apiladas (`md:hidden`) y tabla en escritorio (`md:`+).
- **Costes e impuestos visibles**: usa `summarizeCosts(operations, taxes.provision)` para mostrar comisiones de órdenes, custodia acumulada, retenciones de dividendos, impuestos estimados (`taxes.provision`) acompañados de `snapshot.taxNote`, y resultado simple sobre lo aportado.

### SBX-21 · API de la máquina del tiempo (`api/_campaign/timeMachine.ts`, `api/_sandbox/{service,store,mappers}.ts`, `api/sandbox.ts`, `supabase/schema.sql`)
- **Persistencia (`supabase/schema.sql` + `SandboxStore`)**: columnas idempotentes `stars` (`0..3`), `score_summary` (`jsonb`) y `finished_at` (`timestamptz`) en `sandbox_portfolios`, mapeadas en `mappers.ts` cuando tienen valor. `SandboxStore` añade `listPortfolios(userId, mode)` y `updatePortfolio({ userId, portfolioId, simulatedMonth, status, stars, scoreSummary, finishedAt })` con `service_role`.
- **Ocultación estricta mientras `status !== 'finished'`**: mientras la partida está `active` (o `archived`), el cliente solo recibe metadatos públicos (`toPublicCampaignLevel`), precios normalizados base 100 (`Mes 1 = 100.0000`, `mes m = round4(100 * raw[m] / raw[0])`) exclusivamente hasta `simulatedMonth`, tickers anónimos (`CMP_GLOBAL_EQUITY`, `CMP_SP500`, `CMP_TECH`, `CMP_BONDS`, `CMP_GOLD`, `CMP_DEFENSIVE_EQUITY`, `CMP_CASH`, exportados en `CAMPAIGN_ASSET_TICKERS` de `scoring.ts`), etiquetas temporales `"Mes 1"`..`"Mes N"` y fechas sintéticas desde `2000-01-01T00:00:00.000Z`. Jamás se devuelven meses futuros, fechas reales ni tickers reales (`ACWI`, `SPY`, `AGG`, etc.) hasta el cierre.
- **Avisos sin códigos internos (27-12-2026)**: ningún motivo de rechazo contiene `CMP_*`. Citan la clase por su nombre en pantalla: `getLevelLedgerOptions` pasa `tickerLabel: getCampaignTickerLabel` (`scoring.ts`) al libro, a los impuestos y a los presupuestos. Un instrumento o una clase que no existe se rechaza sin repetir lo recibido.
- **Acciones en `/api/sandbox`** (contratos compartidos en `src/types/sandbox.ts` para SBX-22/23/24):
  - `campaign_levels` (`GET | POST`): devuelve los 5 niveles públicos, progreso secuencial (`buildCampaignProgress`), `bestStars`, `totalStars`, `nextUnlockedLevelId`, `activePortfolioId` y `activeGame` (`{ portfolioId, levelId, publicTitle, brokerId, simulatedMonth, totalMonths, createdAt }`).
  - `campaign_start` (`POST`): `{ action: 'campaign_start', levelId, brokerId?, creationKey, confirmArchive? }`. Verifica desbloqueo (`403 level_locked` si está cerrado), impone `10.000 €` + `300 €/mes` (`brokerId` válido, `'myinvestor'` por defecto) y arranca en `simulatedMonth = 1`. Si ya hay una partida `campaign_history` activa responde `409 active_portfolio_exists`; solo la archiva con `confirmArchive: true`. Repetir `creationKey` devuelve la misma partida si coinciden nivel y bróker; si no, `409 duplicate`.
  - `campaign_state` (`GET | POST`): `{ action: 'campaign_state', portfolioId? }`. Devuelve la instantánea actual (`assets`, `priceHistory`, `valuationHistory`, `operations`, `state`, `valuation`, `taxes`, `deferredCustody`, `canAdvance`, `canFinish`), con `result: null` si sigue activa o archivada, y con `result` completo si está `finished`. Con la partida activa, antes registra los ingresos y custodias que falten hasta `simulatedMonth` (también lo hacen las órdenes, el avance y el cierre): si un avance reservó el mes y falló al escribirlos, la siguiente lectura los completa una sola vez.
  - `campaign_buy` / `campaign_sell` (`POST`): `{ action: 'campaign_buy' | 'campaign_sell', portfolioId, ticker | assetClass, shares?, budget?, sellAll?, idempotencyKey }`. Precio base 100 fijado por el servidor en `simulatedMonth`, comisiones con `quoteBrokerBuy`/`quoteBrokerSell`, idempotencia y rechazo `409 portfolio_not_active` si `status !== 'active'`.
  - `campaign_advance` (`POST`): `{ action: 'campaign_advance', portfolioId, months?: 1 | 3, finish?: boolean }`. Prohibido retroceder (`400 invalid_advance`). Añade ingresos de `300 €` (`campaign-deposit:m<m>`) y custodia trimestral cada trimestre cerrado (`limitCustodyToCash`). Avanzar 3 meses cuando quedan menos da `400 invalid_advance`. En `totalMonths`, solo `finish: true` cierra la partida (`status = 'finished'`; un avance de más también da `400`): compara contra el plan automático en `CMP_GLOBAL_EQUITY` (mismo bróker, mismos ingresos, base 100), evalúa `1..3` estrellas (`scoreCampaignPortfolio`), persiste `stars`/`score_summary`/`finished_at` y devuelve `result` con `reveal`, `comparisonSeries` y `tradeFacts` (hechos objetivos sin juicios ni recomendaciones para SBX-24).

### SBX-18 · Navegación principal y portada (`src/app/ETFSimulator.tsx`)
- **Portada por defecto y orden de pestañas (`TabId`)**: `ETFSimulator` arranca con `activeTab = 'sandbox'` (`'sandbox' | 'campana' | 'overview' | 'allocation' | 'cycles' | 'annual' | 'brokers' | 'news' | 'cases'`). Conserva las 7 vistas de la calculadora sin registro y mantiene operativo `AccountBar` (al cargar un plan guardado desde `'sandbox'` o `'campana'`, cambia a `'overview'`).
- **IDs de pestaña para SBX-22 / SBX-23 / SBX-26**:
  - `sandbox`: monta `<SandboxView onOpenAuth={() => setAuthModalOpen(true)} />` y, sin sesión, ofrece un acceso directo de 1 clic (`Abrir calculadora sin registro` → `'overview'`).
  - `campana`: monta `<CampanaView onOpenAuth={() => setAuthModalOpen(true)} onOpenCalculator={() => setActiveTab('overview')} />` dentro de `<Tabs.Panel value="campana">` (**SBX-23 / SBX-26** operan dentro de `CampanaView` sin cambiar el `TabId`).
- **Navegación móvil (`Tabs.BottomBar` en `src/shared/ui/compound/Tabs.tsx`)**: admite `matchValues` y `onSelect` en `TabsBottomBarItem`; en móvil muestra 5 elementos (`Sandbox`, `Campaña`, `Resumen`, `Cartera`, `Más`) sin solapamiento a `375 px`, y `Más` despliega el menú con las 5 herramientas restantes (`annual`, `cycles`, `brokers`, `news`, `cases`).

### SBX-16 · Gráfica: tu cartera frente al plan automático (`api/_sandbox/history.ts`, `api/_sandbox/service.ts`, `src/features/sandbox/components/SandboxBenchmarkChart.tsx`)
- **Reconstrucción en servidor (`GET | POST /api/sandbox?action=comparison` o `action=history`)**: ejecuta primero el devengo `accrueOnOpen` (SBX-11), consulta los cierres diarios en EUR (`SandboxDailyHistoryProvider`, respaldado por `createYahooDailyHistoryProvider` sobre `yahooFinance.chart(..., { interval: '1d' })` con validación estricta de `EUR`) para todos los tickers operados y `VWCE` (`BENCHMARK_ETF`), completa el cierre del día actual con `quotes.getQuote` si todavía no existe barra diaria, construye la cartera sombra (`buildBenchmarkFromOperations`) y valora ambas series (`buildValuationSeries` y `valueBenchmarkSeries`) junto con TWR y caída máxima (`computePortfolioMetrics`).
- **Respuesta y unidades**: devuelve `{ ok: true, points: [{ date, portfolioValue, benchmarkValue, totalDeposited }], summary: { portfolioValue, benchmarkValue, totalDeposited, differenceEur, differencePct, portfolioTwr, portfolioMaxDrawdown, benchmarkTwr, benchmarkMaxDrawdown, hasMissingPrices } }`. `date` va en `YYYY-MM-DD` (UTC), `differencePct` en porcentaje (`5.25` = +5,25 %), y `*Twr` / `*MaxDrawdown` en fracciones (`0.07` = 7 %). Cuando la cartera se ha creado el mismo día devuelve 1 punto válido sin fallar.
- **Inyección de dependencias y cliente (`sandboxService.getSandboxComparison`)**: `SandboxServiceDeps.history` permite probar la reconstrucción sin red en `scripts/sandbox/sandbox.test.ts`. En `src/features/sandbox/`, `SandboxBenchmarkChart` pinta con Recharts (`ComposedChart`, `type="linear"`, sin `<linearGradient>`): tu cartera en `#1d5fbf` con relleno plano `0.1`, plan automático (VWCE) en `#8a8a8a` (`1.75px`) y capital aportado en `#141414` discontinuo (`4 3`), muestra diferencia, TWR y caída máxima, y redacta un resumen puramente descriptivo sin recomendaciones ni juicios. Conectado por defecto en el `chartSlot` de `SandboxPortfolioPanel` desde `SandboxView.tsx`.

### SBX-22 · Mapa de niveles (src/features/campana/)
- **Punto de entrada único (`src/features/campana/index.ts`)**: exporta `CampanaView`, `CampanaGuestInvite`, `CampanaLevelMap`, `campanaService` (`getCampaignLevels`, `startCampaignLevel`, `getCampaignState`, `buyCampaignAsset`, `sellCampaignAsset`, `advanceCampaignMonth`, `translateCampanaError`, `CampanaServiceError`) y todos los tipos de `src/features/campana/types.ts`. Respeta `eslint-plugin-boundaries` (importa solo de `../../shared/ui`, `../../shared/lib`, `../../shared/utils`, `../cuentas`, `../../data/brokers` y `../../types`; sin importaciones directas de `@supabase/supabase-js`, `sandbox`, `api/` ni `src/app/`).
- **Cliente HTTP tipado (`services/campanaService.ts`)**: envía `Authorization: Bearer <token>` (vía `supabase.auth.getSession()` de `src/shared/lib`) a `/api/sandbox` para las 6 acciones de `SBX-21` (`campaign_levels`, `campaign_start`, `campaign_state`, `campaign_buy`, `campaign_sell`, `campaign_advance`) y traduce todos los códigos de error (`level_locked`, `invalid_advance`, `insufficient_cash`, `insufficient_shares`, `portfolio_not_active`, etc.) a mensajes claros en español mediante `CampanaServiceError`.
- **Invitación sin sesión (`components/CampanaGuestInvite.tsx`)**: explica de forma educativa la máquina del tiempo con fechas ocultas, el capital obligatorio de `10.000 €` y `300 €/mes` en dinero ficticio, las 3 estrellas frente al plan automático y el acceso sin recomendaciones ni rankings, con botón de acceso (`onOpenAuth` / `AuthModal` de `../cuentas`) y acceso opcional a la calculadora sin registro (`onOpenCalculator`).
- **Mapa secuencial de 5 niveles (`components/CampanaLevelMap.tsx`)**: renderiza los 5 niveles ordenados (`1..5`) exclusivamente con sus metadatos públicos anónimos (`publicTitle`, `publicDescription`, `durationMonths`, `maxDrawdownLimit`, `availableAssets.length`), sin mostrar fechas ni nombres históricos en niveles sin revelar. Muestra claramente los cuatro estados (`Bloqueado` con icono `Lock` e indicación del nivel previo requerido, `Disponible`, `En curso` con `"Partida en curso · Mes X de Y"` y botón `Continuar partida`, y `Superado` con su mejor puntuación `0..3` usando iconos `Star` de `lucide-react` sin emojis). Incluye selector limpio de bróker (`BROKER_CONFIGS`) y clave de creación idempotente al iniciar/repetir.
- **Confirmación de archivado (`components/CampanaArchiveModal.tsx`, abierta desde `CampanaView`)**: sale al empezar, repetir o pasar de nivel con otra partida abierta, tanto desde el mapa como desde el resultado. También si el servidor responde `409 active_portfolio_exists` por una partida abierta en otra pestaña o dispositivo: recarga el mapa y muestra cuál se archivaría.
- **Puntos de enganche en `CampanaView` (`components/CampanaView.tsx` y `types.ts`)**:
  - Pestañas internas `history` (*Máquina del tiempo*) y `live` (*Retos en vivo*): **SBX-26** conecta su interfaz pasando `renderLivePanel` (contrato `CampanaLivePanelProps`: `{ onBackToHistory, onOpenAuth, onOpenCalculator }`) o sustituyendo el panel por defecto en `Tabs.Panel value="live"`.
  - **SBX-23** (*Pantalla de partida*): conecta mediante `renderPlayView` (contrato `CampanaPlayProps`: `{ snapshot, onSnapshotChange, onReload, onBackToMap, onFinished }`), usando `campanaService.buyCampaignAsset`, `sellCampaignAsset` y `advanceCampaignMonth` y el ticket compartido `SandboxOrderTicket` de `src/shared/ui`.
  - **SBX-24** (*Resultado del nivel*): conecta mediante `renderResultView` (contrato `CampanaResultProps`: `{ snapshot, result, onBackToMap, onReplayLevel, replaying }`) cuando `snapshot.portfolio.status === 'finished'` y `snapshot.result !== null`.

### SBX-17 · Reiniciar la cartera del sandbox (`api/_sandbox/service.ts`, `src/features/sandbox/`)
- **Endpoint (`POST /api/sandbox`, `action: 'reset' | 'archive'`)**: autentica por token `Bearer`, localiza la cartera `mode = 'sandbox'` con `status = 'active'` del usuario (o la indicada por `portfolioId` verificando pertenencia al usuario y `mode === 'sandbox'`) y actualiza su `status` a `'archived'` mediante `store.updatePortfolio` sin borrar la fila de `sandbox_portfolios` ni sus `sandbox_operations` (inmutabilidad SBX-09). Si ya estaba archivada o no hay cartera activa, responde de forma idempotente con `200` y `EmptyPortfolioSnapshot` (`portfolio: null`) más `archivedPortfolioId`, permitiendo dar de alta de inmediato una nueva cartera activa sin `409 active_portfolio_exists`.
- **Cliente e interfaz (`sandboxService.resetSandboxPortfolio`, `SandboxResetModal`, `SandboxView`)**: `SandboxView` muestra un botón secundario discreto **"Reiniciar cartera"** en `ViewTemplate.Header` cuando hay cartera activa (respetando `renderHeaderActions` si se sobrescribe), abre `SandboxResetModal` (con `Modal` de `shared/ui`), explica que la cartera actual se archiva conservando el histórico, protege contra doble clic, muestra errores del servidor en español y limpia el `snapshot` a `null` al completar para volver directamente a `SandboxCreateForm`.

### SBX-23 · Pantalla de partida (`src/features/campana/components/CampanaPlayPanel.tsx`, `src/shared/ui/organisms/SandboxOrderTicket.tsx`)
- **Componente y conexión**: `CampanaPlayPanel` implementa `CampanaPlayProps` (`{ snapshot, onSnapshotChange, onReload, onBackToMap, onFinished }`), se conecta como vista por defecto de partida activa en `CampanaView` (manteniendo `renderPlayView` como override opcional) y se reexporta desde `src/features/campana/index.ts`.
- **Cabecera, progreso y avance temporal**: muestra únicamente metadatos públicos anónimos (`snapshot.level.publicTitle`, `publicDescription`, límite de caída de 2.ª estrella y bróker), indicador `Mes X de Y` con barra de progreso (`motion-reduce:transition-none`), botón `Volver al mapa de niveles` conservando la partida activa y controles de avance (`Avanzar 1 mes` con `months: 1`, `Avanzar 3 meses` con `months: 3` deshabilitado cuando quedan menos de 3 meses, y botón primario `Finalizar nivel` con `finish: true` al alcanzar `simulatedMonth === totalMonths` para disparar `onFinished` hacia SBX-24). Si un avance falla, el error queda visible y la partida se recarga para mostrar el mes y el efectivo reales.
- **Tarjeta negra única y gráfica base 100**: única tarjeta `#0a0a0a` (divisiones `#262626`) con valor total (`36–44 px`, `.num`), resultado acumulado en EUR y % (`#5b9bff` positivo, `#ff8a80` negativo, gris en 0), efectivo disponible, capital aportado acumulado y comisiones/custodia. La gráfica Recharts (`LineChart`, `type="linear"`, `isAnimationActive={false}`, rejilla `#eeeeee`, rampa oficial `#1d5fbf`, `#141414`, `#8a8a8a`, `#5b8bd6`, `#c4c4c4`, `#5c5c5c`, `#a3bde6`) pinta exclusivamente `snapshot.priceHistory` hasta `simulatedMonth` en base 100 sin fechas reales ni meses futuros.
- **Órdenes anónimas compartidas vía `shared/ui`**: lista las clases disponibles (`CMP_*`) con su precio base 100 actual, variación desde `Mes 1` y participaciones abiertas; reutiliza `SandboxOrderTicket` de `src/shared/ui` (ampliado con `priceLabel` y `priceDateLabel` opcionales y retrocompatibles con `SandboxMarketPanel`), previsualiza en vivo con `quoteBrokerBuy` / `quoteBrokerSell` (`src/engine/sandbox/orders.ts`), siempre con `tickerLabel: getCampaignTickerLabel` para que el aviso cite la clase por su nombre, y ejecuta `buyCampaignAsset` / `sellCampaignAsset` con `idempotencyKey` estable frente a doble clic y bloqueo concurrente.
- **Aislamiento y diseño móvil**: no importa nada de `src/features/sandbox/` ni `api/` (cumple `eslint-plugin-boundaries`) y adapta el layout a una columna a `375 px` y dos columnas (`lg:grid-cols-12`) en escritorio.

### SBX-25 · Retos en vivo: definición y evaluación (`api/_campaign/levels.ts`, `api/_campaign/liveChallenges.ts`, `src/engine/sandbox/scoring.ts`, `src/types/sandbox.ts`, `api/_sandbox/service.ts`)
- **Definición de los 3 retos (`CAMPAIGN_LIVE_CHALLENGES`)**: todos con `kind: 'live'`, capital inicial obligatorio de `10.000 €` (`CAMPAIGN_INITIAL_CAPITAL`), aportación mensual `0 €` (`CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION`) y catálogo real en EUR (`SANDBOX_CATALOG`):
  1. `live_2w`: `14` días naturales (`durationDays: 14`), `maxDrawdownLimit: 0.05` (5 %) y condición obligatoria de diversificación al cierre `minAssetClasses: 3` (mantener participaciones abiertas en al menos 3 `AssetClass` distintas de `SANDBOX_CATALOG` al alcanzar `endsAt`).
  2. `live_1m`: `30` días naturales (`durationDays: 30`), `maxDrawdownLimit: 0.08` (8 %).
  3. `live_3m`: `90` días naturales (`durationDays: 90`), `maxDrawdownLimit: 0.12` (12 %).
- **Puntuación (`src/engine/sandbox/scoring.ts`)**: `getHeldAssetClasses` + `evaluateCampaignScore` / `scoreCampaignPortfolio` admiten `minAssetClasses` opcional (retrocompatible al 100 % con `SBX-20` cuando es `undefined`). En `live_2w`, si al cierre el usuario mantiene `< 3` clases de activo distintas, `criteria.diversificationMet = false`, `diversification.met = false` y `stars = 0` (no superó la regla del reto); si cumple `>= 3` clases (y siempre en `live_1m` y `live_3m`), aplica exactamente las mismas estrellas `1..3` que la máquina del tiempo (1 por terminar cumpliendo reglas, 2 por respetar `maxDrawdownLimit`, 3 por igualar o superar al plan automático en `VWCE` con `10.000 €` iniciales en el mismo bróker). Operar más no suma puntos.
- **Plazo y congelación en `endsAt`**: `endsAt = startedAt + durationDays * 86_400_000`. Al consultar `live_state` (o intentar operar) con `now >= endsAt` mientras `status === 'active'`, el servidor devenga dividendos/custodia ocurridos `<= endsAt` (`allowCampaignLive: true` en `planPortfolioAccrual`), reconstruye la serie diaria `startedAt..endsAt` usando exclusivamente cierres diarios en EUR con fecha `<= endsAt` (nunca precios posteriores ni cotizaciones en vivo post-cierre), compara contra `VWCE`, persiste `status = 'finished'`, `stars`, `score_summary` y `finished_at = endsAt`, y devuelve `LiveChallengeFinishedResult`.
- **Evaluación pendiente**: si al cerrar faltan los cierres o los eventos de algún ETF, no se guarda ninguna puntuación, porque una puntuación guardada ya no se recalcula. `live_state` responde `200` con el reto `active`, `hasEnded: true`, `canTrade: false` y `result: null`, y cada lectura lo reintenta. Las órdenes dan `409 challenge_finished`. `live_abandon` sí se admite en ese estado: si el precio de un ETF no volviera nunca, el reto bloquearía los siguientes del mismo tipo.
- **Acciones en `/api/sandbox` (para `SBX-26` y `SBX-28`)**:
  - `live_challenges` (`GET | POST`): devuelve `{ ok: true, challenges, activeChallenges, recentFinished, bestStars, totalStars }` (`LiveChallengesResponseBody`).
  - `live_start` (`POST`): `{ action: 'live_start', challengeId, brokerId?, creationKey }` → `201` (o `200` idempotente si coinciden `creationKey`, reto y bróker; si no, `409 duplicate`). Permite simultáneamente distintos `challengeId` activos, pero rechaza con `409 active_challenge_exists` si ya existe un reto `campaign_live` activo de ese mismo `challengeId`. Crea la cartera con `mode = 'campaign_live'`, `level = challengeId`, `simulatedMonth = null`, `initialCapital = 10_000`, `monthlyContribution = 0`.
  - `live_state` (`GET | POST`): `{ action: 'live_state', portfolioId }` → `LiveChallengeStateResponseBody` (`justFinished: boolean`, `daysRemaining`, `remainingMs`, `hasEnded`, `canTrade`, `diversification`, `valuation`, `taxes`, `result`).
  - `live_buy` / `live_sell` (`POST`): `{ action: 'live_buy' | 'live_sell', portfolioId, ticker, shares?, budget?, sellAll?, idempotencyKey }` → `LiveChallengeOrderResponseBody` con precio EUR del servidor y comisiones del bróker. Si `now >= endsAt` o `status !== 'active'`, rechaza de inmediato con `409 challenge_finished` (cerrando la evaluación en `endsAt` si acababa de vencer).
  - `live_abandon` / `live_archive` (`POST`): `{ action: 'live_abandon', portfolioId }` → archiva un reto activo para poder iniciar otro del mismo tipo (`409 challenge_finished` si ya finalizó, salvo con la evaluación pendiente).

### SBX-24 · Resultado del nivel (`src/features/campana/components/CampanaResultPanel.tsx`)
- **Componente y conexión (`CampanaResultProps`)**: `CampanaResultPanel` implementa `CampanaResultProps` (ampliado de forma retrocompatible con `nextLevel`, `onNextLevel` y `startingNextLevel`), se conecta por defecto cuando `status === 'finished'` en `CampanaView` (manteniendo `renderResultView` como override opcional) y se reexporta desde `src/features/campana/index.ts`. `CampanaView` conserva en memoria los snapshots finalizados (`finishedSnapshotsByLevel`) y pasa `availableResultLevelIds` + `onViewResult` a `CampanaLevelMap` para poder reabrir el último resultado disponible desde el mapa.
- **Revelación histórica completa**: muestra `result.reveal.historicalTitle`, el rango de fechas reales (`startMonth` – `endMonth`, `periodLabel` y duración en meses), `result.reveal.historicalContext` y la correspondencia entre cada etiqueta anónima jugada y su instrumento real (`result.reveal.revealedInstruments`: `ACWI`, `SPY`, `QQQ`, `AGG`, `GLD`, `XLP`, `BIL`), marcando la referencia del plan automático.
- **Tarjeta negra única (`#0a0a0a`, divisiones `#262626`)**: muestra el valor final de tu cartera (`36–44 px`, `.num`), la diferencia en EUR y % frente al plan automático (`#5b9bff` positivo, `#ff8a80` negativo, gris en 0), el capital total aportado, el valor neto tras provisión fiscal, las estrellas obtenidas (`1..3` con `Star` de `lucide-react`, sin emojis) y el desglose objetivo de las 3 condiciones (`completed`, `withinDrawdownLimit` frente a `maxDrawdownLimit`, y `beatBenchmark` aclarando de forma neutra cuando se supera al plan pero no el límite de caída).
- **Gráfica comparativa mes a mes (fechas reales `YYYY-MM`)**: `ComposedChart` de Recharts (`type="linear"`, `isAnimationActive={false}`, sin degradados) sobre `result.comparisonSeries` con **Tu cartera** (`#1d5fbf`, relleno plano `0.1`), **Plan automático** (`#8a8a8a`) y **Capital aportado** (`#141414`, `strokeDasharray="4 3"`).
- **Crónica de hechos objetivos y acciones finales**: lista `result.tradeFacts` describiendo qué ocurrió tras cada compra/venta hasta el mes siguiente y hasta el cierre (o señalando de forma neutra que el capital permaneció en efectivo sin órdenes manuales) sin recomendaciones ni juicios de valor, junto con botones responsive a `375 px` para **Volver al mapa de niveles**, **Repetir este nivel** y, si hay siguiente nivel desbloqueado, **Ir al siguiente nivel**.


### SBX-27 · Textos de niveles y ayudas (`src/shared/ui/molecules/{HelpTooltip,GlossaryPanel}.tsx`, `src/features/sandbox/`, `src/features/campana/`)
- **Primitivas compartidas en `src/shared/ui/` (sin lógica de dominio)**: `HelpTooltip` (botón discreto `?` con portal flotante accesible para `light`/`dark`, cierre con `Escape` o clic exterior y ajuste al ancho móvil sin recortes en tarjetas `overflow-hidden`) y `GlossaryPanel` (acordeón basado en `Card.Root collapsible`), más `feeHelp`/`fifoHelp` opcionales en `SandboxOrderTicket`, exportados desde `src/shared/ui/index.ts`.
- **Textos aislados por feature (`eslint-plugin-boundaries`)**: `src/features/sandbox/constants/helpTexts.ts` (`SANDBOX_HELP`, `SANDBOX_GLOSSARY_ITEMS`) y `src/features/campana/constants/helpTexts.ts` (`CAMPANA_HELP`, `CAMPANA_GLOSSARY_ITEMS`) cubren los 6 conceptos clave (comisión de compra y venta, comisión de custodia, dividendo y retención del 19 %, regla FIFO e impuestos estimados, caída máxima sobre TWR y plan automático de referencia), más TWR en sandbox y precios base 100 en campaña.
- **Regla de ocultación estricta en campaña**: `CampanaLevelMap` y `CampanaPlayPanel` solo muestran ayudas conceptuales (estrellas, caída máxima, base 100 y plan automático), sin fechas reales, episodios ni tickers; el contexto histórico real se presenta únicamente en `CampanaResultPanel` (`status === 'finished'`). Todo en tipo frase, sin emojis ni recomendaciones.

### SBX-26 · Retos en vivo: interfaz (`src/features/campana/components/CampanaLivePanel.tsx`, `src/features/campana/services/campanaService.ts`)
- **Cliente HTTP tipado (`campanaService.ts`, `types.ts`, `index.ts`)**: añade `getLiveChallenges`, `startLiveChallenge`, `getLiveChallengeState`, `buyLiveChallengeAsset`, `sellLiveChallengeAsset`, `abandonLiveChallenge` y `getLiveChallengeQuotes` (`action=quote` en `/api/sandbox`), junto con los tipos `LiveChallengeViewScreen`, `StartLiveChallengeInput`, `LiveChallengeOrderInput`, `LiveChallengeQuoteResponseBody` y los códigos de error `active_challenge_exists`, `challenge_finished`, `invalid_currency` y `price_unavailable` traducidos al español. Respeta `eslint-plugin-boundaries` sin importar nada de `src/features/sandbox/` ni `api/`.
- **Panel principal (`CampanaLivePanel.tsx`, conectado por defecto en la pestaña `live` de `CampanaView.tsx`)**:
  - **Distinción explícita frente a Máquina del tiempo**: cabecera comparativa sobria aclarando que en retos en vivo se opera en tiempo real con precios actuales de mercado en EUR (o último cierre si el mercado está cerrado) y capital fijo obligatorio de `10.000 €` (`0 €/mes`), frente a las crisis pasadas con fechas ocultas, base 100 y `300 €/mes` de la máquina del tiempo.
  - **Tarjetas de los 3 retos (`live_2w`, `live_1m`, `live_3m`)**: muestran duración (`14`, `30`, `90` días), límite de caída máxima, requisito obligatorio de diversificación al cierre en `live_2w` (`>= 3` clases de activo), mejores estrellas (`Star` de `lucide-react`) y selector de bróker (`BROKER_CONFIGS`). Solo permite un reto activo por cada tipo (`Abrir reto activo` con `daysRemaining`, horas si `< 24 h`, fecha de cierre y barra de progreso), permitiendo iniciar en paralelo los demás tipos mediante `creationKey` idempotente contra doble clic, además de reabrir ediciones finalizadas recientes.
  - **Vista operativa (`status === 'active'`)**: única tarjeta negra `#0a0a0a` (`border-[#262626]`) con valor actual en EUR (`36–44 px`, `.num`), resultado frente a `10.000 €`, tiempo restante y fecha de cierre, efectivo, costes/IRPF estimado e indicador de diversificación (`X de 3 clases` en `live_2w` con las clases mantenidas). Lista posiciones abiertas y catálogo completo `SANDBOX_CATALOG` filtrable por texto, clase, dividendo y cartera; reutiliza `SandboxOrderTicket` de `src/shared/ui` con `quoteBrokerBuy`/`quoteBrokerSell`, consulta EUR (`action=quote`) y ejecución idempotente (`live_buy`/`live_sell`), más modal de confirmación para abandonar/archivar (`abandonLiveChallenge`). Si al operar o recargar vence `endsAt` (`challenge_finished` o `justFinished`), transiciona automáticamente al resultado cerrado. Con la evaluación pendiente (SBX-25) muestra un aviso ámbar con el botón "Reintentar evaluación" y no admite órdenes.
  - **Vista de resultado (`status === 'finished'`)**: muestra estrellas (`0..3` con `Star`), cumplimiento objetivo de condiciones (plazo, diversificación de `3` clases en `live_2w`, caída máxima frente al límite y valor final frente al plan automático en `VWCE`), gráfica diaria Recharts `ComposedChart` (`type="linear"`, sin degradados: tu cartera `#1d5fbf`, plan automático VWCE `#8a8a8a`, capital inicial `#141414` discontinuo `4 3`), textos fácticos sin recomendaciones ni juicios y botón para volver a apuntarse a una nueva edición. Diseño responsive a `375 px`.

### SBX-29 · Revisión de cumplimiento y catálogo de textos legales

Inventario completo de textos con implicación legal, notas fiscales, avisos de precios de mercado y descargos de responsabilidad para revisión humana previa a la fusión:

| Archivo | Ubicación en la interfaz | Texto literal exacto |
|---|---|---|
| `src/app/ETFSimulator.tsx` | Pie fijo de la barra lateral (`aside`, escritorio) y pie inferior (`footer`, móvil/tableta) — `GENERAL_LEGAL_NOTICE` | `Simulador educativo con dinero ficticio y rentabilidades supuestas, sin ejecución de órdenes reales en mercado. Los precios proceden de fuente pública no oficial (Yahoo Finance), pueden presentar retraso o corresponder al último cierre cuando el mercado está cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).` |
| `src/engine/sandbox/taxes.ts` | Constante `TAX_ESTIMATE_NOTE` propagada en `snapshot.taxNote` (visible en `SandboxPortfolioPanel`, `CampanaPlayPanel`, `CampanaResultPanel` y `CampanaLivePanel`) | `Impuestos estimados: cálculo simplificado del IRPF del ahorro (lotes FIFO, escala estatal y autonómica vigente, compensación de pérdidas solo dentro del mismo año). Es una provisión educativa sobre dinero ficticio que resta del valor neto, no del efectivo. No es una liquidación oficial, no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).` |
| `src/features/sandbox/components/SandboxView.tsx` | Cabecera de `Sandbox` (`ViewTemplate.Header`, descripción) | `Practica con precios de mercado en euros, comisiones reales por bróker y un plan automático de referencia.` |
| `src/features/sandbox/components/SandboxView.tsx` | Banner `role="note"` visible para usuarios autenticados (tanto en alta inicial `SandboxCreateForm` como con cartera activa) — `SANDBOX_NOTICE` | `Aviso legal: Simulador educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. Los precios en euros proceden de fuente pública no oficial (Yahoo Finance), pueden presentar retraso o corresponder al último cierre cuando el mercado está cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).` |
| `src/features/sandbox/components/SandboxGuestInvite.tsx` | Bloque `role="note"` al pie de la invitación de Sandbox sin sesión — `SANDBOX_GUEST_NOTICE` | `Simulador exclusivamente educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. Los precios proceden de fuente pública no oficial (Yahoo Finance), pueden presentar retraso o corresponder al último cierre cuando el mercado está cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID). Las herramientas de cálculo actuales siguen abiertas sin necesidad de cuenta.` |
| `src/features/sandbox/components/SandboxGuestInvite.tsx` | Tarjeta 1 de invitación sin sesión ("Precios de mercado en euros") | `Operas con cotizaciones reales en EUR de un catálogo cerrado de ETFs europeos (con el último cierre cuando la bolsa está cerrada).` |
| `src/features/sandbox/components/SandboxGuestInvite.tsx` | Aviso cuando Supabase Auth no está configurado en el entorno (`!auth.enabled`) | `Las cuentas de usuario no están configuradas en este entorno, por lo que no se puede guardar una cartera en el simulador. El resto de calculadoras y análisis siguen disponibles sin registro.` |
| `src/features/sandbox/components/SandboxCreateForm.tsx` | Subtítulo de la tarjeta de configuración inicial (sin insignia `Recomendado` en brókers) | `Elige las condiciones de partida. El efectivo es ficticio y se aplican las comisiones reales de cada bróker en órdenes manuales.` |
| `src/features/sandbox/components/SandboxCreateForm.tsx` | Error bajo el capital inicial cuando no es válido (24-12-2026) | `El capital inicial ficticio debe ser mayor que 0 € y no superar 100.000.000 €.` |
| `src/features/sandbox/components/SandboxCreateForm.tsx` | Error bajo la aportación mensual cuando no es válida (24-12-2026) | `La aportación mensual ficticia debe ser 0 € o mayor y no superar 100.000.000 €.` |
| `src/features/sandbox/components/SandboxPortfolioPanel.tsx` | Aviso ámbar cuando falta alguna cotización (`valuation.missingPrices.length > 0`) | `Cotización no disponible temporalmente para <tickers>. Estas posiciones se valoran provisionalmente a su coste de adquisición hasta disponer de un precio válido en euros.` |
| `src/features/sandbox/components/SandboxPortfolioPanel.tsx` | Subtítulo de sección "Costes, impuestos estimados y métricas" | `Desglose acumulado desde la creación de la cartera, sin recomendaciones ni ajuste de tiempos de aportación.` |
| `src/features/sandbox/components/SandboxPortfolioPanel.tsx` | Bloque `role="note"` al pie de costes e impuestos (`{taxNote}`) | Texto de `TAX_ESTIMATE_NOTE` devuelto por el servidor. |
| `src/features/sandbox/components/SandboxBenchmarkChart.tsx` | Aviso ámbar si faltan cierres históricos en la serie (`summary.hasMissingPrices`) | `Faltan algunos cierres diarios históricos en euros; en esas fechas las posiciones afectadas se valoraron provisionalmente a coste de adquisición.` |
| `src/features/sandbox/components/SandboxMarketPanel.tsx` | Subtítulo de cabecera del catálogo EUR | `Selecciona un instrumento para consultar su precio en euros (fuente pública no oficial Yahoo Finance) y lanzar una orden manual ficticia.` |
| `src/features/sandbox/components/SandboxMarketPanel.tsx` | Pie legal dentro de `SandboxOrderTicket` (`disclaimer`) | `Simulación con dinero ficticio, sin ejecución de órdenes reales en mercado. Precio de fuente pública no oficial (Yahoo Finance), con posible retraso o último cierre.` |
| `src/features/sandbox/constants/helpTexts.ts` | Glosario (`fifo-taxes.detail`) | `La provisión fiscal estimada descuenta únicamente del valor neto y no sustituye a una liquidación oficial.` |
| `src/features/campana/components/CampanaView.tsx` | Banner `role="note"` visible para usuarios autenticados sobre *Máquina del tiempo* y *Retos en vivo* — `CAMPAIGN_NOTICE` | `Aviso legal: Simulador educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. En la máquina del tiempo las fechas e instrumentos reales permanecen ocultos hasta cerrar el nivel; en los retos en vivo los precios proceden de fuente pública no oficial (Yahoo Finance) y pueden presentar retraso o corresponder al último cierre cuando el mercado está cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).` |
| `src/features/campana/components/CampanaGuestInvite.tsx` | Tarjeta informativa de reglas sin sesión | `Los niveles se desbloquean en orden secuencial al obtener al menos 1 estrella. Operar más veces no suma ni resta puntos, y no existen rankings públicos ni recomendaciones.` |
| `src/features/campana/components/CampanaGuestInvite.tsx` | Bloque `role="note"` al pie de Campaña sin sesión — `CAMPANA_GUEST_NOTICE` | `Simulador exclusivamente educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. Los precios en vivo y las series históricas proceden de fuente pública no oficial (Yahoo Finance), pudiendo presentar retraso o usar el último cierre con mercado cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).` |
| `src/features/campana/components/CampanaGuestInvite.tsx` | Aviso cuando Supabase Auth no está configurado en el entorno (`!auth.enabled`) | `Las cuentas de usuario no están configuradas en este entorno, por lo que no se puede guardar el progreso de la campaña. La calculadora y las herramientas de análisis siguen abiertas sin registro.` |
| `src/features/campana/components/CampanaPlayPanel.tsx` | Pie legal dentro de `SandboxOrderTicket` (`disclaimer`) | `Simulación educativa con dinero ficticio y precios históricos normalizados (base 100), sin ejecución de órdenes reales en mercado.` |
| `src/features/campana/components/CampanaPlayPanel.tsx` | Bloque `role="note"` al pie de partida activa (`{snapshot.taxNote}`) | Texto de `TAX_ESTIMATE_NOTE` devuelto por el servidor. |
| `src/features/campana/components/CampanaResultPanel.tsx` | Pie del bloque de contexto histórico revelado (`status === 'finished'`) | `Resumen informativo del episodio real entre <startMonth> y <endMonth>, con fines exclusivamente educativos.` |
| `src/features/campana/components/CampanaResultPanel.tsx` | Pie de sección de resultados (`ViewTemplate.Footer` con `{snapshot.taxNote}`) | Texto de `TAX_ESTIMATE_NOTE` devuelto por el servidor. |
| `src/features/campana/components/CampanaLivePanel.tsx` | Tarjeta comparativa de *Retos en vivo* (lista inicial) | `Precios actuales de mercado en EUR sobre ETFs reales (fuente pública no oficial Yahoo Finance, con posible retraso; si el mercado está cerrado se aplica el último cierre). Capital único de 10.000 € sin aportaciones mensuales y plazo en días naturales en tiempo real.` |
| `src/features/campana/components/CampanaLivePanel.tsx` | Cabecera del catálogo EUR en reto activo | `Selecciona cualquier instrumento para ver su cotización actual en euros (con mercado cerrado se aplica el último cierre).` |
| `src/features/campana/components/CampanaLivePanel.tsx` | Pie legal dentro de `SandboxOrderTicket` en reto en vivo activo (`disclaimer`) | `Simulación con dinero ficticio, sin ejecución de órdenes reales en mercado. Precio de fuente pública no oficial (Yahoo Finance), con posible retraso o último cierre.` |
| `src/features/campana/components/CampanaLivePanel.tsx` | Bloque `role="note"` al pie de reto en vivo activo (`{snapshot.taxNote}`) | Texto de `TAX_ESTIMATE_NOTE` devuelto por el servidor. |
| `src/features/campana/components/CampanaLivePanel.tsx` | Aviso ámbar con el plazo cumplido y sin todos los precios para puntuar (24-12-2026) | `Evaluación pendiente: el plazo terminó el <endsAt>, pero la fuente de precios no ha dado todos los cierres y no se ha fijado ninguna puntuación. Se calculará con los cierres hasta esa fecha, no con los precios de hoy que ves aquí.` |
| `src/features/campana/components/CampanaLivePanel.tsx` | Motivo del bloqueo en `SandboxOrderTicket` con el plazo cumplido (24-12-2026) | `El plazo del reto ha terminado y ya no admite órdenes.` |
| `src/features/campana/components/CampanaLivePanel.tsx` | Subtítulo y cuerpo de resultado congelado en reto finalizado (`LiveChallengeResultView`) | `Periodo evaluado: <startedAt> – <finishedAt> · Valoración congelada con cierres diarios en EUR hasta la fecha límite.` + texto de `TAX_ESTIMATE_NOTE` (`{snapshot.taxNote}`). |
| `src/shared/ui/organisms/SandboxOrderTicket.tsx` | Etiqueta de mercado cerrado en cotización y resumen | `Mercado cerrado · último cierre` / `(último cierre)` |

**Control automático**: el bloque `SBX-29` de `scripts/sandbox/sandbox.test.ts` busca expresiones prohibidas y emojis en todo `src/features/`, `api/_campaign/`, `sandboxCatalog.ts`, `SandboxOrderTicket.tsx` y `ETFSimulator.tsx`. Las excepciones son frases exactas (`allowed` en `sbx29_PROHIBITED`) y se añaden tras revisarlas a mano. No cubre los textos de `src/data/` (salvo el catálogo) ni los de `src/engine/`.

### SBX-28 · Revisión de trampas y seguridad (`api/sandbox.ts`, `api/_sandbox/{service,store}.ts`, `api/_campaign/{levels,timeMachine,liveChallenges}.ts`, `src/engine/sandbox/{ledger,orders,scoring}.ts`, `src/types/sandbox.ts`, `supabase/schema.sql`)
- **Identificadores de nivel opacos**: `CAMPAIGN_HISTORY_LEVEL_IDS` pasa de `'2008' | '2011' | '2013-2017' | '2020' | '2022'` a `'nivel_1'..'nivel_5'` (mismo orden). El id viaja al navegador en `campaign_levels`, `campaign_state`, `creationKey` y la columna `level` (legible por RLS), y antes revelaba el periodo oculto. `schema.sql` migra las filas antiguas de forma idempotente. Cualquier código nuevo debe usar los ids `nivel_N`; el año real solo aparece en `level.reveal` al terminar.
- **Escrituras condicionales (`SandboxStore.updatePortfolio`)**: acepta `expectedStatus` y `expectedSimulatedMonth` (bloqueo optimista con `WHERE`); devuelve `null` si la precondición no se cumple. Se usan en: archivar (sandbox, campaña y reto en vivo, `expectedStatus: 'active'`), `campaign_advance` (reserva el mes antes de insertar ingresos: `expectedSimulatedMonth = mes actual`), cierre de partida (`active → finished` una sola vez) y cierre de reto en vivo.
- **Una cartera activa como máximo**: índices únicos parciales `sandbox_one_active_per_user_idx` (`user_id, mode` con `status = 'active'` en `sandbox` y `campaign_history`) y `sandbox_one_active_live_per_level_idx` (`user_id, level` en `campaign_live`). `sandbox_create_portfolio` traduce la violación con otra `creationKey` a `{ ok: false, code: 'active_portfolio_exists' | 'active_challenge_exists' }` → `409`.
- **`portfolioId` explícito en el sandbox**: `state`, `comparison`/`history`, `buy` y `sell` aceptan `portfolioId` opcional; si llega, debe ser del usuario y de `mode = 'sandbox'` o responde `404 portfolio_not_found` (sin distinguir si existe en otra cuenta).
- **Límites del motor**: `MAX_LEDGER_EUR` (`999.999.999.999,99`), `MAX_LEDGER_SHARES` y `MAX_LEDGER_PRICE` en `ledger.ts`, aplicados también en `quoteBrokerBuy`/`quoteBrokerSell`. Cuerpo HTTP máximo de 64 KB (`413`). Los `500` ya no devuelven el mensaje interno del error.
- **Órdenes de campaña frente a avance simultáneo**: `campaign_buy`/`campaign_sell` releen la partida justo antes de escribir y responden `409 invalid_advance` si el mes cambió entre medias.
- **Reglas que solo aplicaba la interfaz, ahora también en servidor (24-12-2026)**: archivar una partida exige `confirmArchive: true`, no se avanza más allá del último mes y solo `finish: true` cierra el nivel (SBX-21). Una clave repetida con otra cantidad da `409 duplicate` en lugar de dar por buena la orden anterior (SBX-10).

## Registro de traspasos
Cada agente añade una entrada al terminar su parte, o al bloquearse. Entradas nuevas arriba.

### 2026-12-27 · Nombre de la clase en los avisos de la partida · opus · en revisión
- PR: [#75](https://github.com/aolivari/eftsimulator/pull/75).
- Hecho: al vender de más en la máquina del tiempo, el aviso decía "Solo tienes 9,988 participaciones de CMP_GLOBAL_EQUITY…"; ahora dice "…de Bolsa mundial…", en la vista previa y en la respuesta del servidor. Tampoco enseñan ya el código los avisos de un libro inconsistente ni los de un instrumento desconocido. Cierra el pendiente de la PR #74.
- Verificado, con `master` ya integrado (#74): `test:sandbox` (239/239, 5 nuevos), `test:ui` (22/22), `test:holdings` (9/9), `test:pipeline` (5/5), `npx tsc -b`, tipos de `api/`, `npm run lint` y `npm run build`. En el navegador, la vista previa y la respuesta del servidor en la partida a 320 y 1280 px, y en el sandbox y un reto en vivo a 1280 px. Se usó el código real de `api/`, con la sesión, la base de datos y los precios simulados en local. No se ha probado en un teléfono real, ni contra Supabase ni en producción.
- Decisiones que afectan a otras historias: actualizados los contratos SBX-03, 21 y 23. El libro recibe el nombre por `options.tickerLabel`, igual que recibe el catálogo por `isKnownTicker`, para no conocer la campaña. En el sandbox y en los retos en vivo los avisos quedan igual, con el ticker real (`VWCE`); un test lo comprueba. Sin cambios en `supabase/schema.sql`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/engine/sandbox/{ledger,orders,scoring}.ts`, `api/_campaign/timeMachine.ts`, `src/features/campana/components/CampanaPlayPanel.tsx`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`.

### 2026-12-25 · Punto de miles en las fichas de órdenes · opus · en revisión
- PR: [#74](https://github.com/aolivari/eftsimulator/pull/74).
- Hecho: en las tres fichas (Sandbox, máquina del tiempo y retos en vivo), escribir `1.000` en "Importe total (EUR)" preparaba una orden de 1 € y la registraba así al confirmar; `1.234,56` se rechazaba. Las tres copias de `parseDecimalInput` son ahora una sola función, `parseOrderAmount`, con las reglas de `parseNumberInput`. Lo demás se lee igual que antes.
- Verificado, con `master` ya integrado (#72 y #73): `test:ui` (22/22), `test:sandbox` (234/234), `test:holdings` (9/9), `test:pipeline` (5/5), `npx tsc -b`, `npm run lint` y `npm run build`. En el navegador, a 1280 y 320 px, tecleando en las tres fichas y mirando la vista previa, lo que recibe el servidor y lo que queda en el libro. Se usó el código real de `api/`, con la sesión, la base de datos y los precios simulados en local. No se ha probado en un teléfono real, ni contra Supabase ni en producción.
- Decisiones que afectan a otras historias: actualizado el contrato SBX-14. En "Participaciones", `1.250` son 1250, como en el resto de la web. A quien quería 1,25 casi siempre le faltará efectivo o participaciones, y la orden se rechaza. Con un ETF barato puede caber (1250 de AGGH son unos 6.400 €): entonces solo avisa el resumen, que muestra "1.250,0000 part." antes de confirmar. Sin cambios en `api/` ni en `supabase/schema.sql`.
- Pendiente o bloqueo: las órdenes ya registradas con la cantidad mal leída se quedan como están, porque el libro es inmutable. Aparte, de antes de este cambio: al vender de más en la máquina del tiempo, el aviso muestra el código interno (`CMP_GLOBAL_EQUITY`) en lugar del nombre de la clase.
- Archivos tocados: `src/shared/utils/{parseNumberInput,index}.ts`, `src/features/sandbox/components/SandboxMarketPanel.tsx`, `src/features/campana/components/{CampanaPlayPanel,CampanaLivePanel}.tsx`, `scripts/ui/ui.test.ts`, `AGENTS.md`, `docs/epicas/simulador-sandbox.md`.

### 2026-12-24 · Correcciones del QA en producción (tarjetas 1 a 9) · opus · en revisión
- Hecho:
  1. **Alta del sandbox (B5)**: un capital vacío, 0, negativo, con letras o de más de 100 millones muestra el error junto al campo y no crea la cartera. La aportación mensual se valida igual. Las calculadoras siguen ajustando el valor al rango.
  2. **Retos en vivo**: si faltan precios al vencer el plazo, no se fijan estrellas. El reto queda pendiente con un aviso y se puntúa cuando vuelven los datos.
  3. **Cambio de cuenta sin recargar**: Sandbox y Campaña se montan de cero con cada cuenta y descartan las respuestas tardías.
  4. **Avance de campaña**: si falla la escritura de los ingresos después de reservar el mes, la siguiente lectura los completa una sola vez.
  5. **Dividendo de una posición ya vendida**: se abona si se tenía antes de la fecha ex, una sola vez.
  6. **Idempotencia estricta**: la misma clave con otra cantidad da `409` (sandbox, campaña y retos en vivo).
  7. **Reglas de campaña en servidor**: confirmar el archivado, no avanzar más allá del final y cerrar solo con `finish: true`.
  8. **Escaneo legal de SBX-29**: ahora cubre todas las pantallas. Encontró 3 emojis en Cartera de ETFs, cambiados por texto.
  9. **`npm run test:ui`**: primera suite para la lógica de los formularios y del cambio de cuenta.
- Encontrado y corregido al probar en el navegador:
  - Escape en un campo numérico confirmaba lo escrito en lugar de descartarlo, también en las calculadoras.
  - Un valor escrito sin dar el foco al campo (herramientas de accesibilidad) no se confirmaba, y el alta usaba el anterior.
  - Tras cerrar sesión, el formulario de acceso conservaba el email y la contraseña de la cuenta anterior.
  - Los modales abiertos dentro de un bloque con animación de entrada se centraban en ese bloque y no en la ventana. El de "Abandonar reto" quedaba fuera de la pantalla.
- Verificado: `test:sandbox` (234/234), `test:ui` (8/8), `test:holdings` (9/9), `test:pipeline` (5/5), `npx tsc -b`, tipos de `api/`, `npm run lint` y `npm run build`. En el navegador, con el código real de `api/` y cuentas, base de datos y mercado simulados en local: tarjetas 1 a 7, y la barra inferior con "Más" a 320, 360, 375, 740 (apaisado) y 768 px. Es una emulación: no se ha probado en un teléfono real, ni contra Supabase ni en producción.
- Decisiones que afectan a otras historias: actualizados los contratos SBX-06, 10, 11, 12, 21, 22, 23, 25, 26, 28 y 29. No hay cambios en `supabase/schema.sql` ni en las variables de entorno. Una pestaña abierta con la versión anterior recibirá el `409` al archivar una partida hasta que se recargue. Tras desplegar, una cartera que vendió una posición antes de que se publicara su dividendo lo recibirá en la siguiente apertura, con la fecha ex original: su saldo puede subir sin que el usuario haya hecho nada.
- Pendiente o bloqueo:
  - Revisión humana de los 4 textos nuevos de la tabla de SBX-29 (marcados 24-12-2026) antes de fusionar.
  - Dos textos fuera del escaneo que conviene revisar: "La estrategia indexada más recomendada" (`src/data/famousPortfolios.ts`) y la insignia "Recomendado" (`src/data/multiYearTimelinePresets.ts`).
  - Para decidir: un plan guardado que se haya cargado en las calculadoras sigue puesto al cerrar sesión, a la vista de quien entre después (`loadSavedPlan` en `ETFSimulator.tsx`). Vaciarlo al salir haría perder los cambios sin guardar.
  - Corregido aparte en la PR #70, ya fusionada: al cambiar de pestaña, la nueva se abría a media página; y en móvil se cortaban las fechas de los retos en vivo.
- Archivos tocados: `api/_campaign/{liveChallenges,timeMachine}.ts`, `api/_sandbox/service.ts`, `src/engine/sandbox/{accrual,dividends,ledger,orders}.ts`, `src/features/campana/` (`CampanaView`, `CampanaLevelMap`, `CampanaArchiveModal`, `CampanaPlayPanel`, `CampanaLivePanel`, `campanaService.ts`, `types.ts`), `src/features/sandbox/` (`SandboxView`, `SandboxCreateForm`, `constants/createLimits.ts`), `src/features/cuentas/components/AuthModal.tsx`, `src/features/cartera/components/PortfolioAllocation.tsx`, `src/shared/ui/` (`Input`, `FormField`, `Modal`), `src/shared/utils/` (`accountScope.ts`, `parseNumberInput.ts`, `index.ts`), `src/index.css`, `scripts/sandbox/sandbox.test.ts`, `scripts/ui/ui.test.ts`, `package.json`, `AGENTS.md`, `README.md`, `docs/epicas/simulador-sandbox.md`.

### 2026-12-22 · Cierre de la épica · propietario/Claude · terminada
- Hecho: las 30 historias (SBX-01 a SBX-30) están fusionadas en `master`. La tabla de historias está al día. El saneamiento de `supabase/schema.sql` (niveles `nivel_1`…`nivel_5` y carteras activas duplicadas) se ejecutó en Supabase.
- Verificado en producción con una cuenta real: compra y venta en el sandbox (cuentas cuadradas al céntimo), historial, Nivel 1 de la máquina del tiempo completo con desvelado de fechas al final, y la API sin sesión (`401`, acciones desconocidas `400`, cuerpo de 70 KB `413`).
- Corregido tras la prueba (PR #68): límite de 64 KB por `Content-Length`, códigos `CMP_*` fuera de la interfaz de campaña y textos de Ciclos que juzgaban.
- Pendiente, fuera de esta épica: confirmar cómo se dispara `/api/news/ingest` (no tiene cron en `vercel.json`) y probar un reto en vivo de principio a fin. Las fechas y series de los niveles son legibles en el repositorio público (riesgo aceptado en SBX-28).

### 2026-12-22 · SBX-30 · haiku · en revisión
- Hecho: `AGENTS.md`, `README.md` y `.env.example` puestos al día con lo que hay en `master`. En `AGENTS.md`: las 9 pestañas (con el sandbox como portada), las features `sandbox/`, `campana/`, `noticias/`, `casos-uso/` y el stub `holdings/`, `api/sandbox.ts` con sus acciones, los módulos `_sandbox/` y `_campaign/`, las 8 tablas y las 2 RPC, las variables de entorno completas, el cron de noticias, los tests (`test:sandbox`, `test:holdings`, `test:pipeline`) y las trampas 7 a 13 (ids `nivel_N`, repo público, límite de funciones de Vercel, precio con mercado cerrado, escrituras y límites, `portfolioId` ajeno, ingesta sin cron). En `README.md`: qué hace cada pestaña y si pide cuenta, cómo funciona el sandbox y comprobaciones. En `.env.example`: `SUPABASE_URL` como alternativa y las variables de Telegram y Trello como opcionales.
- Verificado: `npx tsc -b`, `npm run lint`, `npm run build`, `npm run test:sandbox` (213/213), `npm run test:holdings` (9/9) y `npm run test:pipeline` (5/5). No se ha tocado `api/`, `src/` ni `supabase/`, así que la comprobación de tipos de `api/` no aplica.
- Decisiones que afectan a otras historias: ninguna nueva. No se cambió ningún contrato.
- Pendiente o bloqueo, para decidir el propietario:
  - `src/features/ciclos/components/CycleSimulator.tsx` ("Mejor que invertir todo al inicio") y `CycleTimelineModal.tsx` ("te beneficia en el largo plazo") siguen con texto que juzga, contra la regla de la épica. Están fuera de los archivos de esta historia, así que no se tocaron. Conviene una historia aparte o corregirlos en un cambio pequeño.
  - `api/news/ingest` no tiene cron en `vercel.json` (solo lo tiene `api/news/pipeline`). Confirmar cómo se dispara la ingesta antes de tocar el cron (trampa 13 de `AGENTS.md`).
  - Tabla de historias: sin tocar, la actualiza el propietario al fusionar.
- Archivos tocados: `AGENTS.md`, `README.md`, `.env.example`, `docs/epicas/simulador-sandbox.md` (solo este registro), `AI_SUMMARY.md`.

### 2026-12-22 · SBX-28 · opus · en revisión
- Hecho: revisadas las 5 vías de trampa de la tarjeta, con 20 tests nuevos en `scripts/sandbox/sandbox.test.ts` (bloque `SBX-28`, 213/213 en verde). Los almacenes en memoria se envuelven para emular el `UPDATE ... WHERE` condicional y los índices únicos de Supabase.
  - **Precio falso**: `buy`, `campaign_buy` y `live_buy` ignoran `price`, `amount`, `fee`, `executedAt`, `month`, `simulatedMonth` y `userId` del cliente. El motor rechaza precios e importes fuera de rango aunque vinieran de un proveedor corrupto. Sin fallos; solo se añadieron techos (`MAX_LEDGER_*`).
  - **Peticiones simultáneas**: corregidos 4 fallos. (1) Dos `campaign_advance` a la vez podían retroceder el mes o insertar ingresos de la carrera perdedora; ahora el mes se reserva con `expectedSimulatedMonth`. (2) Dos `finish` a la vez cerraban dos veces; ahora el cierre es `active → finished` condicional. (3) Dos altas con distinta `creationKey` creaban dos carteras activas; ahora lo impiden índices únicos parciales y se responde `409`. (4) Una orden de campaña que coincidía con un avance se ejecutaba con el precio del mes ya pasado; ahora se relee la partida antes de escribir. La compra doble con la misma `idempotencyKey` y la compra doble sin efectivo para ambas ya estaban bien (RPC con `FOR UPDATE`).
  - **Cartera ajena**: `state`, `comparison`, `buy`, `sell`, `reset`, `campaign_*` y `live_*` con el `portfolioId` de otro usuario responden `404`, y un `portfolioId` de otro modo (p. ej. un reto en vivo usado en `buy` del sandbox) también. El `userId` del cuerpo se ignora. Las tablas solo admiten `SELECT` propio por RLS; la escritura pasa por RPC con `service_role`.
  - **Meses futuros**: **fallo corregido**. Los ids de nivel (`'2008'`, `'2020'`...) revelaban la crisis jugada en cada respuesta y en el bundle; ahora son `nivel_1..nivel_5`. `campaign_state` solo devuelve precios hasta `simulatedMonth`, sin fechas ni tickers reales, y `campaign_advance` solo acepta 1 o 3 meses.
  - **Operar en partida o reto terminado**: tras `finish`, `campaign_buy`/`campaign_sell`/`campaign_advance` dan `409 portfolio_not_active`. Un reto archivado no admite órdenes. **Fallo corregido**: tras `endsAt`, `live_abandon` archivaba el reto vencido y así borraba un mal resultado; ahora lo cierra y puntúa, y responde `409 challenge_finished`.
- Riesgos aceptados (documentados, sin corregir):
  - **Precio atrasado fuera de horario (retos en vivo y sandbox)**: con el mercado cerrado se opera al último cierre de Yahoo (decisión de la épica). Quien ve lo que pasa después del cierre de Xetra (17:30, con EE. UU. abierto hasta las 22:00), los fines de semana o con noticias nocturnas puede comprar o vender a un precio que ya sabe desfasado y ganar al abrir. En los retos esto puede dar la 3.ª estrella (superar al plan en VWCE) y suavizar la caída máxima, porque la referencia invierte con cierres diarios y la valoración también usa cierres diarios. Se puede repetir cada día, aunque las comisiones por orden lo frenan. Cómo mitigarlo, si hace falta: rechazar `live_buy`/`live_sell` con `isMarketOpen === false` o ejecutarlas al siguiente cierre (órdenes pendientes, fuera de esta épica). Yahoo también puede ir con unos 15 minutos de retraso en sesión, y no hay antigüedad máxima para `priceAsOf`.
  - **Código público**: el repositorio es público, así que `api/_campaign/levels.ts` y `api/_campaign/series.json` (fechas reales y series completas) se pueden leer en GitHub. Los ids opacos quitan la filtración casual (red, bundle), no la deliberada. Para cerrarla habría que mover las series a un almacenamiento privado.
  - **Repetir un nivel ya revelado**: al terminar se ve el periodo real y se puede repetir el nivel sabiendo el futuro. Las estrellas guardan el mejor intento; es una decisión de producto (SBX-24 "Repetir este nivel").
  - **Ventana residual orden/avance en campaña**: entre la relectura y la RPC `sandbox_append_operations` quedan milisegundos. En el peor caso, una orden con el precio del mes anterior usaría el ingreso de 300 € del mes nuevo, sin ventaja informativa. Cerrarla del todo exige pasar el mes esperado a la RPC (cambio de firma).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-28". **SBX-30** debe documentar los ids `nivel_N`, los índices únicos y los límites. El frontend no necesita cambios: los ids llegan del servidor.
- **Tareas del propietario (Supabase)**: ejecutar `supabase/schema.sql`. Antes de crear los índices únicos, el saneamiento **archiva** las carteras activas duplicadas por usuario y modo (y por usuario y reto en `campaign_live`), conservando la más reciente; no borra nada. Para ver qué se archivaría, ejecuta antes: `select user_id, mode, level, count(*) from sandbox_portfolios where status = 'active' group by 1, 2, 3 having count(*) > 1;`. También migra `level` de `'2008'…'2022'` a `'nivel_1'…'nivel_5'` en `campaign_history`; las estrellas y el progreso se conservan.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `api/sandbox.ts`, `api/_sandbox/service.ts`, `api/_sandbox/store.ts`, `api/_campaign/levels.ts`, `api/_campaign/timeMachine.ts`, `api/_campaign/liveChallenges.ts`, `src/engine/sandbox/ledger.ts`, `src/engine/sandbox/orders.ts`, `src/engine/sandbox/scoring.ts`, `src/types/sandbox.ts`, `supabase/schema.sql`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-22 · SBX-29 · haiku · en revisión
- Hecho: retomada la revisión de cumplimiento a partir de los cambios sin commitear de la entrada anterior (no rehecha). Comprobado con búsqueda de texto que en `src/features/sandbox/` y `src/features/campana/` no quedan expresiones de recomendación, promesa de rentabilidad ni "te conviene"; los verbos "comprar"/"vender" aparecen solo en botones y en descripciones de operaciones registradas. Los avisos visibles están en `SandboxView` (sesión iniciada), `SandboxGuestInvite`, `CampanaView` (sesión iniciada), `CampanaGuestInvite` y el pie general de `ETFSimulator`. Verificado: `npx tsc -b`, `npm run lint`, `npm run build` y `npm run test:sandbox` (193/193). No se ha tocado `api/`, `supabase/` ni la tabla de historias.
- Decisiones que afectan a otras historias: sin cambios respecto a la entrada anterior (`SandboxOrderTicket.disclaimer` opcional). Fuera de alcance y sin tocar, por ser texto antiguo de la calculadora y no de la épica: `src/features/ciclos/components/CycleSimulator.tsx` ("Mejor que invertir todo al inicio") y `CycleTimelineModal.tsx` ("te beneficia en el largo plazo"), que contradicen la regla de no juzgar. Conviene decidir si se corrigen en SBX-30 o en una historia aparte.
- Pendiente o bloqueo: revisión humana del catálogo de textos legales (sección "Contratos entre historias > SBX-29") antes de fusionar, como indica la tarea del propietario.
- Archivos tocados: `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-22 · SBX-29 · helium · en revisión (trabajo previo, no fusionado)
- Hecho: completada la auditoría de cumplimiento legal, educativo y visual sobre `src/features/sandbox/`, `src/features/campana/`, `src/shared/ui/organisms/SandboxOrderTicket.tsx`, `src/app/ETFSimulator.tsx`, `src/data/sandboxCatalog.ts` y `src/engine/sandbox/taxes.ts`. Eliminada la insignia `"Recomendado"` heredada de `brokers.ts` en `SandboxCreateForm.tsx` y sustituido `"precio verificado"` por `"precio en euros (fuente pública no oficial Yahoo Finance)"` en `SandboxMarketPanel.tsx`. Unificados y completados los avisos visibles en `SandboxView` (ahora visible también en el alta inicial `SandboxCreateForm`), `SandboxGuestInvite`, `CampanaView` (cubre Máquina del tiempo y Retos en vivo), `CampanaGuestInvite`, `ETFSimulator` (pie lateral y móvil), `TAX_ESTIMATE_NOTE` (`taxes.ts`), `SandboxOrderTicket` (`disclaimer` opcional en Sandbox, Máquina del tiempo y Retos en vivo) y nota fiscal `snapshot.taxNote` en `CampanaPlayPanel` y `CampanaLivePanel` activo. Añadido test automático `SBX-29 · Cumplimiento legal, educativo y visual` en `scripts/sandbox/sandbox.test.ts` (con prefijo `sbx29_`) y documentado el catálogo literal completo en `docs/epicas/simulador-sandbox.md` y `AI_SUMMARY.md`.
- Decisiones que afectan a otras historias: `SandboxOrderTicket` añade la prop opcional retrocompatible `disclaimer?: string`. Ninguna otra firma o contrato de API cambia; no se han tocado `api/`, `supabase/` ni `api/_campaign/series.json`.
- Pendiente o bloqueo: ninguno; pendiente de revisión humana del catálogo de textos legales antes de fusionar.
- Archivos tocados: `src/engine/sandbox/taxes.ts`, `src/app/ETFSimulator.tsx`, `src/shared/ui/organisms/SandboxOrderTicket.tsx`, `src/features/sandbox/components/{SandboxView,SandboxGuestInvite,SandboxCreateForm,SandboxMarketPanel}.tsx`, `src/features/campana/components/{CampanaView,CampanaGuestInvite,CampanaPlayPanel,CampanaLivePanel}.tsx`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-22 · SBX-26 · helium · en revisión
- Hecho: añadidos en `src/features/campana/` los métodos cliente de `SBX-25` (`getLiveChallenges`, `startLiveChallenge`, `getLiveChallengeState`, `buyLiveChallengeAsset`, `sellLiveChallengeAsset`, `abandonLiveChallenge`, `getLiveChallengeQuotes`) en `services/campanaService.ts` y `types.ts`; creado `src/features/campana/components/CampanaLivePanel.tsx` (distinción frente a máquina del tiempo, tarjetas de `live_2w`/`live_1m`/`live_3m` con un solo reto activo por tipo y paralelo entre tipos, vista operativa con tarjeta negra única, indicador de diversificación, buscador `SANDBOX_CATALOG` + `SandboxOrderTicket`, modal de abandono, y vista de resultado con estrellas, condiciones, gráfica diaria Recharts sin degradados y reinscripción); conectado por defecto en `CampanaView.tsx` y reexportado en `src/features/campana/index.ts`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-26". Se reutiliza `SandboxOrderTicket` de `src/shared/ui` sin importar nada de `src/features/sandbox/`. `CampanaView` mantiene el slot opcional `renderLivePanel` por compatibilidad.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/features/campana/types.ts`, `src/features/campana/services/campanaService.ts`, `src/features/campana/components/CampanaLivePanel.tsx` (nuevo), `src/features/campana/components/CampanaView.tsx`, `src/features/campana/index.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-22 · SBX-25 · helium · en revisión
- Hecho: definidos los 3 retos en vivo (`live_2w`, `live_1m`, `live_3m`) en `api/_campaign/levels.ts` y sus contratos públicos en `src/types/sandbox.ts`; ampliado `src/engine/sandbox/scoring.ts` (`getHeldAssetClasses` y soporte opcional de `minAssetClasses` en `evaluateCampaignScore` / `scoreCampaignPortfolio` manteniendo compatibilidad total con `SBX-20`); habilitado `allowCampaignLive` en `src/engine/sandbox/accrual.ts` y `api/_sandbox/accrual.ts` sin alterar `shouldAccruePortfolio`; creado `api/_campaign/liveChallenges.ts` y conectado en `api/_sandbox/service.ts` y `api/sandbox.ts` (`live_challenges`, `live_start`, `live_state`, `live_buy`, `live_sell`, `live_abandon`, `live_archive`); añadidos tests `sbx25_*` en `scripts/sandbox/sandbox.test.ts` (definición, regla de 3 clases, 1 activo por tipo, rechazo `409 challenge_finished` y evaluación congelada en `endsAt` frente a ±50 % posterior).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-25". `SBX-26` consume las 6 acciones `live_*` en `/api/sandbox` y los tipos `LiveChallengesResponseBody`, `LiveChallengeStartResponseBody`, `LiveChallengeStateResponseBody`, `LiveChallengeOrderResponseBody` y `LiveChallengeAbandonResponseBody` de `src/types/sandbox.ts`; `SBX-28` puede verificar `409 active_challenge_exists`, `409 challenge_finished` tras `endsAt` y aislamiento entre usuarios.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/types/sandbox.ts`, `src/engine/sandbox/scoring.ts`, `src/engine/sandbox/accrual.ts`, `api/_sandbox/accrual.ts`, `api/_campaign/levels.ts`, `api/_campaign/liveChallenges.ts` (nuevo), `api/_sandbox/service.ts`, `api/sandbox.ts`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-22 · SBX-27 · hydrogen · en revisión
- Hecho: añadidos `HelpTooltip` y `GlossaryPanel` en `src/shared/ui/molecules/` (reexportados en `src/shared/ui/index.ts`) y soporte opcional `feeHelp`/`fifoHelp` en `SandboxOrderTicket.tsx`. Creados `src/features/sandbox/constants/helpTexts.ts` y `src/features/campana/constants/helpTexts.ts` con explicaciones educativas en tipo frase, sin emojis ni recomendaciones, sobre los 6 conceptos clave. Integradas ayudas contextuales y glosarios desplegables en `SandboxCreateForm`, `SandboxPortfolioPanel`, `SandboxBenchmarkChart`, `SandboxMarketPanel`, `SandboxHistoryPanel`, `CampanaLevelMap`, `CampanaPlayPanel` y `CampanaResultPanel` (puliendo en este último la presentación educativa del contexto histórico solo cuando `status === 'finished'`).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-27". `SBX-29` puede revisar de forma centralizada las copias educativas en `src/features/{sandbox,campana}/constants/helpTexts.ts` además de los componentes.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/shared/ui/molecules/HelpTooltip.tsx` (nuevo), `src/shared/ui/molecules/GlossaryPanel.tsx` (nuevo), `src/shared/ui/organisms/SandboxOrderTicket.tsx`, `src/shared/ui/index.ts`, `src/features/sandbox/constants/helpTexts.ts` (nuevo), `src/features/sandbox/components/{SandboxCreateForm,SandboxPortfolioPanel,SandboxBenchmarkChart,SandboxMarketPanel,SandboxHistoryPanel}.tsx`, `src/features/campana/constants/helpTexts.ts` (nuevo), `src/features/campana/components/{CampanaLevelMap,CampanaPlayPanel,CampanaResultPanel}.tsx`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-22 · SBX-24 · helium · en revisión
- Hecho: creado `src/features/campana/components/CampanaResultPanel.tsx` (revelación histórica con fechas reales e instrumentos `ACWI`/`SPY`/`QQQ`/`AGG`/`GLD`/`XLP`/`BIL`, tarjeta negra única `#0a0a0a` con estrellas `Star`, cifras `.num` y desglose objetivo de los 3 criterios, gráfica Recharts mes a mes con fechas `YYYY-MM`, crónica neutra de `tradeFacts` sin juicios ni recomendaciones, y acciones finales responsive a `375 px`), conectado en `CampanaView.tsx` (junto con reapertura del último resultado disponible desde `CampanaLevelMap.tsx`) y reexportado en `src/features/campana/index.ts`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-24". Se amplían `CampanaResultProps` y `CampanaLevelMapProps` con props opcionales retrocompatibles (`nextLevel`, `onNextLevel`, `startingNextLevel`; `availableResultLevelIds`, `onViewResult`).
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/features/campana/types.ts`, `src/features/campana/components/CampanaResultPanel.tsx` (nuevo), `src/features/campana/components/CampanaLevelMap.tsx`, `src/features/campana/components/CampanaView.tsx`, `src/features/campana/index.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-22 · SBX-17 · hydrogen · en revisión
- Hecho: añadida la acción `POST` `reset` (y alias `archive`) en `api/_sandbox/service.ts` y documentada en `api/sandbox.ts`, archivando la cartera `sandbox` activa (`status = 'archived'`) sin borrar filas ni `sandbox_operations` y devolviendo `EmptyPortfolioSnapshot` + `archivedPortfolioId` de forma idempotente. En `src/features/sandbox/` añadidos tipos (`ResetSandboxPortfolioInput`, `SandboxResetResponse`, `SandboxResetModalProps`), `resetSandboxPortfolio` en `sandboxService.ts`, el modal de confirmación `SandboxResetModal.tsx` (protección contra doble clic y errores en español) y el botón secundario **"Reiniciar cartera"** en la cabecera de `SandboxView.tsx` (respetando `renderHeaderActions`), reexportando todo desde `src/features/sandbox/index.ts`. Añadidos tests `sbx17_*` en `scripts/sandbox/sandbox.test.ts`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-17". Tras archivar, `state` devuelve `portfolio: null` y `create` permite crear una nueva cartera activa inmediatamente sin `409 active_portfolio_exists`; `SBX-28` puede verificar el aislamiento de `portfolioId` ajeno y rechazo de carteras de campaña en `action: 'reset'`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `api/_sandbox/service.ts`, `api/sandbox.ts`, `src/features/sandbox/types.ts`, `src/features/sandbox/services/sandboxService.ts`, `src/features/sandbox/components/SandboxResetModal.tsx` (nuevo), `src/features/sandbox/components/SandboxView.tsx`, `src/features/sandbox/index.ts`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-22 · SBX-23 · helium · en revisión
- Hecho: creado `src/features/campana/components/CampanaPlayPanel.tsx` (cabecera con progreso `Mes X de Y`, límite de caída y controles `Avanzar 1 mes` / `Avanzar 3 meses` / `Finalizar nivel`; tarjeta negra única `#0a0a0a`; gráfica base 100 Recharts hasta `simulatedMonth` con la rampa de `AGENTS.md` y leyenda interactiva; selector de clases anónimas y posiciones; movimientos por mes simulado sin año sintético; ticket compartido `SandboxOrderTicket` con previsualización `quoteBrokerBuy`/`quoteBrokerSell` e idempotencia), añadidas props opcionales retrocompatibles `priceLabel` y `priceDateLabel` en `src/shared/ui/organisms/SandboxOrderTicket.tsx`, y conectado `CampanaPlayPanel` en `CampanaView.tsx` e `index.ts`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-23". `SandboxOrderTicket` mantiene compatibilidad total con `SandboxMarketPanel`; al pulsar `Finalizar nivel`, `CampanaPlayPanel` llama a `onFinished(res)` para pasar automáticamente a la vista de resultado (`SBX-24`).
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/shared/ui/organisms/SandboxOrderTicket.tsx`, `src/features/campana/components/CampanaPlayPanel.tsx` (nuevo), `src/features/campana/components/CampanaView.tsx`, `src/features/campana/index.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-22 · SBX-16 · helium · en revisión
- Hecho: implementado el reconstruido diario en servidor en `api/_sandbox/history.ts` (`createYahooDailyHistoryProvider`, `buildSandboxPortfolioComparison`) y expuesto en `/api/sandbox` bajo `action=comparison` (con alias `history`) en `api/_sandbox/service.ts` y `api/sandbox.ts`, inyectando `SandboxServiceDeps.history` para pruebas deterministas sin red. Añadidos los tipos compartidos en `src/types/sandbox.ts` y `src/features/sandbox/types.ts`, el cliente `getSandboxComparison()` en `src/features/sandbox/services/sandboxService.ts`, y el componente `src/features/sandbox/components/SandboxBenchmarkChart.tsx` conectado por defecto en `chartSlot` de `SandboxPortfolioPanel` desde `SandboxView.tsx` (reexportado en `src/features/sandbox/index.ts`). Añadida batería de tests `sbx16_*` en `scripts/sandbox/sandbox.test.ts` (equivalencia exacta a `0,00 €` replicando VWCE, serie multi-ETF, autenticación, cartera recién creada de 1 punto y precios faltantes).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-16". `SandboxComparisonPoint` y `SandboxComparisonSummary` viven en `src/types/sandbox.ts` y el endpoint único `/api/sandbox` añade las acciones de lectura `comparison` / `history` sin consumir funciones extra de Vercel.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/types/sandbox.ts`, `api/_sandbox/history.ts` (nuevo), `api/_sandbox/service.ts`, `api/sandbox.ts`, `src/features/sandbox/types.ts`, `src/features/sandbox/services/sandboxService.ts`, `src/features/sandbox/components/SandboxBenchmarkChart.tsx` (nuevo), `src/features/sandbox/components/SandboxView.tsx`, `src/features/sandbox/index.ts`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-22 · SBX-22 · helium · en revisión
- Hecho: creada la feature `src/features/campana/` (`types.ts`, `services/campanaService.ts`, `components/CampanaGuestInvite.tsx`, `components/CampanaLevelMap.tsx`, `components/CampanaView.tsx`, `index.ts`) y sustituido `CampanaPlaceholderPanel` en `src/app/ETFSimulator.tsx` por `<CampanaView onOpenAuth={() => setAuthModalOpen(true)} onOpenCalculator={() => setActiveTab('overview')} />`, limpiando código muerto e importaciones sin uso.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-22". `CampanaView` deja listos los contratos `CampanaPlayProps` (`renderPlayView` para SBX-23), `CampanaResultProps` (`renderResultView` para SBX-24) y `CampanaLivePanelProps` (`renderLivePanel` en la subpestaña `'live'` para SBX-26), además de `campanaService` con las 6 acciones de `SBX-21`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/features/campana/types.ts` (nuevo), `src/features/campana/services/campanaService.ts` (nuevo), `src/features/campana/components/CampanaGuestInvite.tsx` (nuevo), `src/features/campana/components/CampanaLevelMap.tsx` (nuevo), `src/features/campana/components/CampanaView.tsx` (nuevo), `src/features/campana/index.ts` (nuevo), `src/app/ETFSimulator.tsx`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-21 · SBX-21 · helium · en revisión
- Hecho: implementado el backend completo de la máquina del tiempo en `api/_campaign/timeMachine.ts` e integrado en `/api/sandbox` (`api/_sandbox/service.ts`, `api/sandbox.ts`), ampliando `supabase/schema.sql`, `api/_sandbox/store.ts`, `api/_sandbox/mappers.ts`, `src/types/sandbox.ts` y `src/engine/sandbox/scoring.ts` (`CAMPAIGN_ASSET_TICKERS`). Añadidos tests integrales `sbx21_*` en `scripts/sandbox/sandbox.test.ts`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-21". Todos los tipos de respuesta (`CampaignLevelsResponseBody`, `CampaignStateSnapshot`, `CampaignFinishedResult`, `CampaignTradeFact`, etc.) y `CAMPAIGN_ASSET_TICKERS` viven en `src/types/sandbox.ts` y `src/engine/sandbox/scoring.ts` para que SBX-22, SBX-23 y SBX-24 los consuman sin importar nada de `api/`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `supabase/schema.sql`, `src/types/sandbox.ts`, `src/engine/sandbox/scoring.ts`, `api/_sandbox/mappers.ts`, `api/_sandbox/store.ts`, `api/_campaign/timeMachine.ts` (nuevo), `api/_sandbox/service.ts`, `api/sandbox.ts`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-18 · helium · en revisión
- Hecho: reordenada la navegación de `src/app/ETFSimulator.tsx` para poner `sandbox` como portada por defecto (`<SandboxView />`) y `campana` (`CampanaPlaceholderPanel` educativo con `ViewTemplate`, listo para sustituirse por `<CampanaView />` en SBX-22) delante de todas las herramientas de la calculadora (`overview`, `allocation`, `annual`, `cycles`, `brokers`, `news`, `cases`). Añadido acceso de 1 clic `Abrir calculadora sin registro` en `sandbox` cuando no hay sesión, transición a `overview` al cargar un plan guardado desde `sandbox`/`campana`, y soporte en `Tabs.BottomBar` (`matchValues` y `onSelect`) para ofrecer 5 botones en barra inferior móvil + menú `Más` sin solapamientos a `375 px`. Subtítulos con "simulador con precios de mercado" y dinero ficticio, sin "trading real".
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-18". Los identificadores de pestaña en `ETFSimulator.tsx` quedan fijados como `'sandbox'` y `'campana'` para SBX-22, SBX-23 y SBX-26.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/shared/ui/compound/Tabs.tsx`, `src/app/ETFSimulator.tsx`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-21 · SBX-11 · carbon · en revisión
- Hecho: motor puro de devengo cronológico y detección/valoración de splits en `src/engine/sandbox/accrual.ts` (`planPortfolioAccrual`, `detectPositionSplits`, `valuePositionsWithSplits`, `closedQuartersBetween`, `quarterClosingIso`, `custodyIdempotencyKey`, `shouldAccruePortfolio`); tipos `CorporateSplitEvent` y `SplitWarning` en `src/types/sandbox.ts`; proveedor Yahoo de eventos corporativos en EUR (`createYahooCorporateEventsProvider`, `validateYahooCorporateEvents` con `yahooFinance.chart(..., { events: 'div,splits' })`) en `api/_sandbox/quotes.ts`; orquestador atómico `accrueSandboxPortfolioOnOpen` en `api/_sandbox/accrual.ts` conectado por defecto en `api/_sandbox/service.ts` (`state`/`get`, `buy`/`sell` y reintentos de `create`) y `api/sandbox.ts`; 5 tests integrales nuevos en `scripts/sandbox/sandbox.test.ts` (176/176 en verde).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-11". Los dividendos se fechan en `exDate` (`executedAt = exDate`) para evitar rechazos si se vende entre ex y pago; la custodia cierra en `YYYY-MM-DDT23:59:59.999Z` (`custody:YYYY-QN`) y expone el aplazado pendiente en `accrual.deferredCustody`. Ante splits sobre lotes abiertos, el libro inmutable conserva `recordedShares`, la valoración usa `adjustedShares` (`valuePositionsWithSplits`) y la respuesta expone `splitWarnings` en `accrual` y `valuation` para que SBX-13 muestre el aviso junto a la posición.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/types/sandbox.ts`, `src/engine/sandbox/accrual.ts` (nuevo), `api/_sandbox/quotes.ts`, `api/_sandbox/accrual.ts` (nuevo), `api/_sandbox/service.ts`, `api/sandbox.ts`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-21 · SBX-15 · hydrogen · en revisión
- Hecho: creado `src/features/sandbox/components/SandboxHistoryPanel.tsx` (orden descendente con desempate inverso de inserción, filtros por tipo, detalle operativo a 4 decimales en compras/ventas y retención del 19 % en dividendos, importes/comisiones con `.num` y `formatCurrency`, ceros en `text-slate-500`, estados vacíos y vista móvil a 375 px + tabla de escritorio), conectado por defecto en `SandboxView.tsx` y reexportado en `src/features/sandbox/index.ts`. Añadido parámetro opcional `digits = 0` a `formatCurrency` en `src/shared/utils/index.ts`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-15". `formatCurrency(value, 2)` mantiene compatibilidad completa con las llamadas existentes de 1 argumento (`digits = 0`).
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/shared/utils/index.ts`, `src/features/sandbox/components/SandboxHistoryPanel.tsx` (nuevo), `src/features/sandbox/components/SandboxView.tsx`, `src/features/sandbox/index.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-14 · helium · en revisión
- Hecho: creado el organismo compartido `src/shared/ui/organisms/SandboxOrderTicket.tsx` (reexportado en `src/shared/ui/index.ts`) y el panel `src/features/sandbox/components/SandboxMarketPanel.tsx` (conectado como panel por defecto en `Tabs.Panel value="market"` de `SandboxView` y reexportado en `src/features/sandbox/index.ts`).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-14". `SandboxOrderTicket` vive en `src/shared/ui` sin importaciones de dominio para que **SBX-23** (`src/features/campana/`) lo reutilice directamente sin romper `eslint-plugin-boundaries`; soporta `priceAsOfLabel` para fechas simuladas (p. ej. `"Mes 3"`), compra por importe total o participaciones (4 decimales), venta parcial o `Toda la posición`, desglose previo completo con clase `num`, bloqueo durante `submitting` y un único botón primario `#141414`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/shared/ui/organisms/SandboxOrderTicket.tsx` (nuevo), `src/shared/ui/index.ts`, `src/features/sandbox/components/SandboxMarketPanel.tsx` (nuevo), `src/features/sandbox/components/SandboxView.tsx`, `src/features/sandbox/index.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-13 · helium · en revisión
- Hecho: creado `src/features/sandbox/components/SandboxPortfolioPanel.tsx` (`SandboxPortfolioPanelProps` extendiendo `SandboxPanelProps` con `chartSlot?: ReactNode`), conectado en `SandboxView.tsx` como panel por defecto de la pestaña `portfolio` y reexportado desde `src/features/sandbox/index.ts` y `src/features/sandbox/types.ts`. Incluye tarjeta negra única, aviso ámbar para `missingPrices`, listado de posiciones abiertas (tarjetas apiladas a `375 px` y tabla en `md:`+), estado vacío neutro y desglose de `summarizeCosts` junto a `taxNote`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-13". SBX-16 puede pasar la gráfica comparativa por `chartSlot` de `SandboxPortfolioPanel` o montándola dentro de `renderPortfolioPanel` envolviendo `<SandboxPortfolioPanel {...props} chartSlot={...} />`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/features/sandbox/components/SandboxPortfolioPanel.tsx` (nuevo), `src/features/sandbox/components/SandboxView.tsx`, `src/features/sandbox/types.ts`, `src/features/sandbox/index.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.



### 2026-12-21 · SBX-12 · helium · en revisión
- Hecho: creada la feature `src/features/sandbox/` respetando `eslint-plugin-boundaries` (`types.ts`, `services/sandboxService.ts`, `components/SandboxGuestInvite.tsx`, `components/SandboxCreateForm.tsx`, `components/SandboxView.tsx` e `index.ts`), sin tocar `src/app/ETFSimulator.tsx`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-12". `SandboxView` gestiona los 5 estados (sin sesión/entorno, cargando, error con reintento, formulario de alta y cartera activa con pestañas internas `portfolio`, `market` y `history`), expone `SandboxPanelProps` (`snapshot`, `onSnapshotChange`, `onReload`, `onNavigateSection`) y `SandboxViewProps` (`renderPortfolioPanel`, `renderMarketPanel`, `renderHistoryPanel`, `renderHeaderActions`, `onOpenAuth`, `initialSection`) para que SBX-13, 14, 15, 16, 17 y 18 conecten sus piezas sin reescribir la base.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/features/sandbox/types.ts` (nuevo), `src/features/sandbox/services/sandboxService.ts` (nuevo), `src/features/sandbox/components/SandboxGuestInvite.tsx` (nuevo), `src/features/sandbox/components/SandboxCreateForm.tsx` (nuevo), `src/features/sandbox/components/SandboxView.tsx` (nuevo), `src/features/sandbox/index.ts` (nuevo), `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.


### 2026-12-21 · SBX-20 · carbon · en revisión
- Hecho: tipos de niveles, revelación, estrellas y progreso en `src/types/sandbox.ts` (reexportados en `src/types/index.ts`); motor puro de puntuación y desbloqueo secuencial en `src/engine/sandbox/scoring.ts`; definición en servidor de los 5 niveles históricos (`2008`, `2011`, `2013-2017`, `2020`, `2022`) con 10.000 € + 300 €/mes y etiquetas anónimas educativas en `api/_campaign/levels.ts`; 17 tests nuevos en `scripts/sandbox/sandbox.test.ts` (139/139 en verde), incluyendo verificación programática de 0 huecos `null` contra `api/_campaign/series.json` y demostración de que 1 frente a 50 operaciones dan idéntica puntuación.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-20". El nivel `2008` arranca en `2008-03` (`2008-03..2009-12`, 22 meses) porque `ACWI` es `null` antes de `2008-03` en `series.json`. Las estrellas `1..3` son progresivas/acumulativas (3 estrellas exigen terminar, respetar `maxDrawdownLimit` e igualar o superar el valor final del plan automático) y `criteria` expone las 3 banderas individuales para SBX-24. SBX-21 debe usar `toPublicCampaignLevel` durante la partida y adjuntar `level.reveal` solo al terminar; SBX-25 reutiliza `CampaignLevelPublicMeta` (`kind: 'live'`, `durationDays`, `minAssetClasses`) y `scoreCampaignPortfolio`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/types/sandbox.ts`, `src/engine/sandbox/scoring.ts` (nuevo), `api/_campaign/levels.ts` (nuevo), `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-10 · neon · en revisión
- Hecho: endpoint único `api/sandbox.ts` con servicio desacoplado en `api/_sandbox/{service,quotes,store}.ts` (acciones `create`, `state`/`get`, `buy`, `sell` y `quote`), constructor puro de órdenes con comisión por bróker `src/engine/sandbox/orders.ts` (`quoteBrokerBuy`, `quoteBrokerSell`) y batería de 19 tests en `scripts/sandbox/sandbox.test.ts` (141 en total, todos en verde).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-10". Una sola cartera `sandbox` activa por usuario (`409 active_portfolio_exists`); punto de extensión `accrueOnOpen` listo para SBX-11; `quote` y `quoteBrokerBuy`/`quoteBrokerSell` listos para SBX-14.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `api/sandbox.ts` (nuevo), `api/_sandbox/service.ts` (nuevo), `api/_sandbox/quotes.ts` (nuevo), `api/_sandbox/store.ts` (nuevo), `src/engine/sandbox/orders.ts` (nuevo), `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`.

### 2026-12-21 · SBX-07 · carbon · en revisión
- Hecho: `src/engine/sandbox/contributions.ts` (calendario mensual determinista en UTC con ajuste de fin de mes/bisiestos, `executedAt` real de cada vencimiento e idempotencia `contribution:YYYY-MM`) y `src/engine/sandbox/benchmark.ts` (cartera sombra pura en `VWCE` con los mismos ingresos, fechas, comisiones y custodia del mismo `brokerId`, efectivo sobrante acumulado sin saldo negativo y funciones de valoración puntual y serie temporal). 13 tests nuevos en `scripts/sandbox/sandbox.test.ts` (135 en total, todos en verde).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-07". SBX-11 usa `resolvePortfolioStartedAt` + `planContributions` en el devengo al abrir; SBX-16 usa `buildBenchmarkFromOperations`, `createPriceResolver`, `buildValuationSeries` y `valueBenchmarkSeries`; SBX-20 reutiliza `buildBenchmark`/`buildBenchmarkFromOperations` (con `validateCatalog: false` si usa ticker sintético de clase de activo o con `VWCE` directo) y `valueBenchmarkSeries` + `computePortfolioMetrics` para evaluar la 3.ª estrella.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/engine/sandbox/contributions.ts` (nuevo), `src/engine/sandbox/benchmark.ts` (nuevo), `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.



### 2026-12-21 · SBX-08 · sonet · en revisión
- Hecho: `src/engine/sandbox/metrics.ts` con rentabilidad ponderada por tiempo (la aportación no cuenta como ganancia), máxima caída sobre esa serie y costes acumulados (comisiones, custodia, impuestos estimados). 16 tests nuevos en `scripts/sandbox/sandbox.test.ts` (82 en total, todos verdes).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-08". SBX-13/16 deben aportar la serie de valoraciones; SBX-20 usa `maxDrawdown().depth`; SBX-05 aporta `estimatedTaxes`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/engine/sandbox/metrics.ts` (nuevo), `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-06 · sonet · en revisión
- Hecho: `src/engine/sandbox/dividends.ts` convierte eventos de dividendo en operaciones `dividend` (solo cobra quien tenía participaciones antes de la fecha ex, retención del 19 % guardada en la operación, idempotente por ticker + fecha ex) y resume la retención por año para impuestos. 8 tests nuevos en `scripts/sandbox/sandbox.test.ts` (74 en total).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-06".
- Pendiente o bloqueo: ninguno. SBX-11 debe obtener los eventos de dividendo (fuente por decidir) y tener en cuenta el aviso sobre ventas entre la fecha ex y el pago.
- Archivos tocados: `src/engine/sandbox/dividends.ts` (nuevo), `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-05 · opus · en revisión
- Hecho: `src/engine/sandbox/taxes.ts` con `estimateTaxes` (lotes FIFO reutilizando `consumeFifo`, compensación de pérdidas en el año natural, dividendos con retención y custodia deducible), `savingsTax`, `taxYear`, `netValueAfterTaxes`, la constante única `SAVINGS_TAX_BRACKETS` verificada en el manual de Renta 2025 de la AEAT y el texto `TAX_ESTIMATE_NOTE`. Tipos `SavingsTaxBracket`, `RealizedLotPart`, `RealizedGain`, `TaxYearSummary` y `TaxEstimate` en `src/types/sandbox.ts`. 17 tests nuevos en `scripts/sandbox/sandbox.test.ts` (compras a distinto precio, venta parcial, pérdidas en el mismo año y en otro, compensación con dividendos, cambio de tramo, año en hora de Madrid, provisión sin tocar el efectivo); `npm run test:sandbox` pasa 83/83.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-05". SBX-06 debe registrar la retención en `withholding`/`netAmount` (ya lo exige el motor), porque la provisión la resta de la cuota. SBX-08 y SBX-13 toman los impuestos estimados de `estimate.provision` y restan del valor neto con `netValueAfterTaxes`, nunca del efectivo.
- Pendiente o bloqueo: ninguno. Si se quiere mostrar el impuesto latente ("si vendieras hoy"), es una ampliación de este archivo.
- Archivos tocados: `src/engine/sandbox/taxes.ts` (nuevo), `src/types/sandbox.ts`, `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-04 · sonet · en revisión
- Hecho: `src/engine/sandbox/fees.ts` con comisión de orden manual por bróker, trimestres naturales, condición de actividad de ING y custodia aplazable si no hay efectivo; 15 tests nuevos en `scripts/sandbox/sandbox.test.ts` (81 en total, todos pasan).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-04". SBX-07 usa `calculateOrderFee` para las compras del plan automático (con Trade Republic cobraría 1 € por orden manual; si se quiere el plan de ahorro gratis, SBX-07 debe decidirlo explícitamente). SBX-11 usa `calculateCustodyForQuarter` y `limitCustodyToCash`.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/engine/sandbox/fees.ts` (nuevo), `scripts/sandbox/sandbox.test.ts`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-09 · opus · en revisión
- Hecho: sección 5 de `supabase/schema.sql` con `sandbox_portfolios`, `sandbox_operations` (RLS de solo lectura del dueño, sin escritura de cliente, borrado en cascada) y las funciones `sandbox_create_portfolio` y `sandbox_append_operations` (bloqueo `FOR UPDATE`, idempotencia por clave y por evento de dividendo, sin saldo ni participaciones negativas), ejecutables solo por `service_role`. Probado en PGlite 0.6.3 (Postgres 19 en memoria) con stubs de `auth.users`, `auth.uid()` y los roles de Supabase: el esquema se ejecuta dos veces sin error y pasan 27 casos (doble clic, saldo justo, lote que falla a medias, cartera ajena o archivada, decimales de más, RLS, permisos y cascada).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-09". SBX-10 debe llamar a las dos funciones por RPC con la clave de servicio y el `user_id` sacado del token, y redondear importes a 2 decimales y participaciones a 4 antes de enviarlos. SBX-11 puede mandar todas las operaciones vencidas en un solo lote. SBX-17 archiva con `update sandbox_portfolios set status = 'archived'`. SBX-21 avanza `simulated_month` con un `update`; si necesita guardar estrellas, añade columnas a `sandbox_portfolios`.
- Pendiente o bloqueo: el propietario debe ejecutar la sección 5 de `supabase/schema.sql` en el SQL Editor. No se ha probado la concurrencia real (PGlite usa una sola conexión): la garantía se apoya en el `select … for update` sobre la cartera, que en Postgres con `read committed` (el nivel de Supabase) hace esperar a la segunda petición hasta que la primera confirme, y después recalcula el saldo. `npm run test:sandbox` aún no existe: lo crea SBX-03.
- Archivos tocados: `supabase/schema.sql`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-03 · opus · en revisión
- Hecho: motor puro del libro en `src/engine/sandbox/ledger.ts` (derivar estado, aplicar y validar operaciones, FIFO, presupuestos de compra y venta, valoración) y 66 tests con `node --test` en `scripts/sandbox/sandbox.test.ts`, incluidas secuencias aleatorias de compra y venta que comprueban que el redondeo no crea ni destruye dinero. Script `npm run test:sandbox` en `package.json`.
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-03". En particular: la API debe usar `appendOperation` y construir órdenes con `quoteBuy`/`quoteSell`; la custodia y las comisiones sueltas no pueden dejar el efectivo en negativo (SBX-04/SBX-11 deciden qué hacer si no hay efectivo); `consumeFifo` está disponible para SBX-05.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/engine/sandbox/ledger.ts` (nuevo), `scripts/sandbox/sandbox.test.ts` (nuevo), `package.json`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-02 · flash · en revisión
- Hecho: catálogo cerrado en `src/data/sandboxCatalog.ts` con 29 instrumentos UCITS/ETC cotizados en EUR sin apalancados ni inversos, contrastados con las fichas de emisor y verificados en vivo contra Yahoo Finance mediante `scripts/sandbox/verificar-catalogo.mjs` (29/29 con precio válido en EUR).
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-02". `yahooSymbol` fija el símbolo exacto en EUR para que `api/sandbox.ts` consulte un único símbolo sin ambigüedad de divisa. `WCBR` corresponde a *WisdomTree Cybersecurity UCITS ETF USD Acc* (`IE00BLPK3577`, `WCBR.MI`, TER `0.45`) y los TER de Vanguard (`VWCE`, `VWRL`, `VAGF`), `SXRV`, `XGLE`, `IEAC` y `EQQQ` reflejan los vigentes en las fichas de emisor.
- Pendiente o bloqueo: ninguno.
- Archivos tocados: `src/data/sandboxCatalog.ts`, `scripts/sandbox/verificar-catalogo.mjs`, `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-19 · argon · en revisión
- Hecho: Creado `scripts/sandbox/generar-series.mjs` (lee `ASSET_CLASS_PROXIES` directamente de `api/history.ts`, descarga velas mensuales `1mo` desde `2006-01` hasta el último mes cerrado en Yahoo Finance, convierte USD a EUR con `EURUSD=X` de cada mes, conserva huecos como `null` sin rellenarlos, informa de huecos y escribe de forma atómica) y generada la instantánea `api/_campaign/series.json` (40,4 KB, 251 meses: `2006-01`..`2026-11`).
- Decisiones que afectan a otras historias:
  - El nivel `2008` (SBX-20/21) debe tener en cuenta que `global_equity` (`ACWI`) arranca en `2008-03` (faltan `2006-01..2008-02`, 26 meses), mientras que `cash` (`BIL`) arranca en `2007-05` (faltan `2006-01..2007-04`, 16 meses). Si un nivel de 2008 empieza antes de `2008-03`, `global_equity` será `null` en esos meses; o se arranca el nivel en `2008-03` o se omite esa clase en ese nivel.
  - Los precios guardados son `adjclose` en EUR (rentabilidad total, reflejan dividendos y splits) alineados 1:1 con `meses`.
  - `api/_campaign/series.json` no se importa en `src/` ni consume slot de función serverless en Vercel.
- Pendiente o bloqueo: `npm run test:sandbox` aún no existe en `package.json` porque se introduce en SBX-03 (no se añadió a `package.json` para evitar conflictos con SBX-03).
- Archivos tocados: `scripts/sandbox/generar-series.mjs` (nuevo), `api/_campaign/series.json` (nuevo), `docs/epicas/simulador-sandbox.md`, `AI_SUMMARY.md`.

### 2026-12-21 · SBX-01 · sonet · en revisión
- Hecho: tipos del libro en `src/types/sandbox.ts` y reexportados desde `src/types/index.ts`; contrato anotado en "Contratos entre historias".
- Decisiones que afectan a otras historias: ver "Contratos entre historias > SBX-01" (comisión dentro de buy/sell, dividendo con bruto/retención/neto, idempotencyKey en toda operación).
- Pendiente o bloqueo: ninguno. SBX-20 ampliará este archivo con tipos de niveles y puntuación.
- Archivos tocados: src/types/sandbox.ts, src/types/index.ts, docs/epicas/simulador-sandbox.md, AI_SUMMARY.md

```
### [fecha] SBX-NN · agente · estado
- Hecho:
- Decisiones que afectan a otras historias:
- Pendiente o bloqueo:
- Archivos tocados:
```

## Reglas de Git (todas las historias)
1. Crear la rama desde `origin/master`: `git fetch origin master` y luego `git checkout -b <rama> origin/master`.
2. Antes de crear la PR: `git fetch origin master`, integrar `origin/master`, resolver conflictos, repetir `npx tsc -b` y `npm run lint`.
3. Commits en español con estilo `feat:` / `fix:` / `chore:`.
4. No editar la tabla de historias: la actualiza el propietario (o Claude) al fusionar cada PR, para evitar conflictos entre historias en paralelo. Sí se añade la entrada del Registro de traspasos y, si la historia fija una decisión, su contrato.
