# SBX-08 · Métricas de la cartera

## Solución
Módulo puro `src/engine/sandbox/metrics.ts`:
- `timeWeightedReturn`: rentabilidad ponderada por tiempo (TWR). Cada tramo entre valoraciones descuenta lo ingresado en él, así que una aportación no cuenta como ganancia. Índice base 100.
- `maxDrawdown`: máxima caída sobre esa serie (profundidad, fechas de máximo, mínimo y recuperación).
- `summarizeCosts`: comisiones (órdenes y sueltas), custodia e impuestos estimados (los pasa quien llama, de SBX-05); la retención de dividendos se informa aparte.
- `computePortfolioMetrics`: lo junta todo, con total ingresado y ganancia.

## Archivos
- `src/engine/sandbox/metrics.ts` (nuevo): el motor de métricas.
- `scripts/sandbox/sandbox.test.ts`: 16 tests nuevos (aportaciones, encadenado, caída con aportación grande, costes, coma flotante).
- `docs/epicas/simulador-sandbox.md`: contrato SBX-08 y entrada en el Registro de traspasos (tabla de historias sin tocar).

## Cómo probarlo
`npm run test:sandbox` (82 tests), `npx tsc -b`, `npm run lint`, `npm run build`: todo pasa. No hay interfaz en esta historia.
