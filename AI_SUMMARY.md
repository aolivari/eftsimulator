# SBX-04 · Comisiones del bróker en compras, ventas y custodia

## Solución
Nuevo módulo puro `src/engine/sandbox/fees.ts` que aplica las reglas de `src/data/brokers.ts` a las operaciones del sandbox, sin modificar `brokers.ts` ni `simulation.ts` (así `runSimulation` no cambia):

- `calculateOrderFee(brokerId, side, amount, { isPromoEligible })`: comisión de una orden manual. Trade Republic cobra 1 €; MyInvestor 0,12 %; ING 3 € + 0,1 % (compra promocionada gratis, venta siempre de pago); banca tradicional 12 €.
- Trimestres naturales UTC (`calendarQuarterOf`, `calendarQuarter`, `previousQuarter`, `isInQuarter`) y `operatedInQuarter`: solo cuentan compras y ventas.
- `calculateCustodyForQuarter(...)`: custodia del trimestre, incluida la condición de actividad de ING (0 € si operó, 4,84 € por ETF si no; `ing_inactive` siempre paga).
- `limitCustodyToCash(amount, cash)`: no deja el efectivo en negativo y devuelve la parte aplazada.

## Archivos
- `src/engine/sandbox/fees.ts` (nuevo): el motor de comisiones.
- `scripts/sandbox/sandbox.test.ts`: 15 tests nuevos (81 en total).
- `docs/epicas/simulador-sandbox.md`: contrato SBX-04 y entrada en el Registro de traspasos (la tabla de historias no se toca).

## Cómo probarlo
`npm run test:sandbox`, `npx tsc -b`, `npm run lint` y `npm run build` (todos pasan).
