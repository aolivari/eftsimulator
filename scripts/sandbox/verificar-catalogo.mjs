// Verifica la integridad del catálogo cerrado (src/data/sandboxCatalog.ts) y
// comprueba en vivo contra Yahoo Finance que cada símbolo devuelva precio en EUR.
// Uso: node scripts/sandbox/verificar-catalogo.mjs
import YahooFinance from 'yahoo-finance2';
import { SANDBOX_CATALOG } from '../../src/data/sandboxCatalog.ts';

const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

const CLASES_REQUERIDAS = [
  'global_equity',
  'sp500',
  'tech',
  'defensive_equity',
  'bonds',
  'gold',
  'cash',
];

const SUFIJOS_EUROPEOS = /\.(DE|MI|AS|PA|MC)$/i;
const PALABRAS_APALANCADO_O_INVERSO = /\b(2x|3x|leveraged|apalancado|inverse|inverso|short|ultra)\b/i;

/** Valida formato y dígito de control Luhn estándar de un ISIN de 12 caracteres. */
function esIsinValido(isin) {
  if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return false;
  const digitos = isin
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 65 && code <= 90 ? String(code - 55) : ch;
    })
    .join('');

  let suma = 0;
  let doblar = false;
  for (let i = digitos.length - 1; i >= 0; i--) {
    let n = Number(digitos[i]);
    if (doblar) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    suma += n;
    doblar = !doblar;
  }
  return suma % 10 === 0;
}

function validarEstructura() {
  const errores = [];

  if (SANDBOX_CATALOG.length < 20 || SANDBOX_CATALOG.length > 30) {
    errores.push(`El catálogo debe tener entre 20 y 30 instrumentos (actual: ${SANDBOX_CATALOG.length}).`);
  }

  const tickers = new Set();
  const simbolos = new Set();
  const isins = new Set();
  const clases = new Set();
  let distribucion = 0;

  for (const etf of SANDBOX_CATALOG) {
    if (!etf.ticker || tickers.has(etf.ticker)) {
      errores.push(`Ticker inválido o duplicado: ${etf.ticker}`);
    }
    tickers.add(etf.ticker);

    if (!etf.yahooSymbol || !SUFIJOS_EUROPEOS.test(etf.yahooSymbol) || simbolos.has(etf.yahooSymbol)) {
      errores.push(`Símbolo Yahoo inválido, no europeo o duplicado: ${etf.yahooSymbol}`);
    }
    simbolos.add(etf.yahooSymbol);

    if (!esIsinValido(etf.isin) || isins.has(etf.isin)) {
      errores.push(`ISIN inválido o duplicado (${etf.ticker}): ${etf.isin}`);
    }
    isins.add(etf.isin);

    if (!etf.name || etf.name.trim().length < 5) {
      errores.push(`Nombre vacío o demasiado corto en ${etf.ticker}`);
    }

    if (PALABRAS_APALANCADO_O_INVERSO.test(etf.name)) {
      errores.push(`Posible producto apalancado o inverso detectado en ${etf.ticker}: ${etf.name}`);
    }

    if (!CLASES_REQUERIDAS.includes(etf.assetClass)) {
      errores.push(`AssetClass desconocida en ${etf.ticker}: ${etf.assetClass}`);
    }
    clases.add(etf.assetClass);

    if (typeof etf.ter !== 'number' || !Number.isFinite(etf.ter) || etf.ter < 0 || etf.ter >= 2) {
      errores.push(`TER fuera de rango en ${etf.ticker}: ${etf.ter}`);
    }

    if (etf.dividendPolicy !== 'acc' && etf.dividendPolicy !== 'dist') {
      errores.push(`Política de dividendo inválida en ${etf.ticker}: ${etf.dividendPolicy}`);
    }
    if (etf.dividendPolicy === 'dist') distribucion++;
  }

  for (const clase of CLASES_REQUERIDAS) {
    if (!clases.has(clase)) {
      errores.push(`Falta cobertura para la clase de activo requerida: ${clase}`);
    }
  }

  if (distribucion < 3) {
    errores.push(`Se requieren al menos 3 ETF de distribución (actual: ${distribucion}).`);
  }

  return { errores, distribucion };
}

async function verificarCotizaciones() {
  const fallos = [];

  for (const etf of SANDBOX_CATALOG) {
    try {
      const q = await yf.quote(etf.yahooSymbol, {}, { validateResult: false });
      const precio = q?.regularMarketPrice;
      const divisa = q?.currency;

      if (typeof precio !== 'number' || !Number.isFinite(precio) || precio <= 0) {
        const msg = `${etf.ticker} (${etf.yahooSymbol}): sin precio válido en Yahoo`;
        fallos.push(msg);
        console.error(`✗ ${msg}`);
        continue;
      }

      if (divisa !== 'EUR') {
        const msg = `${etf.ticker} (${etf.yahooSymbol}): divisa ${divisa ?? 'desconocida'} != EUR`;
        fallos.push(msg);
        console.error(`✗ ${msg}`);
        continue;
      }

      console.log(
        `✓ ${etf.ticker.padEnd(5)} ${etf.yahooSymbol.padEnd(8)} · ${precio.toFixed(2).padStart(8)} EUR · ${etf.isin} · ${etf.assetClass} · TER ${etf.ter.toFixed(2)}% · ${etf.dividendPolicy}`,
      );
    } catch (err) {
      const detalle = err instanceof Error ? err.message : String(err);
      const msg = `${etf.ticker} (${etf.yahooSymbol}): error consultando Yahoo (${detalle})`;
      fallos.push(msg);
      console.error(`✗ ${msg}`);
    }
  }

  return fallos;
}

async function main() {
  console.log(`Validando catálogo sandbox (${SANDBOX_CATALOG.length} instrumentos)...`);
  const { errores, distribucion } = validarEstructura();

  if (errores.length > 0) {
    console.error('\nErrores de estructura del catálogo:');
    for (const err of errores) console.error(`  - ${err}`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `Estructura correcta: ${SANDBOX_CATALOG.length} ETF/ETC, ${CLASES_REQUERIDAS.length} clases cubiertas, ${distribucion} de distribución.\n`,
  );

  const fallosYahoo = await verificarCotizaciones();
  if (fallosYahoo.length > 0) {
    console.error(`\nFallo en ${fallosYahoo.length} símbolo(s) al consultar Yahoo Finance.`);
    process.exitCode = 1;
    return;
  }

  console.log(`\nOK: todos los símbolos (${SANDBOX_CATALOG.length}/${SANDBOX_CATALOG.length}) devuelven precio válido en EUR.`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
