# SBX-28 · Revisión de trampas y seguridad

## Resumen
He intentado romper el sandbox, la máquina del tiempo y los retos en vivo por las cinco vías de la tarjeta. Cada fallo encontrado está corregido y cubierto por un test, o anotado como riesgo aceptado en el Registro de traspasos de `docs/epicas/simulador-sandbox.md`.

Retomé el trabajo de un agente anterior: sus cambios sin commitear (bloqueo optimista, techos de importes, `hasOwnProperty.call`, índices únicos) quedaron revisados y en un commit propio. Encontré un `Object.hasOwn` que se le había pasado en `timeMachine.ts` y lo sustituí.

| Vía | Resultado |
|---|---|
| Precio falso | Sin fallos: el servidor ignora `price`, `amount`, `fee`, `executedAt`, `month` y `userId` del cliente. Se añaden techos de importe, precio y participaciones en el motor. |
| Peticiones simultáneas | 4 fallos corregidos: avances de mes simultáneos, doble cierre, dos carteras activas a la vez y una orden de campaña a precio de un mes ya pasado. |
| Cartera ajena | Sin fallos: todas las acciones responden `404` con un `portfolioId` ajeno o de otro modo. |
| Meses futuros | Fallo corregido: los ids de nivel (`'2008'`, `'2020'`...) revelaban la crisis jugada; ahora son `nivel_1`…`nivel_5`. |
| Reto terminado | Fallo corregido: tras `endsAt`, `live_abandon` archivaba el reto y borraba un mal resultado; ahora lo cierra, lo puntúa y responde `409`. |

Riesgos aceptados que quedan anotados: el precio atrasado fuera de horario (y cómo da ventaja en los retos), que el repositorio es público (`series.json` se puede leer), repetir un nivel ya revelado y una ventana residual de milisegundos entre una orden y un avance de campaña.

## Archivos
- `api/_campaign/timeMachine.ts`: reserva atómica del mes en `campaign_advance`, cierre condicional `active → finished`, relectura antes de escribir órdenes y `Object.hasOwn` sustituido.
- `api/_campaign/liveChallenges.ts`: cierre y abandono condicionales; un reto vencido no se puede abandonar.
- `api/_campaign/levels.ts` y `src/types/sandbox.ts`: ids de nivel opacos `nivel_1`…`nivel_5`.
- `api/_sandbox/service.ts`: `portfolioId` explícito validado (dueño y `mode = 'sandbox'`), archivado condicional, nuevos códigos `409` y los `500` ya no devuelven el mensaje interno.
- `api/_sandbox/store.ts`: `updatePortfolio` con `expectedStatus` y `expectedSimulatedMonth`; un UUID mal formado responde `404` en lugar de `500`.
- `api/sandbox.ts`: límite de 64 KB también para cuerpos ya parseados y cabecera `X-Content-Type-Options: nosniff`.
- `src/engine/sandbox/{ledger,orders,scoring}.ts`: techos `MAX_LEDGER_*` y búsquedas en diccionarios sin heredar del prototipo.
- `supabase/schema.sql`: migración de `level` a los ids nuevos, saneamiento de duplicados, índices únicos parciales de cartera activa y validación del nivel en `sandbox_create_portfolio`.
- `scripts/sandbox/sandbox.test.ts`: bloque `SBX-28` con 20 tests y tests anteriores adaptados a los ids nuevos.
- `docs/epicas/simulador-sandbox.md`: contrato SBX-28, contrato SBX-20 con los ids nuevos y entrada en el Registro de traspasos.

## Tareas del propietario
Ejecutar `supabase/schema.sql` en el SQL Editor. **El saneamiento archiva (no borra)** las carteras activas duplicadas y conserva la más reciente de cada usuario y modo (y de cada reto en vivo). Así se pueden crear los índices únicos. Para ver antes qué se archivaría:

```sql
select user_id, mode, level, count(*)
  from sandbox_portfolios
 where status = 'active'
 group by 1, 2, 3
having count(*) > 1;
```

El script también renombra `level` en las partidas de campaña existentes; las estrellas y el progreso se conservan.

## Cómo revisarlo
- `npm run test:sandbox`: 213/213 (bloque "SBX-28 · Revisión de trampas y seguridad").
- `npx tsc -b`, `npm run lint`, `npm run build` y la comprobación de tipos de `api/` de AGENTS.md: sin errores.
- En la web, en la pestaña Campaña, el mapa de niveles funciona igual y en la pestaña Red solo aparecen ids `nivel_N`.
