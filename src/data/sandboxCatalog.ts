import type { AssetClass, DividendPolicy } from '../types';

/**
 * Instrumento del catálogo cerrado del simulador con dinero ficticio (sandbox y campaña).
 * Todos cotizan en EUR en bolsas europeas, son UCITS (o ETC físicos respaldados por oro
 * elegibles en Europa) y excluyen productos apalancados o inversos.
 *
 * Unidades:
 * - `ter`: porcentaje anual como número (`0.14` = 0,14 %).
 */
export interface SandboxCatalogEtf {
  ticker: string;
  yahooSymbol: string;
  isin: string;
  name: string;
  issuer: string;
  assetClass: AssetClass;
  ter: number;
  dividendPolicy: DividendPolicy;
  description: string;
}

/**
 * Catálogo cerrado de ETFs en EUR contrastado con la ficha oficial de cada emisor
 * y verificado contra Yahoo Finance (`scripts/sandbox/verificar-catalogo.mjs`).
 */
export const SANDBOX_CATALOG: readonly SandboxCatalogEtf[] = [
  // ─── Bolsa mundial (global_equity) ────────────────────────────────────────
  {
    ticker: 'VWCE',
    yahooSymbol: 'VWCE.DE',
    isin: 'IE00BK5BQT80',
    name: 'Vanguard FTSE All-World UCITS ETF (USD) Accumulating',
    issuer: 'Vanguard',
    assetClass: 'global_equity',
    ter: 0.14,
    dividendPolicy: 'acc',
    description: 'Índice global con más de 3.600 empresas de países desarrollados y emergentes, con reinversión automática de dividendos.',
  },
  {
    ticker: 'VWRL',
    yahooSymbol: 'VWRL.AS',
    isin: 'IE00B3RBWM25',
    name: 'Vanguard FTSE All-World UCITS ETF (USD) Distributing',
    issuer: 'Vanguard',
    assetClass: 'global_equity',
    ter: 0.14,
    dividendPolicy: 'dist',
    description: 'Replica el índice FTSE All-World en mercados desarrollados y emergentes con reparto trimestral de dividendos.',
  },
  {
    ticker: 'IWDA',
    yahooSymbol: 'IWDA.AS',
    isin: 'IE00B4L5Y983',
    name: 'iShares Core MSCI World UCITS ETF USD (Acc)',
    issuer: 'iShares',
    assetClass: 'global_equity',
    ter: 0.20,
    dividendPolicy: 'acc',
    description: 'Renta variable de gran y mediana capitalización en 23 países desarrollados.',
  },
  {
    ticker: 'SPYI',
    yahooSymbol: 'SPYI.DE',
    isin: 'IE00B3YLTY66',
    name: 'SPDR MSCI All Country World Investable Market UCITS ETF (Acc)',
    issuer: 'SPDR',
    assetClass: 'global_equity',
    ter: 0.17,
    dividendPolicy: 'acc',
    description: 'Cobertura mundial completa incluyendo gran, mediana y pequeña capitalización de desarrollados y emergentes.',
  },
  {
    ticker: 'WEBN',
    yahooSymbol: 'WEBN.DE',
    isin: 'IE0003XJA0J9',
    name: 'Amundi Prime All Country World UCITS ETF Acc',
    issuer: 'Amundi',
    assetClass: 'global_equity',
    ter: 0.07,
    dividendPolicy: 'acc',
    description: 'Renta variable global de gran y mediana capitalización en países desarrollados y emergentes con coste reducido.',
  },

  // ─── S&P 500 (sp500) ──────────────────────────────────────────────────────
  {
    ticker: 'SXR8',
    yahooSymbol: 'SXR8.DE',
    isin: 'IE00B5BMR087',
    name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
    issuer: 'iShares',
    assetClass: 'sp500',
    ter: 0.07,
    dividendPolicy: 'acc',
    description: 'Las 500 mayores empresas cotizadas de Estados Unidos en versión de acumulación.',
  },
  {
    ticker: 'VUAA',
    yahooSymbol: 'VUAA.DE',
    isin: 'IE00BFMXXD54',
    name: 'Vanguard S&P 500 UCITS ETF (USD) Accumulating',
    issuer: 'Vanguard',
    assetClass: 'sp500',
    ter: 0.07,
    dividendPolicy: 'acc',
    description: 'Réplica física del índice S&P 500 con reinversión de dividendos y precio unitario accesible.',
  },
  {
    ticker: 'VUSA',
    yahooSymbol: 'VUSA.DE',
    isin: 'IE00B3XXRP09',
    name: 'Vanguard S&P 500 UCITS ETF (USD) Distributing',
    issuer: 'Vanguard',
    assetClass: 'sp500',
    ter: 0.07,
    dividendPolicy: 'dist',
    description: 'Exposición a las 500 mayores cotizadas estadounidenses con reparto trimestral de dividendos.',
  },
  {
    ticker: 'IUSA',
    yahooSymbol: 'IUSA.DE',
    isin: 'IE0031442068',
    name: 'iShares Core S&P 500 UCITS ETF USD (Dist)',
    issuer: 'iShares',
    assetClass: 'sp500',
    ter: 0.07,
    dividendPolicy: 'dist',
    description: 'Versión de distribución trimestral del fondo índice S&P 500 de BlackRock.',
  },
  {
    ticker: 'SPYL',
    yahooSymbol: 'SPYL.DE',
    isin: 'IE000XZSV718',
    name: 'SPDR S&P 500 UCITS ETF (Acc)',
    issuer: 'SPDR',
    assetClass: 'sp500',
    ter: 0.03,
    dividendPolicy: 'acc',
    description: 'Replica el S&P 500 estadounidense en acumulación con réplica física completa.',
  },

  // ─── Tecnología (tech) ────────────────────────────────────────────────────
  {
    ticker: 'SXRV',
    yahooSymbol: 'SXRV.DE',
    isin: 'IE00B53SZB19',
    name: 'iShares Nasdaq 100 UCITS ETF USD (Acc)',
    issuer: 'iShares',
    assetClass: 'tech',
    ter: 0.30,
    dividendPolicy: 'acc',
    description: 'Las 100 mayores compañías no financieras del Nasdaq, con fuerte peso tecnológico y de consumo digital.',
  },
  {
    ticker: 'EQQQ',
    yahooSymbol: 'EQQQ.DE',
    isin: 'IE0032077012',
    name: 'Invesco EQQQ Nasdaq-100 UCITS ETF Dist',
    issuer: 'Invesco',
    assetClass: 'tech',
    ter: 0.30,
    dividendPolicy: 'dist',
    description: 'Réplica del índice Nasdaq-100 con reparto trimestral de dividendos.',
  },
  {
    ticker: 'QDVE',
    yahooSymbol: 'QDVE.DE',
    isin: 'IE00B3WJKG14',
    name: 'iShares S&P 500 Information Technology Sector UCITS ETF USD (Acc)',
    issuer: 'iShares',
    assetClass: 'tech',
    ter: 0.15,
    dividendPolicy: 'acc',
    description: 'Empresas del sector de tecnologías de la información incluidas en el S&P 500.',
  },
  {
    ticker: 'XDWT',
    yahooSymbol: 'XDWT.DE',
    isin: 'IE00BM67HT60',
    name: 'Xtrackers MSCI World Information Technology UCITS ETF 1C',
    issuer: 'Xtrackers',
    assetClass: 'tech',
    ter: 0.25,
    dividendPolicy: 'acc',
    description: 'Compañías de software, semiconductores y hardware de mercados desarrollados globales.',
  },
  {
    ticker: 'WCBR',
    yahooSymbol: 'WCBR.MI',
    isin: 'IE00BLPK3577',
    name: 'WisdomTree Cybersecurity UCITS ETF USD Acc',
    issuer: 'WisdomTree',
    assetClass: 'tech',
    ter: 0.45,
    dividendPolicy: 'acc',
    description: 'Fondo temático centrado en empresas especializadas en ciberseguridad y protección en la nube.',
  },

  // ─── Renta variable defensiva (defensive_equity) ──────────────────────────
  {
    ticker: 'XDWH',
    yahooSymbol: 'XDWH.DE',
    isin: 'IE00BM67HK77',
    name: 'Xtrackers MSCI World Health Care UCITS ETF 1C',
    issuer: 'Xtrackers',
    assetClass: 'defensive_equity',
    ter: 0.25,
    dividendPolicy: 'acc',
    description: 'Sector global de salud, farmacéutica, biotecnología y equipamiento médico.',
  },
  {
    ticker: 'XDWS',
    yahooSymbol: 'XDWS.DE',
    isin: 'IE00BM67HN09',
    name: 'Xtrackers MSCI World Consumer Staples UCITS ETF 1C',
    issuer: 'Xtrackers',
    assetClass: 'defensive_equity',
    ter: 0.25,
    dividendPolicy: 'acc',
    description: 'Compañías globales de consumo básico: alimentación, bebidas y productos del hogar.',
  },
  {
    ticker: 'XDWU',
    yahooSymbol: 'XDWU.DE',
    isin: 'IE00BM67HQ30',
    name: 'Xtrackers MSCI World Utilities UCITS ETF 1C',
    issuer: 'Xtrackers',
    assetClass: 'defensive_equity',
    ter: 0.25,
    dividendPolicy: 'acc',
    description: 'Empresas de servicios públicos esenciales (electricidad, agua y gas) en países desarrollados.',
  },
  {
    ticker: 'VHYL',
    yahooSymbol: 'VHYL.AS',
    isin: 'IE00B8GKDB10',
    name: 'Vanguard FTSE All-World High Dividend Yield UCITS ETF (USD) Distributing',
    issuer: 'Vanguard',
    assetClass: 'defensive_equity',
    ter: 0.29,
    dividendPolicy: 'dist',
    description: 'Compañías globales consolidadas con elevada rentabilidad por dividendo y reparto trimestral.',
  },

  // ─── Bonos (bonds) ────────────────────────────────────────────────────────
  {
    ticker: 'AGGH',
    yahooSymbol: 'AGGH.MI',
    isin: 'IE00BDBRDM35',
    name: 'iShares Core Global Aggregate Bond UCITS ETF EUR Hedged (Acc)',
    issuer: 'iShares',
    assetClass: 'bonds',
    ter: 0.10,
    dividendPolicy: 'acc',
    description: 'Renta fija global de grado de inversión (pública y corporativa) con divisa cubierta a euros.',
  },
  {
    ticker: 'VAGF',
    yahooSymbol: 'VAGF.DE',
    isin: 'IE00BG47KH54',
    name: 'Vanguard Global Aggregate Bond UCITS ETF EUR Hedged Accumulating',
    issuer: 'Vanguard',
    assetClass: 'bonds',
    ter: 0.08,
    dividendPolicy: 'acc',
    description: 'Cesta global diversificada de bonos gubernamentales y corporativos con cobertura a EUR.',
  },
  {
    ticker: 'XGLE',
    yahooSymbol: 'XGLE.DE',
    isin: 'LU0290355717',
    name: 'Xtrackers II Eurozone Government Bond UCITS ETF 1C',
    issuer: 'Xtrackers',
    assetClass: 'bonds',
    ter: 0.07,
    dividendPolicy: 'acc',
    description: 'Deuda pública de países de la eurozona con grado de inversión en versión de acumulación.',
  },
  {
    ticker: 'IEAC',
    yahooSymbol: 'IEAC.AS',
    isin: 'IE00B3F81R35',
    name: 'iShares Core € Corp Bond UCITS ETF EUR (Dist)',
    issuer: 'iShares',
    assetClass: 'bonds',
    ter: 0.09,
    dividendPolicy: 'dist',
    description: 'Bonos corporativos denominados en euros de grado de inversión con reparto semestral.',
  },
  {
    ticker: 'EUNH',
    yahooSymbol: 'EUNH.DE',
    isin: 'IE00B4WXJJ64',
    name: 'iShares Core € Govt Bond UCITS ETF EUR (Dist)',
    issuer: 'iShares',
    assetClass: 'bonds',
    ter: 0.07,
    dividendPolicy: 'dist',
    description: 'Bonos soberanos de la eurozona con grado de inversión y distribución semestral de cupones.',
  },

  // ─── Oro físico (gold) ────────────────────────────────────────────────────
  {
    ticker: 'SGLD',
    yahooSymbol: 'SGLD.MI',
    isin: 'IE00B579F325',
    name: 'Invesco Physical Gold ETC',
    issuer: 'Invesco',
    assetClass: 'gold',
    ter: 0.12,
    dividendPolicy: 'acc',
    description: 'ETC respaldado por lingotes de oro físico depositados en cámaras acorazadas en Londres.',
  },
  {
    ticker: 'PPFB',
    yahooSymbol: 'PPFB.DE',
    isin: 'IE00B4ND3602',
    name: 'iShares Physical Gold ETC',
    issuer: 'iShares',
    assetClass: 'gold',
    ter: 0.12,
    dividendPolicy: 'acc',
    description: 'Certificado respaldado al 100 % por oro físico que replica el precio al contado del oro.',
  },

  // ─── Monetario (cash) ─────────────────────────────────────────────────────
  {
    ticker: 'XEON',
    yahooSymbol: 'XEON.DE',
    isin: 'LU0290358497',
    name: 'Xtrackers II EUR Overnight Rate Swap UCITS ETF 1C',
    issuer: 'Xtrackers',
    assetClass: 'cash',
    ter: 0.10,
    dividendPolicy: 'acc',
    description: 'Fondo monetario que replica el tipo interbancario a un día de la eurozona (€STR).',
  },
  {
    ticker: 'CSH2',
    yahooSymbol: 'CSH2.PA',
    isin: 'LU1190417599',
    name: 'Amundi Smart Overnight Return UCITS ETF Acc',
    issuer: 'Amundi',
    assetClass: 'cash',
    ter: 0.10,
    dividendPolicy: 'acc',
    description: 'Exposición al tipo monetario a un día compuesto de la eurozona (€STR) en acumulación.',
  },
  {
    ticker: 'ERNX',
    yahooSymbol: 'ERNX.DE',
    isin: 'IE000RHYOR04',
    name: 'iShares € Ultrashort Bond UCITS ETF EUR (Acc)',
    issuer: 'iShares',
    assetClass: 'cash',
    ter: 0.09,
    dividendPolicy: 'acc',
    description: 'Renta fija corporativa en euros de duración ultracorta y grado de inversión.',
  },
];

export const SANDBOX_CATALOG_BY_TICKER: ReadonlyMap<string, SandboxCatalogEtf> = new Map(
  SANDBOX_CATALOG.map((etf) => [etf.ticker.toUpperCase(), etf]),
);

/** Busca un ETF del catálogo cerrado por ticker (insensible a mayúsculas). */
export function getSandboxEtf(ticker: string): SandboxCatalogEtf | undefined {
  return SANDBOX_CATALOG_BY_TICKER.get(ticker.trim().toUpperCase());
}

/** Indica si un ticker pertenece al catálogo cerrado del sandbox. */
export function isSandboxTicker(ticker: string): boolean {
  return SANDBOX_CATALOG_BY_TICKER.has(ticker.trim().toUpperCase());
}
