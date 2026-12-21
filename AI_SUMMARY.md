# SBX-01 · Tipos y contratos del libro de operaciones

## Solución
Nuevo `src/types/sandbox.ts` con los tipos del simulador con dinero ficticio: cartera (`sandbox | campaign_history | campaign_live`), operaciones (`deposit`, `buy`, `sell`, `fee`, `custody`, `dividend`) como unión discriminada, lote FIFO, posición y `LedgerState` derivado. Documenta que solo las operaciones son fuente de verdad, importes en EUR con 2 decimales y participaciones con 4.

## Archivos
- `src/types/sandbox.ts` (nuevo): los tipos.
- `src/types/index.ts`: reexporta el nuevo archivo.
- `docs/epicas/simulador-sandbox.md`: tabla de historias, sección Contratos y Registro de traspasos.

## Cómo revisarlo
`npx tsc -b`, `npm run lint` y `npm run build`; leer `src/types/sandbox.ts`. No hay cambios de interfaz ni de `api/`.
