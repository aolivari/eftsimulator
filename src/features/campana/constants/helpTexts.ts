import type { GlossaryItem } from '../../../shared/ui';

/**
 * Ayudas educativas conceptuales para la campaña (SBX-27).
 *
 * IMPORTANTE: Ningún texto aquí debe mencionar fechas reales, episodios históricos concretos
 * ni nombres o tickers reales de ETFs (como VWCE o ACWI), para preservar el anonimato
 * mientras el nivel está disponible o en curso.
 */
export const CAMPANA_HELP = {
  orderFee: {
    title: 'Comisión de compra y venta',
    description:
      'Coste cobrado por el bróker elegido en cada orden manual según su tarifa. Se aplica igual en tu cartera y en el plan automático.',
  },
  custody: {
    title: 'Comisión de custodia',
    description:
      'Cargo trimestral por mantener valores depositados en cartera. En algunos brókers depende de realizar al menos una operación en el trimestre.',
  },
  feesAndCustody: {
    title: 'Comisiones y custodia',
    description:
      'Suma de las comisiones de compra y venta por cada orden manual y los cargos trimestrales de custodia según las reglas del bróker elegido.',
  },
  dividendWithholding: {
    title: 'Dividendo y retención',
    description:
      'Reparto periódico en efectivo de los ETFs de distribución, con retención del 19 % en origen. En la máquina del tiempo las series base 100 ya reflejan la rentabilidad total.',
  },
  fifoAndTaxes: {
    title: 'Regla FIFO e impuestos estimados',
    description:
      'Al vender se consideran salidas primero las participaciones más antiguas (primera entrada, primera salida) para estimar la plusvalía o pérdida del ahorro sobre el valor neto.',
  },
  maxDrawdown: {
    title: 'Caída máxima',
    description:
      'Mayor retroceso porcentual desde un máximo previo hasta el mínimo siguiente antes de recuperarse, medido sobre la rentabilidad ponderada por tiempo (TWR).',
  },
  benchmarkPlan: {
    title: 'Plan automático de referencia',
    description:
      'Cartera pasiva que invierte exactamente los mismos ingresos en las mismas fechas en un ETF de bolsa mundial con el mismo bróker.',
  },
  base100: {
    title: 'Precios normalizados (base 100)',
    description:
      'Todas las clases comienzan en 100,00 € en el Mes 1 para ocultar precios reales y mostrar directamente la variación porcentual acumulada.',
  },
} as const;

export const CAMPANA_GLOSSARY_ITEMS: readonly GlossaryItem[] = [
  {
    id: 'order-fee',
    term: CAMPANA_HELP.orderFee.title,
    summary:
      'Coste cobrado por el bróker en cada orden manual de compra o venta según su tarifa.',
    detail:
      'Operar más veces genera más comisiones y no suma estrellas en la puntuación del nivel.',
  },
  {
    id: 'custody',
    term: CAMPANA_HELP.custody.title,
    summary:
      'Cargo por trimestre natural por mantener posiciones abiertas en cartera.',
    detail:
      'En algunos brókers queda exento si se registra una operación en el trimestre; si falta efectivo, se aplaza al siguiente ingreso o venta.',
  },
  {
    id: 'dividend-withholding',
    term: CAMPANA_HELP.dividendWithholding.title,
    summary:
      'Reparto periódico en efectivo de los ETFs de distribución, con retención fiscal del 19 % en origen.',
    detail:
      'En la máquina del tiempo las series históricas normalizadas (base 100) ya incorporan dividendos reinvertidos en su evolución.',
  },
  {
    id: 'fifo-taxes',
    term: CAMPANA_HELP.fifoAndTaxes.title,
    summary:
      'Al vender salen primero las participaciones más antiguas (primera entrada, primera salida) para estimar el impuesto del ahorro.',
    detail:
      'La provisión estimada se muestra en el valor neto final sin restar efectivo durante la partida.',
  },
  {
    id: 'max-drawdown',
    term: CAMPANA_HELP.maxDrawdown.title,
    summary:
      'Mayor retroceso porcentual desde un máximo previo hasta el mínimo siguiente antes de recuperarse, medido sobre TWR.',
    detail:
      'Mantener la caída máxima dentro del límite del nivel otorga la 2.ª estrella.',
  },
  {
    id: 'benchmark-plan',
    term: CAMPANA_HELP.benchmarkPlan.title,
    summary:
      'Cartera pasiva que invierte exactamente los mismos ingresos en las mismas fechas en un ETF de bolsa mundial con el mismo bróker.',
    detail:
      'Igualar o superar su valor final cumpliendo el límite de caída máxima otorga la 3.ª estrella.',
  },
  {
    id: 'base-100',
    term: CAMPANA_HELP.base100.title,
    summary:
      'Todas las clases disponibles arrancan en 100,00 € en el Mes 1 para no revelar fechas ni instrumentos reales.',
    detail:
      'Una cotización de 115,00 € en un mes posterior equivale a una subida acumulada de +15,00 % desde el inicio.',
  },
];
