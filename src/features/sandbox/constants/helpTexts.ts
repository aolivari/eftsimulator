import type { GlossaryItem } from '../../../shared/ui';

/**
 * Ayudas educativas del simulador con dinero ficticio (SBX-27).
 * Redacción exclusivamente descriptiva en tipo frase, sin recomendaciones ni emojis.
 */
export const SANDBOX_HELP = {
  orderFee: {
    title: 'Comisión de compra y venta',
    description:
      'Coste que cobra el bróker en cada orden manual según su tarifa. Se descuenta del efectivo disponible al comprar y del importe obtenido al vender.',
  },
  custody: {
    title: 'Comisión de custodia',
    description:
      'Cargo trimestral por mantener ETFs depositados en cuenta. En algunos brókers depende de realizar al menos una operación durante el trimestre.',
  },
  dividendWithholding: {
    title: 'Dividendo y retención',
    description:
      'Reparto periódico en efectivo de los ETFs de distribución, con una retención fiscal del 19 % en origen. Solo cobran las participaciones mantenidas antes de la fecha ex-dividendo.',
  },
  fifoAndTaxes: {
    title: 'Regla FIFO e impuestos estimados',
    description:
      'Al vender se consideran salidas primero las participaciones más antiguas (primera entrada, primera salida) para estimar la plusvalía o pérdida del ahorro. Es una provisión que resta del valor neto, no del efectivo.',
  },
  maxDrawdown: {
    title: 'Caída máxima',
    description:
      'Mayor retroceso porcentual desde un máximo previo hasta el mínimo siguiente antes de recuperarse, medido sobre la rentabilidad ponderada por tiempo (TWR).',
  },
  benchmarkPlan: {
    title: 'Plan automático de referencia',
    description:
      'Cartera pasiva que invierte exactamente los mismos ingresos en las mismas fechas en un ETF de bolsa mundial (VWCE) aplicando las tarifas del mismo bróker.',
  },
  twr: {
    title: 'Rentabilidad ponderada por tiempo (TWR)',
    description:
      'Mide el rendimiento de la cartera aislando el efecto de las aportaciones para evitar que un nuevo ingreso figure como ganancia.',
  },
} as const;

export const SANDBOX_GLOSSARY_ITEMS: readonly GlossaryItem[] = [
  {
    id: 'order-fee',
    term: SANDBOX_HELP.orderFee.title,
    summary:
      'Coste cobrado por el bróker en cada orden manual de compra o venta según su tarifa (porcentaje, fijo o mínimo).',
    detail:
      'Al comprar se suma al importe de la orden y al vender se descuenta del efectivo recibido.',
  },
  {
    id: 'custody',
    term: SANDBOX_HELP.custody.title,
    summary:
      'Cargo por trimestre natural por mantener posiciones abiertas en cartera.',
    detail:
      'En algunos brókers depende de operar en el trimestre; si no hay efectivo suficiente, la parte pendiente se aplaza al siguiente ingreso o venta.',
  },
  {
    id: 'dividend-withholding',
    term: SANDBOX_HELP.dividendWithholding.title,
    summary:
      'Reparto periódico en efectivo de los ETFs de distribución, con retención fiscal del 19 % en origen.',
    detail:
      'Los ETFs de acumulación reinvierten los dividendos dentro del propio fondo sin reparto en efectivo.',
  },
  {
    id: 'fifo-taxes',
    term: SANDBOX_HELP.fifoAndTaxes.title,
    summary:
      'Al vender salen primero las participaciones más antiguas (primera entrada, primera salida) para estimar el impuesto del ahorro.',
    detail:
      'La provisión fiscal estimada descuenta únicamente del valor neto y no sustituye a una liquidación oficial.',
  },
  {
    id: 'max-drawdown',
    term: SANDBOX_HELP.maxDrawdown.title,
    summary:
      'Mayor retroceso porcentual desde un máximo previo hasta el mínimo siguiente antes de recuperarse.',
    detail:
      'Se calcula sobre la rentabilidad ponderada por tiempo (TWR) para reflejar solo la oscilación de la cartera.',
  },
  {
    id: 'benchmark-plan',
    term: SANDBOX_HELP.benchmarkPlan.title,
    summary:
      'Cartera pasiva que invierte los mismos ingresos en las mismas fechas en un ETF de bolsa mundial (VWCE) con el mismo bróker.',
    detail:
      'Sirve como referencia objetiva para comparar evolución, rentabilidad y caída frente a una gestión periódica automática.',
  },
];
