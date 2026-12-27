// Tests del motor del simulador con dinero ficticio (épica simulador-sandbox).
// Ejecutar con: npm run test:sandbox
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type {
  BuyOperation,
  DepositOperation,
  DividendOperation,
  LedgerOperation,
  LedgerState,
  SellOperation,
} from '../../src/types/sandbox.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.endsWith('.js')) {
        return nextResolve(specifier.slice(0, -3) + '.ts', context);
      }
      throw err;
    }
  },
});

const ledger = await import('../../src/engine/sandbox/ledger.ts');
const {
  applyOperation,
  appendOperation,
  consumeFifo,
  createEmptyState,
  deriveLedgerState,
  orderAmount,
  quoteBuy,
  quoteSell,
  roundEur,
  roundShares,
  valuePositions,
} = ledger;

const fees = await import('../../src/engine/sandbox/fees.ts');
const {
  calculateCustodyForQuarter,
  calculateOrderFee,
  calendarQuarter,
  calendarQuarterOf,
  limitCustodyToCash,
  operatedInQuarter,
  previousQuarter,
} = fees;

// ─── Utilidades de los tests ─────────────────────────────────────────────────

let seq = 0;
const nextId = (): string => `op-${++seq}`;
const AT = '2026-03-12T10:15:00.000Z';

function deposit(amount: number): DepositOperation {
  const id = nextId();
  return { id, portfolioId: 'p1', executedAt: AT, idempotencyKey: id, type: 'deposit', amount };
}

function buy(ticker: string, shares: number, price: number, fee = 0, amount = orderAmount(shares, price)): BuyOperation {
  const id = nextId();
  return { id, portfolioId: 'p1', executedAt: AT, idempotencyKey: id, type: 'buy', ticker, shares, price, amount, fee };
}

function sell(ticker: string, shares: number, price: number, fee = 0, amount = orderAmount(shares, price)): SellOperation {
  const id = nextId();
  return { id, portfolioId: 'p1', executedAt: AT, idempotencyKey: id, type: 'sell', ticker, shares, price, amount, fee };
}

function dividend(ticker: string, amount: number, withholding = 0.19): DividendOperation {
  const id = nextId();
  return {
    id,
    portfolioId: 'p1',
    executedAt: AT,
    idempotencyKey: id,
    type: 'dividend',
    ticker,
    amount,
    withholding,
    netAmount: roundEur(amount * (1 - withholding)),
    exDate: '2026-03-01T00:00:00.000Z',
  };
}

function derive(ops: LedgerOperation[]): LedgerState {
  const result = deriveLedgerState(ops);
  if (!result.ok) assert.fail(`No debería rechazarse: ${result.reason}`);
  return result.state;
}

function expectReject(result: { ok: boolean; code?: string; reason?: string }, code: string): void {
  assert.equal(result.ok, false, 'Debería rechazarse');
  assert.equal(result.code, code);
  assert.ok(typeof result.reason === 'string' && result.reason.length > 0, 'El rechazo debe incluir motivo');
}

/** Generador pseudoaleatorio determinista (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── SBX-03 · Motor del libro ────────────────────────────────────────────────

describe('SBX-03 · Motor del libro: comprar, vender y saldo', () => {
  describe('Redondeo', () => {
    it('roundEur y roundShares redondean al céntimo y a 4 decimales, alejándose del cero', () => {
      assert.equal(roundEur(1.005), 1.01);
      assert.equal(roundEur(0.1 + 0.2), 0.3);
      assert.equal(roundEur(-1.005), -1.01);
      assert.equal(roundShares(1.23456), 1.2346);
      assert.equal(orderAmount(3.3333, 30.03), 100.1);
    });
  });

  describe('Ingresos y estado derivado', () => {
    it('un libro vacío tiene efectivo 0 y ninguna posición', () => {
      const state = derive([]);
      assert.deepEqual(state, createEmptyState());
    });

    it('el estado se deriva solo de las operaciones y no muta el estado de entrada', () => {
      const s0 = createEmptyState();
      const r = applyOperation(s0, deposit(10000));
      assert.ok(r.ok);
      assert.equal(s0.cash, 0, 'El estado original no cambia');
      assert.equal(r.state.cash, 10000);
      assert.equal(r.state.totalDeposited, 10000);
    });

    it('compra: resta importe y comisión y crea un lote FIFO con su comisión', () => {
      const b = buy('VWCE', 10, 120.5, 1);
      const state = derive([deposit(2000), b]);
      assert.equal(state.cash, 2000 - 1205 - 1);
      assert.equal(state.totalFees, 1);
      assert.equal(state.positions.length, 1);
      const pos = state.positions[0];
      assert.equal(pos.ticker, 'VWCE');
      assert.equal(pos.shares, 10);
      assert.equal(pos.cost, 1206);
      assert.equal(pos.averagePrice, 120.6);
      assert.deepEqual(pos.lots, [
        { operationId: b.id, ticker: 'VWCE', acquiredAt: AT, shares: 10, price: 120.5, fee: 1 },
      ]);
    });

    it('venta parcial consume FIFO: primero el lote más antiguo y reparte su comisión', () => {
      const b1 = buy('VWCE', 4, 100, 1);
      const b2 = buy('VWCE', 6, 110, 1);
      const state = derive([deposit(2000), b1, b2, sell('VWCE', 5, 120, 1)]);
      const pos = state.positions[0];
      assert.equal(pos.shares, 5);
      assert.equal(pos.lots.length, 1, 'El primer lote se agota');
      assert.equal(pos.lots[0].operationId, b2.id);
      assert.equal(pos.lots[0].shares, 5);
      // Comisión de 1 € del lote de 6: quedan 5/6 → 0,83 €.
      assert.equal(pos.lots[0].fee, 0.83);
      assert.equal(pos.cost, 550.83);
      assert.equal(state.cash, 2000 - 401 - 661 + 600 - 1);
      assert.equal(state.totalFees, 3);
    });

    it('vender toda la posición la elimina', () => {
      const state = derive([deposit(1000), buy('IWDA', 2.5, 80), sell('IWDA', 2.5, 80)]);
      assert.equal(state.positions.length, 0);
      assert.equal(state.cash, 1000);
    });

    it('comisiones sueltas, custodia y dividendos actualizan efectivo y totales', () => {
      const state = derive([
        deposit(1000),
        buy('VWRL', 5, 100),
        { ...deposit(0), type: 'fee', amount: 1.5 } as LedgerOperation,
        { ...deposit(0), type: 'custody', amount: 2.42 } as LedgerOperation,
        dividend('VWRL', 10),
      ]);
      assert.equal(state.totalFees, 1.5);
      assert.equal(state.totalCustody, 2.42);
      assert.equal(state.totalDividendsNet, 8.1);
      assert.equal(state.cash, roundEur(1000 - 500 - 1.5 - 2.42 + 8.1));
    });

    it('los datos descriptivos añadidos a la posición se conservan al aplicar operaciones', () => {
      const s1 = derive([deposit(1000), buy('VWCE', 1, 100)]);
      s1.positions[0].assetClass = 'global_equity';
      const r = applyOperation(s1, buy('VWCE', 1, 100));
      assert.ok(r.ok);
      assert.equal(r.state.positions[0].assetClass, 'global_equity');
    });
  });

  describe('Criterio 1: no se gasta más efectivo del que hay ni se vende lo que no se tiene', () => {
    it('rechaza una compra cuyo importe más comisión supera el efectivo', () => {
      const s = derive([deposit(1000)]);
      expectReject(applyOperation(s, buy('VWCE', 10, 100, 0.01)), 'insufficient_cash');
      // Justo el efectivo disponible sí se acepta.
      assert.ok(applyOperation(s, buy('VWCE', 9.99, 100, 1)).ok);
    });

    it('rechaza vender más participaciones de las que se tienen o de un ETF que no se tiene', () => {
      const s = derive([deposit(1000), buy('VWCE', 1.5, 100)]);
      expectReject(applyOperation(s, sell('VWCE', 1.5001, 100)), 'insufficient_shares');
      expectReject(applyOperation(s, sell('SXR8', 1, 100)), 'insufficient_shares');
    });

    it('rechaza comisión suelta o custodia sin efectivo para pagarlas', () => {
      const s = derive([deposit(10)]);
      expectReject(applyOperation(s, { ...deposit(0), type: 'custody', amount: 10.01 } as LedgerOperation), 'insufficient_cash');
      expectReject(applyOperation(s, { ...deposit(0), type: 'fee', amount: 11 } as LedgerOperation), 'insufficient_cash');
    });

    it('rechaza una venta cuya comisión supera el importe y el efectivo', () => {
      const s = derive([deposit(1), buy('VWCE', 0.01, 100)]);
      assert.equal(s.cash, 0);
      expectReject(applyOperation(s, sell('VWCE', 0.01, 100, 1.01)), 'insufficient_cash');
    });

    it('rechaza dividendos de un ETF sin participaciones', () => {
      const s = derive([deposit(100)]);
      expectReject(applyOperation(s, dividend('VWRL', 5)), 'insufficient_shares');
    });

    it('deriveLedgerState indica qué operación del libro es inválida', () => {
      const bad = buy('VWCE', 20, 100);
      const r = deriveLedgerState([deposit(1000), bad]);
      assert.equal(r.ok, false);
      if (r.ok) return;
      assert.equal(r.code, 'insufficient_cash');
      assert.equal(r.index, 1);
      assert.equal(r.operationId, bad.id);
    });
  });

  describe('Criterio 2: importes negativos, cero o no finitos se rechazan con motivo', () => {
    const s = derive([deposit(1000), buy('VWCE', 1, 100)]);
    const bad = [0, -5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    for (const value of bad) {
      it(`ingreso de ${value}`, () => expectReject(applyOperation(s, deposit(value)), 'invalid_amount'));
      it(`comisión suelta de ${value}`, () =>
        expectReject(applyOperation(s, { ...deposit(0), type: 'fee', amount: value } as LedgerOperation), 'invalid_amount'));
      it(`custodia de ${value}`, () =>
        expectReject(applyOperation(s, { ...deposit(0), type: 'custody', amount: value } as LedgerOperation), 'invalid_amount'));
      it(`participaciones de ${value} en compra y venta`, () => {
        expectReject(applyOperation(s, buy('VWCE', value, 100, 0, 100)), 'invalid_shares');
        expectReject(applyOperation(s, sell('VWCE', value, 100, 0, 100)), 'invalid_shares');
      });
      it(`precio de ${value}`, () => expectReject(applyOperation(s, buy('VWCE', 1, value, 0, 100)), 'invalid_amount'));
      it(`importe de orden de ${value}`, () => expectReject(applyOperation(s, buy('VWCE', 1, 100, 0, value)), 'invalid_amount'));
      it(`dividendo bruto de ${value}`, () =>
        expectReject(applyOperation(s, { ...dividend('VWCE', 1), amount: value }), 'invalid_amount'));
    }

    it('la comisión de una orden puede ser 0 pero no negativa ni no finita', () => {
      assert.ok(applyOperation(s, buy('VWCE', 1, 100, 0)).ok);
      expectReject(applyOperation(s, buy('VWCE', 1, 100, -1)), 'invalid_amount');
      expectReject(applyOperation(s, buy('VWCE', 1, 100, Number.NaN)), 'invalid_amount');
      expectReject(applyOperation(s, sell('VWCE', 1, 100, Number.POSITIVE_INFINITY)), 'invalid_amount');
    });

    it('rechaza importes de más de 2 decimales y participaciones de más de 4', () => {
      expectReject(applyOperation(s, deposit(10.001)), 'invalid_amount');
      expectReject(applyOperation(s, buy('VWCE', 0.00001, 100, 0, 0.01)), 'invalid_shares');
      expectReject(applyOperation(s, buy('VWCE', 1.23456, 100, 0, 123.46)), 'invalid_shares');
      // El ruido de coma flotante (0.1 + 0.2) sí se acepta como 0,30 €.
      assert.ok(applyOperation(s, deposit(0.1 + 0.2)).ok);
    });

    it('rechaza una orden cuyo importe no coincide con participaciones × precio', () => {
      expectReject(applyOperation(s, buy('VWCE', 2, 100, 0, 199.99)), 'invalid_amount');
    });

    it('rechaza dividendos con retención fuera de rango o neto incoherente', () => {
      expectReject(applyOperation(s, { ...dividend('VWCE', 10), withholding: 1 }), 'invalid_amount');
      expectReject(applyOperation(s, { ...dividend('VWCE', 10), withholding: -0.1 }), 'invalid_amount');
      expectReject(applyOperation(s, { ...dividend('VWCE', 10), netAmount: 9 }), 'invalid_amount');
    });

    it('rechaza tickers vacíos y, si se indica, los que no están en el catálogo', () => {
      expectReject(applyOperation(s, buy('', 1, 100)), 'unknown_ticker');
      const isKnownTicker = (t: string) => t === 'VWCE';
      expectReject(applyOperation(s, buy('TQQQ', 1, 100), { isKnownTicker }), 'unknown_ticker');
      assert.ok(applyOperation(s, buy('VWCE', 1, 100), { isKnownTicker }).ok);
    });

    it('rechaza tipos de operación desconocidos', () => {
      const weird = { ...deposit(1), type: 'withdraw' } as unknown as LedgerOperation;
      assert.equal(applyOperation(s, weird).ok, false);
    });
  });

  describe('Criterio 3: el redondeo no crea ni destruye dinero', () => {
    it('comprar y vender lo mismo al mismo precio devuelve el efectivo exacto (sin comisiones)', () => {
      const s = derive([deposit(10000), buy('VWCE', 3.3333, 30.03), sell('VWCE', 3.3333, 30.03)]);
      assert.equal(s.cash, 10000);
      assert.equal(s.positions.length, 0);
    });

    it('con comisiones, el efectivo final es el inicial menos exactamente las comisiones', () => {
      const s = derive([deposit(1000), buy('VWCE', 7.1234, 123.4567, 1), sell('VWCE', 7.1234, 123.4567, 1)]);
      assert.equal(s.cash, 998);
      assert.equal(s.totalFees, 2);
    });

    it('secuencias aleatorias de compras y ventas parciales al mismo precio conservan el dinero', () => {
      const random = rng(42);
      for (let trial = 0; trial < 200; trial++) {
        const price = roundShares(1 + random() * 500);
        const startCash = roundEur(1000 + random() * 20000);
        let state = derive([deposit(startCash)]);
        let fees = 0;
        // Varias compras con presupuesto y luego ventas parciales hasta cerrar la posición.
        for (let i = 0; i < 4; i++) {
          const fee = roundEur(random() * 2);
          const q = quoteBuy(state, { ticker: 'VWCE', price, fee, budget: roundEur(state.cash * random() * 0.5 + fee + 1) });
          if (!q.ok) continue;
          const r = applyOperation(state, buy(q.quote.ticker, q.quote.shares, q.quote.price, q.quote.fee, q.quote.amount));
          assert.ok(r.ok, 'La compra presupuestada debe aceptarse');
          state = r.state;
          fees = roundEur(fees + fee);
        }
        while (state.positions.length > 0) {
          const held = state.positions[0].shares;
          const part = random() < 0.4 ? held : roundShares(Math.max(0.0001, held * random()));
          const q = quoteSell(state, { ticker: 'VWCE', price, fee: 0, shares: part });
          assert.ok(q.ok, q.ok ? '' : q.reason);
          const r = applyOperation(state, sell(q.quote.ticker, q.quote.shares, q.quote.price, q.quote.fee, q.quote.amount));
          assert.ok(r.ok);
          state = r.state;
        }
        // Las ventas parciales redondean cada importe al céntimo: la diferencia total con el
        // efectivo inicial está acotada por medio céntimo por operación, y nunca aparece de la nada.
        const drift = Math.abs(roundEur(state.cash + fees - startCash));
        assert.ok(drift <= 0.05, `Deriva excesiva en el intento ${trial}: ${drift}`);
        assert.equal(state.totalFees, fees);
        assert.ok(Number.isInteger(Math.round(state.cash * 100)) && roundEur(state.cash) === state.cash, 'Efectivo al céntimo');
      }
    });

    it('comprar y vender la posición entera de una vez es exacto aunque haya varios lotes', () => {
      const random = rng(7);
      for (let trial = 0; trial < 200; trial++) {
        const price = roundShares(0.5 + random() * 900);
        const ops: LedgerOperation[] = [deposit(50000)];
        let state = derive(ops);
        let lotsShares = 0;
        for (let i = 0; i < 3; i++) {
          const shares = roundShares(0.0001 + random() * 10);
          ops.push(buy('VWCE', shares, price));
          lotsShares = roundShares(lotsShares + shares);
        }
        state = derive(ops);
        const q = quoteSell(state, { ticker: 'VWCE', price, fee: 0 });
        assert.ok(q.ok);
        assert.equal(q.quote.shares, lotsShares);
        ops.push(sell('VWCE', q.quote.shares, price, 0, q.quote.amount));
        state = derive(ops);
        // Cada compra redondea su importe; la venta única redondea el total: como mucho 1,5 céntimos.
        assert.ok(Math.abs(state.cash - 50000) <= 0.015 + 1e-9, `Deriva en el intento ${trial}: ${state.cash - 50000}`);
      }
    });

    it('participaciones y comisión de los lotes se conservan exactamente al vender por partes', () => {
      const s0 = derive([deposit(5000), buy('VWCE', 3, 100, 1), buy('VWCE', 3, 100, 1)]);
      const consumption = consumeFifo(s0.positions[0].lots, 4);
      const sum = (lots: { shares: number; fee: number }[], key: 'shares' | 'fee') =>
        roundShares(lots.reduce((acc, lot) => acc + lot[key], 0));
      assert.equal(sum(consumption.consumed, 'shares') + sum(consumption.remaining, 'shares'), 6);
      assert.equal(roundEur(sum(consumption.consumed, 'fee') + sum(consumption.remaining, 'fee')), 2);
      assert.equal(consumption.remaining.length, 1);
      assert.equal(consumption.remaining[0].shares, 2);
      assert.equal(consumption.remaining[0].fee, 0.67);
      assert.equal(consumption.consumed[1].fee, 0.33);
      assert.throws(() => consumeFifo(s0.positions[0].lots, 6.0001));
    });
  });

  describe('Idempotencia', () => {
    it('deriveLedgerState rechaza claves de idempotencia repetidas', () => {
      const d = deposit(100);
      const r = deriveLedgerState([d, { ...d, id: 'otro' }]);
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'duplicate');
        assert.equal(r.index, 1);
      }
    });

    it('appendOperation rechaza repetir una operación ya registrada y acepta una nueva', () => {
      const d = deposit(100);
      expectReject(appendOperation([d], { ...d }), 'duplicate');
      const r = appendOperation([d], buy('VWCE', 1, 50));
      assert.ok(r.ok);
      assert.equal(r.state.cash, 50);
    });
  });

  describe('Presupuestos de órdenes', () => {
    it('quoteBuy con presupuesto no gasta más del presupuesto ni del efectivo', () => {
      const s = derive([deposit(1000)]);
      const q = quoteBuy(s, { ticker: 'VWCE', price: 123.45, fee: 1, budget: 500 });
      assert.ok(q.ok);
      assert.equal(q.quote.shares, 4.0421);
      assert.equal(q.quote.amount, 499);
      assert.ok(q.quote.amount + q.quote.fee <= 500);
      assert.equal(q.quote.cashAfter, 500);
      // Todo el efectivo.
      const all = quoteBuy(s, { ticker: 'VWCE', price: 3, fee: 1, budget: 1000 });
      assert.ok(all.ok);
      assert.equal(all.quote.shares, 333);
      assert.equal(all.quote.cashAfter, 0);
    });

    it('quoteBuy rechaza presupuesto que no cubre la comisión o efectivo insuficiente', () => {
      const s = derive([deposit(100)]);
      expectReject(quoteBuy(s, { ticker: 'VWCE', price: 10, fee: 1, budget: 1 }), 'invalid_amount');
      expectReject(quoteBuy(s, { ticker: 'VWCE', price: 10, fee: 1, budget: 200 }), 'insufficient_cash');
      expectReject(quoteBuy(s, { ticker: 'VWCE', price: 10, fee: 1, shares: 10 }), 'insufficient_cash');
      expectReject(quoteBuy(s, { ticker: 'VWCE', price: 10, fee: 1 }), 'invalid_shares');
      expectReject(quoteBuy(s, { ticker: 'VWCE', price: 10000, fee: 0, budget: 0.5 }), 'invalid_shares');
    });

    it('quoteSell sin participaciones vende la posición entera y valida el máximo', () => {
      const s = derive([deposit(1000), buy('VWCE', 2.5, 100)]);
      const q = quoteSell(s, { ticker: 'VWCE', price: 110, fee: 1 });
      assert.ok(q.ok);
      assert.equal(q.quote.shares, 2.5);
      assert.equal(q.quote.amount, 275);
      assert.equal(q.quote.cashAfter, 750 + 275 - 1);
      expectReject(quoteSell(s, { ticker: 'VWCE', price: 110, fee: 0, shares: 3 }), 'insufficient_shares');
      expectReject(quoteSell(s, { ticker: 'SXR8', price: 110, fee: 0 }), 'insufficient_shares');
    });
  });

  describe('Valoración', () => {
    it('valora a precio de mercado y marca las posiciones sin precio', () => {
      const s = derive([deposit(1000), buy('VWCE', 2, 100, 1), buy('SXR8', 1, 300)]);
      const v = valuePositions(s, { VWCE: 110 });
      assert.deepEqual(v.missingPrices, ['SXR8']);
      assert.equal(v.positionsValue, 220 + 300);
      assert.equal(v.totalValue, 220 + 300 + s.cash);
    });
  });
});

// ─── SBX-04 · Comisiones del bróker ──────────────────────────────────────────

describe('SBX-04 · Comisiones del bróker en compras, ventas y custodia', () => {
  const T1 = calendarQuarter(2026, 1);
  const at = (iso: string) => ({ executedAt: iso });

  describe('Órdenes manuales', () => {
    it('Trade Republic cobra 1 € por orden manual, en compra y en venta', () => {
      assert.equal(calculateOrderFee('traderepublic', 'buy', 250), 1);
      assert.equal(calculateOrderFee('traderepublic', 'sell', 12000), 1);
    });

    it('MyInvestor cobra el 0,12 % y la banca tradicional 12 €', () => {
      assert.equal(calculateOrderFee('myinvestor', 'buy', 1000), 1.2);
      assert.equal(calculateOrderFee('myinvestor', 'sell', 333.33), 0.4);
      assert.equal(calculateOrderFee('traditional_bank', 'buy', 50), 12);
      assert.equal(calculateOrderFee('traditional_bank', 'sell', 50000), 12);
    });

    it('ING cobra 3 € + 0,1 %; la compra promocionada es gratis pero la venta nunca', () => {
      assert.equal(calculateOrderFee('ing_active', 'buy', 1000), 4);
      assert.equal(calculateOrderFee('ing_active', 'buy', 1000, { isPromoEligible: true }), 0);
      assert.equal(calculateOrderFee('ing_active', 'sell', 1000, { isPromoEligible: true }), 4);
      assert.equal(calculateOrderFee('ing_inactive', 'buy', 2000), 5);
    });

    it('la comisión calculada cabe en quoteBuy', () => {
      const s = derive([deposit(1000)]);
      const fee = calculateOrderFee('myinvestor', 'buy', 500);
      const q = quoteBuy(s, { ticker: 'VWCE', price: 100, fee, shares: 5 });
      assert.ok(q.ok);
      assert.equal(q.quote.fee, 0.6);
    });

    it('rechaza bróker desconocido e importes no válidos', () => {
      assert.throws(() => calculateOrderFee('nadie', 'buy', 100), /desconocido/);
      assert.throws(() => calculateOrderFee('myinvestor', 'buy', 0));
      assert.throws(() => calculateOrderFee('myinvestor', 'buy', NaN));
    });
  });

  describe('Trimestres naturales', () => {
    it('calcula inicio, fin y trimestre anterior', () => {
      const q = calendarQuarterOf('2026-05-17T12:00:00.000Z');
      assert.equal(q.quarter, 2);
      assert.equal(q.start, '2026-04-01T00:00:00.000Z');
      assert.equal(q.end, '2026-07-01T00:00:00.000Z');
      assert.deepEqual(previousQuarter(calendarQuarter(2026, 1)), calendarQuarter(2025, 4));
      assert.equal(calendarQuarterOf('2026-12-31T23:59:59.000Z').quarter, 4);
    });

    it('límites: el inicio cuenta y el fin pertenece al trimestre siguiente', () => {
      const ops = [{ ...buy('VWCE', 1, 10), ...at('2026-04-01T00:00:00.000Z') }];
      assert.equal(operatedInQuarter(ops, T1), false);
      assert.equal(operatedInQuarter(ops, calendarQuarter(2026, 2)), true);
      const lastDay = [{ ...buy('VWCE', 1, 10), ...at('2026-03-31T23:59:59.999Z') }];
      assert.equal(operatedInQuarter(lastDay, T1), true);
    });
  });

  describe('Custodia', () => {
    const base = { quarter: T1, portfolioValue: 10000, etfCount: 3 };

    it('ING Plan Activo: 0 € si operó en el trimestre, 4,84 € por ETF si no', () => {
      const operated = [{ ...buy('VWCE', 1, 10), ...at('2026-02-10T10:00:00.000Z') }];
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'ing_active', operations: operated }), 0);
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'ing_active', operations: [] }), 14.52);
    });

    it('ING: ingresos, dividendos u operaciones de otro trimestre no cuentan como actividad', () => {
      const ops: LedgerOperation[] = [
        { ...deposit(500), ...at('2026-02-01T00:00:00.000Z') },
        { ...dividend('VWCE', 10), ...at('2026-02-02T00:00:00.000Z') },
        { ...buy('VWCE', 1, 10), ...at('2025-12-31T23:59:59.000Z') },
      ];
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'ing_active', operations: ops }), 14.52);
    });

    it('ING: una venta también cuenta como actividad', () => {
      const ops = [{ ...sell('VWCE', 1, 10), ...at('2026-03-31T10:00:00.000Z') }];
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'ing_active', operations: ops }), 0);
    });

    it('ING Escenario Inactivo siempre paga aunque haya operado', () => {
      const ops = [{ ...buy('VWCE', 1, 10), ...at('2026-02-10T10:00:00.000Z') }];
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'ing_inactive', operations: ops }), 14.52);
    });

    it('ING sin ETF no paga custodia por ETF', () => {
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'ing_active', operations: [], etfCount: 0 }), 0);
    });

    it('MyInvestor y Trade Republic sin custodia; banca tradicional 0,20 % anual con mínimo de 5 €', () => {
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'myinvestor', operations: [] }), 0);
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'traderepublic', operations: [] }), 0);
      assert.equal(calculateCustodyForQuarter({ ...base, brokerId: 'traditional_bank', operations: [] }), 5);
      assert.equal(
        calculateCustodyForQuarter({ ...base, brokerId: 'traditional_bank', operations: [], portfolioValue: 50000 }),
        25,
      );
    });

    it('limitCustodyToCash no deja el efectivo en negativo y aplaza el resto', () => {
      assert.deepEqual(limitCustodyToCash(14.52, 100), { charge: 14.52, deferred: 0 });
      assert.deepEqual(limitCustodyToCash(14.52, 10), { charge: 10, deferred: 4.52 });
      assert.deepEqual(limitCustodyToCash(5, 0), { charge: 0, deferred: 5 });
      assert.deepEqual(limitCustodyToCash(5, -3), { charge: 0, deferred: 5 });
    });

    it('la custodia cobrada es una operación válida del libro', () => {
      const ops = [deposit(100)];
      const s = derive(ops);
      const { charge } = limitCustodyToCash(
        calculateCustodyForQuarter({ ...base, brokerId: 'traditional_bank', operations: ops }),
        s.cash,
      );
      const id = nextId();
      const custody: LedgerOperation = {
        id, portfolioId: 'p1', executedAt: T1.end, idempotencyKey: id, type: 'custody', amount: charge,
      };
      assert.ok(deriveLedgerState([...ops, custody]).ok);
    });
  });
});

// ─── SBX-05 · Impuestos estimados ────────────────────────────────────────────

const taxes = await import('../../src/engine/sandbox/taxes.ts');
const { estimateTaxes, netValueAfterTaxes, savingsTax, taxYear, SAVINGS_TAX_BRACKETS } = taxes;

describe('SBX-05 · Impuestos estimados sobre plusvalías (FIFO)', () => {
  const D1 = '2026-01-10T10:00:00.000Z';
  const D2 = '2026-03-10T10:00:00.000Z';
  const D3 = '2026-06-10T10:00:00.000Z';
  const D4 = '2026-09-10T10:00:00.000Z';
  const NEXT_YEAR = '2027-02-10T10:00:00.000Z';
  const at = <T extends LedgerOperation>(op: T, executedAt: string): T => ({ ...op, executedAt });

  function custody(amount: number, executedAt: string): LedgerOperation {
    const id = nextId();
    return { id, portfolioId: 'p1', executedAt, idempotencyKey: id, type: 'custody', amount };
  }

  function estimate(ops: LedgerOperation[]) {
    const result = estimateTaxes(ops);
    if (!result.ok) assert.fail(`No debería rechazarse: ${result.reason}`);
    return result.estimate;
  }

  describe('Escala del ahorro', () => {
    it('los tramos son 19/21/23/27/30 % con límites en 6.000, 50.000, 200.000 y 300.000 €', () => {
      assert.deepEqual(
        SAVINGS_TAX_BRACKETS.map((b) => [b.upTo, b.rate]),
        [[6000, 0.19], [50000, 0.21], [200000, 0.23], [300000, 0.27], [Infinity, 0.3]],
      );
    });

    it('la cuota acumulada coincide con la tabla de la AEAT en cada cambio de tramo', () => {
      assert.equal(savingsTax(0), 0);
      assert.equal(savingsTax(-100), 0);
      assert.equal(savingsTax(1000), 190);
      assert.equal(savingsTax(6000), 1140);
      assert.equal(savingsTax(6001), 1140.21);
      assert.equal(savingsTax(50000), 10380);
      assert.equal(savingsTax(200000), 44880);
      assert.equal(savingsTax(300000), 71880);
      assert.equal(savingsTax(400000), 101880);
    });
  });

  describe('Lotes FIFO', () => {
    it('compras a distinto precio y venta parcial: consume primero el lote antiguo con su comisión', () => {
      const b1 = at(buy('VWCE', 10, 100, 2), D1);
      const b2 = at(buy('VWCE', 10, 150, 3), D2);
      const s = at(sell('VWCE', 15, 200, 1), D3);
      const e = estimate([at(deposit(10000), D1), b1, b2, s]);

      assert.equal(e.realized.length, 1);
      const r = e.realized[0];
      assert.equal(r.transmissionValue, 2999); // 3.000 − 1 de comisión de venta
      // Lote 1 entero (1.000 + 2) y 5 de 10 del lote 2 (750 + 1,50 de comisión proporcional).
      assert.deepEqual(
        r.lots.map((l) => [l.buyOperationId, l.shares, l.acquisitionCost]),
        [[b1.id, 10, 1002], [b2.id, 5, 751.5]],
      );
      assert.equal(r.acquisitionCost, 1753.5);
      assert.equal(r.gain, 1245.5);
      assert.equal(r.year, 2026);
      assert.equal(e.years[0].taxableBase, 1245.5);
      assert.equal(e.years[0].tax, 236.65); // 19 % de 1.245,50 = 236,645 → 236,65
      assert.equal(e.provision, 236.65);
    });

    it('una segunda venta parte del lote que quedó a medias', () => {
      const e = estimate([
        at(deposit(10000), D1),
        at(buy('VWCE', 10, 100, 2), D1),
        at(buy('VWCE', 10, 150, 3), D2),
        at(sell('VWCE', 15, 200, 1), D3),
        at(sell('VWCE', 5, 140, 0), D4),
      ]);
      const second = e.realized[1];
      assert.equal(second.acquisitionCost, 751.5); // 5 × 150 + 1,50 que quedaban de comisión
      assert.equal(second.gain, -51.5);
      assert.equal(e.years[0].gains, 1245.5);
      assert.equal(e.years[0].losses, 51.5);
      assert.equal(e.years[0].netGains, 1194);
    });

    it('cada ETF lleva sus propios lotes', () => {
      const e = estimate([
        at(deposit(5000), D1),
        at(buy('VWCE', 10, 100), D1),
        at(buy('SXR8', 10, 300), D2),
        at(sell('SXR8', 10, 310), D3),
      ]);
      assert.equal(e.realized[0].acquisitionCost, 3000);
      assert.equal(e.realized[0].gain, 100);
    });
  });

  describe('Compensación de pérdidas', () => {
    it('las pérdidas compensan las ganancias del mismo año natural', () => {
      const e = estimate([
        at(deposit(5000), D1),
        at(buy('VWCE', 10, 100), D1),
        at(buy('SXR8', 10, 100), D1),
        at(sell('VWCE', 10, 150), D2), // +500
        at(sell('SXR8', 10, 80), D3), // −200
      ]);
      assert.equal(e.years.length, 1);
      assert.equal(e.years[0].netGains, 300);
      assert.equal(e.years[0].taxableBase, 300);
      assert.equal(e.years[0].tax, 57);
      assert.equal(e.years[0].uncompensatedLosses, 0);
    });

    it('una pérdida de otro año no compensa (la estimación no la arrastra)', () => {
      const e = estimate([
        at(deposit(5000), D1),
        at(buy('VWCE', 10, 100), D1),
        at(buy('SXR8', 10, 100), D1),
        at(sell('VWCE', 10, 150), D2), // +500 en 2026
        at(sell('SXR8', 10, 80), NEXT_YEAR), // −200 en 2027
      ]);
      assert.deepEqual(e.years.map((y) => y.year), [2026, 2027]);
      assert.equal(e.years[0].tax, 95);
      assert.equal(e.years[1].tax, 0);
      assert.equal(e.years[1].netGains, -200);
      assert.equal(e.years[1].uncompensatedLosses, 200);
      assert.equal(e.provision, 95);
    });

    it('el saldo negativo compensa dividendos hasta el 25 %', () => {
      const e = estimate([
        at(deposit(20000), D1),
        at(buy('VWRL', 100, 100), D1),
        at(dividend('VWRL', 1000, 0), D2),
        at(sell('VWRL', 50, 90), D3), // −500
      ]);
      const y = e.years[0];
      assert.equal(y.capitalIncome, 1000);
      assert.equal(y.lossesOffsetAgainstIncome, 250);
      assert.equal(y.uncompensatedLosses, 250);
      assert.equal(y.taxableBase, 750);
      assert.equal(y.tax, 142.5);
    });
  });

  describe('Dividendos, retenciones y custodia', () => {
    it('la retención del 19 % cubre la cuota de un dividendo y no queda provisión', () => {
      const e = estimate([at(deposit(2000), D1), at(buy('VWRL', 100, 10), D1), at(dividend('VWRL', 100), D2)]);
      const y = e.years[0];
      assert.equal(y.dividendsGross, 100);
      assert.equal(y.tax, 19);
      assert.equal(y.withholdings, 19);
      assert.equal(y.provision, 0);
      assert.equal(e.provision, 0);
    });

    it('la custodia se deduce de los dividendos y el exceso de retención no suma al valor neto', () => {
      const e = estimate([
        at(deposit(2000), D1),
        at(buy('VWRL', 100, 10), D1),
        at(dividend('VWRL', 100), D2),
        custody(30, D3),
      ]);
      const y = e.years[0];
      assert.equal(y.custodyDeducted, 30);
      assert.equal(y.capitalIncome, 70);
      assert.equal(y.tax, 13.3);
      assert.equal(y.provision, 0);
      assert.equal(y.excessWithholdings, 5.7);
    });

    it('la custodia sin dividendos no reduce las ganancias', () => {
      const e = estimate([
        at(deposit(2000), D1),
        at(buy('VWCE', 10, 100), D1),
        custody(10, D2),
        at(sell('VWCE', 10, 110), D3),
      ]);
      assert.equal(e.years[0].custodyDeducted, 0);
      assert.equal(e.years[0].taxableBase, 100);
    });
  });

  describe('Cambio de tramo', () => {
    it('una ganancia de 10.000 € tributa 6.000 al 19 % y 4.000 al 21 %', () => {
      const e = estimate([at(deposit(100000), D1), at(buy('VWCE', 100, 100), D1), at(sell('VWCE', 100, 200), D2)]);
      assert.equal(e.years[0].taxableBase, 10000);
      assert.equal(e.years[0].tax, 1140 + 840);
    });

    it('ganancias y dividendos suman en la misma base y cruzan el tramo juntos', () => {
      const e = estimate([
        at(deposit(100000), D1),
        at(buy('VWRL', 1000, 50), D1),
        at(dividend('VWRL', 1000), D2), // retención 190
        at(sell('VWRL', 500, 60), D3), // +5.000
      ]);
      const y = e.years[0];
      assert.equal(y.taxableBase, 6000);
      assert.equal(y.tax, 1140);
      assert.equal(y.provision, 950);
      const e2 = estimate([
        at(deposit(100000), D1),
        at(buy('VWRL', 1000, 50), D1),
        at(dividend('VWRL', 1000), D2),
        at(sell('VWRL', 500, 62), D3), // +6.000
      ]);
      assert.equal(e2.years[0].tax, 1140 + 210); // los últimos 1.000 € ya van al 21 %
    });
  });

  describe('Provisión y año natural', () => {
    it('resta del valor neto y no toca el efectivo', () => {
      const ops = [at(deposit(10000), D1), at(buy('VWCE', 10, 100), D1), at(sell('VWCE', 10, 200), D2)];
      const state = derive(ops);
      const e = estimate(ops);
      assert.equal(state.cash, 11000); // el efectivo no descuenta impuestos
      assert.equal(e.provision, 190);
      const { totalValue } = valuePositions(state, {});
      assert.equal(netValueAfterTaxes(totalValue, e), 10810);
    });

    it('el año se decide en hora de Madrid', () => {
      assert.equal(taxYear('2026-12-31T22:59:59.000Z'), 2026);
      assert.equal(taxYear('2026-12-31T23:00:00.000Z'), 2027);
      assert.throws(() => taxYear('no es una fecha'));
    });

    it('sin ventas ni dividendos no hay años ni provisión', () => {
      const e = estimate([at(deposit(1000), D1), at(buy('VWCE', 1, 100), D1)]);
      assert.deepEqual(e.years, []);
      assert.equal(e.provision, 0);
    });

    it('un libro inválido devuelve el mismo rechazo que el motor', () => {
      expectReject(estimateTaxes([at(deposit(100), D1), at(sell('VWCE', 1, 100), D2)]), 'insufficient_shares');
    });
  });
});

// ─── SBX-06 · Dividendos ─────────────────────────────────────────────────────

const dividends = await import('../../src/engine/sandbox/dividends.ts');
const { DIVIDEND_WITHHOLDING, planDividends, resolveDividend, sharesHeldBefore, summarizeDividendWithholding } = dividends;

function at<T extends LedgerOperation>(op: T, executedAt: string): T {
  return { ...op, executedAt };
}

describe('SBX-06 · Dividendos de los ETF de distribución', () => {
  const ctx = { portfolioId: 'p1' };
  const ex = '2026-06-10T00:00:00.000Z';
  const event = { ticker: 'VWRL', exDate: ex, amountPerShare: 0.5, payDate: '2026-06-15T00:00:00.000Z' };

  it('cobra a quien tenía participaciones antes de la fecha ex', () => {
    const ops = [at(deposit(5000), '2026-05-01T09:00:00.000Z'), at(buy('VWRL', 10, 100), '2026-06-09T23:59:59.000Z')];
    const out = resolveDividend(ops, event, ctx);
    assert.equal(out.kind, 'payable');
    if (out.kind !== 'payable') return;
    assert.equal(out.operation.amount, 5);
    assert.equal(out.operation.withholding, DIVIDEND_WITHHOLDING);
    assert.equal(out.operation.netAmount, 4.05);
    assert.equal(out.operation.executedAt, '2026-06-15T00:00:00.000Z');
    const r = appendOperation(ops, out.operation);
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.state.totalDividendsNet, 4.05);
  });

  it('no cobra si compró el día ex o después', () => {
    const ops = [at(deposit(5000), '2026-05-01T09:00:00.000Z'), at(buy('VWRL', 10, 100), ex)];
    const out = resolveDividend(ops, event, ctx);
    assert.equal(out.kind, 'skipped');
    if (out.kind === 'skipped') assert.equal(out.reason, 'no_shares');
  });

  it('cobra solo lo que se tenía antes de la fecha ex y nada si se vendió todo', () => {
    const ops = [
      at(deposit(5000), '2026-05-01T09:00:00.000Z'),
      at(buy('VWRL', 10, 100), '2026-05-02T09:00:00.000Z'),
      at(sell('VWRL', 4, 100), '2026-06-01T09:00:00.000Z'),
      at(buy('VWRL', 3, 100), '2026-06-12T09:00:00.000Z'),
    ];
    assert.equal(sharesHeldBefore(ops, 'VWRL', ex), 6);
    const out = resolveDividend(ops, event, ctx);
    assert.equal(out.kind === 'payable' && out.operation.amount, 3);
    const sold = [...ops.slice(0, 2), at(sell('VWRL', 10, 100), '2026-06-09T09:00:00.000Z')];
    assert.equal(resolveDividend(sold, event, ctx).kind, 'skipped');
  });

  it('solo cuenta el ticker del evento y respeta isDistributing', () => {
    const ops = [at(deposit(5000), '2026-05-01T09:00:00.000Z'), at(buy('VWCE', 10, 100), '2026-05-02T09:00:00.000Z')];
    const other = resolveDividend(ops, event, ctx);
    assert.equal(other.kind === 'skipped' && other.reason, 'no_shares');
    const acc = resolveDividend(ops, { ...event, ticker: 'VWCE' }, { ...ctx, isDistributing: () => false });
    assert.equal(acc.kind === 'skipped' && acc.reason, 'not_distributing');
  });

  it('descarta eventos inválidos con motivo', () => {
    const ops = [at(deposit(5000), '2026-05-01T09:00:00.000Z')];
    for (const bad of [{ ...event, amountPerShare: 0 }, { ...event, amountPerShare: Number.NaN }, { ...event, exDate: 'hoy' }]) {
      const out = resolveDividend(ops, bad, ctx);
      assert.equal(out.kind === 'skipped' && out.reason, 'invalid_event');
    }
  });

  it('aplicar dos veces el mismo evento no duplica el cobro', () => {
    let ops: LedgerOperation[] = [at(deposit(5000), '2026-05-01T09:00:00.000Z'), at(buy('VWRL', 10, 100), '2026-05-02T09:00:00.000Z')];
    const first = planDividends(ops, [event, { ...event }], ctx);
    assert.equal(first.operations.length, 1);
    assert.equal(first.skipped[0].reason, 'already_registered');
    ops = [...ops, ...first.operations];
    const second = planDividends(ops, [event], ctx);
    assert.equal(second.operations.length, 0);
    assert.equal(second.skipped[0].reason, 'already_registered');
    // Mismo instante con otro formato de fecha: sigue siendo el mismo evento.
    const again = planDividends(ops, [{ ...event, exDate: '2026-06-10T02:00:00+02:00' }], ctx);
    assert.equal(again.operations.length, 0);
    assert.equal(first.operations[0].idempotencyKey, 'dividend:VWRL|2026-06-10T00:00:00.000Z');
    expectReject(appendOperation(ops, first.operations[0]), 'duplicate');
    assert.equal(derive(ops).totalDividendsNet, 4.05);
  });

  it('planifica varios eventos por orden de fecha ex y respeta compras intermedias', () => {
    const ops = [
      at(deposit(5000), '2026-01-01T09:00:00.000Z'),
      at(buy('VWRL', 10, 100), '2026-01-02T09:00:00.000Z'),
      at(buy('VWRL', 10, 100), '2026-04-01T09:00:00.000Z'),
    ];
    const plan = planDividends(ops, [
      { ticker: 'VWRL', exDate: '2026-06-10T00:00:00.000Z', amountPerShare: 1 },
      { ticker: 'VWRL', exDate: '2026-03-10T00:00:00.000Z', amountPerShare: 1 },
    ], ctx);
    assert.deepEqual(plan.operations.map((o) => o.amount), [10, 20]);
    assert.equal(derive([...ops, ...plan.operations]).totalDividendsNet, 24.3);
  });

  it('refleja la retención como dato para impuestos, por año natural', () => {
    const ops = [
      at(deposit(5000), '2025-01-01T09:00:00.000Z'),
      at(buy('VWRL', 10, 100), '2025-01-02T09:00:00.000Z'),
    ];
    const plan = planDividends(ops, [
      { ticker: 'VWRL', exDate: '2025-12-10T00:00:00.000Z', amountPerShare: 1 },
      { ticker: 'VWRL', exDate: '2026-03-10T00:00:00.000Z', amountPerShare: 2 },
    ], ctx);
    const summary = summarizeDividendWithholding([...ops, ...plan.operations]);
    assert.deepEqual(summary.total, { gross: 30, withheld: 5.7, net: 24.3 });
    assert.deepEqual(summary.byYear[2025], { gross: 10, withheld: 1.9, net: 8.1 });
    assert.deepEqual(summary.byYear[2026], { gross: 20, withheld: 3.8, net: 16.2 });
  });
});

// ─── SBX-08 · Métricas de la cartera ─────────────────────────────────────────

const metrics = await import('../../src/engine/sandbox/metrics.ts');
const { computePortfolioMetrics, maxDrawdown, summarizeCosts, timeWeightedReturn } = metrics;

function depositAt(amount: number, executedAt: string): DepositOperation {
  return { ...deposit(amount), executedAt };
}

const near = (actual: number, expected: number, eps = 1e-9): void =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} ≠ ${expected}`);

describe('SBX-08 · Métricas de la cartera', () => {
  describe('rentabilidad ponderada por tiempo', () => {
    it('una aportación sin movimiento de mercado no es ganancia', () => {
      const ops = [depositAt(1000, '2026-01-01T00:00:00Z'), depositAt(500, '2026-02-01T00:00:00Z')];
      const r = timeWeightedReturn(ops, [
        { date: '2026-01-01T00:00:00Z', value: 1000 },
        { date: '2026-02-01T00:00:00Z', value: 1500 },
      ]);
      assert.equal(r.totalReturn, 0);
      assert.equal(r.series.at(-1)?.index, 100);
    });

    it('encadena tramos: +10 %, aportación, −5 %', () => {
      const ops = [depositAt(1000, '2026-01-01T00:00:00Z'), depositAt(1000, '2026-02-01T00:00:00Z')];
      const r = timeWeightedReturn(ops, [
        { date: '2026-01-01T00:00:00Z', value: 1000 },
        { date: '2026-02-01T00:00:00Z', value: 2100 }, // 1000 * 1,10 + 1000 aportados
        { date: '2026-03-01T00:00:00Z', value: 1995 }, // 2100 * 0,95
      ]);
      near(r.totalReturn, 1.1 * 0.95 - 1);
    });

    it('la fecha de las valoraciones no tiene que venir ordenada', () => {
      const ops = [depositAt(1000, '2026-01-01T00:00:00Z')];
      const r = timeWeightedReturn(ops, [
        { date: '2026-03-01T00:00:00Z', value: 1200 },
        { date: '2026-01-01T00:00:00Z', value: 1000 },
      ]);
      near(r.totalReturn, 0.2);
    });

    it('ignora valoraciones anteriores al primer ingreso (saldo 0)', () => {
      const ops = [depositAt(1000, '2026-02-01T00:00:00Z')];
      const r = timeWeightedReturn(ops, [
        { date: '2026-01-01T00:00:00Z', value: 0 },
        { date: '2026-02-01T00:00:00Z', value: 1000 },
        { date: '2026-03-01T00:00:00Z', value: 1100 },
      ]);
      assert.equal(r.series.length, 2);
      near(r.totalReturn, 0.1);
    });

    it('sin valoraciones o sin saldo devuelve serie vacía y 0', () => {
      assert.deepEqual(timeWeightedReturn([], []), { series: [], totalReturn: 0 });
      assert.equal(timeWeightedReturn([], [{ date: '2026-01-01T00:00:00Z', value: 0 }]).series.length, 0);
    });

    it('rechaza valores negativos o no finitos y fechas inválidas', () => {
      assert.throws(() => timeWeightedReturn([], [{ date: '2026-01-01T00:00:00Z', value: -1 }]));
      assert.throws(() => timeWeightedReturn([], [{ date: '2026-01-01T00:00:00Z', value: NaN }]));
      assert.throws(() => timeWeightedReturn([], [{ date: 'ayer', value: 1 }]));
    });

    it('las comisiones reducen la rentabilidad', () => {
      const ops = [depositAt(1000, '2026-01-01T00:00:00Z')];
      const r = timeWeightedReturn(ops, [
        { date: '2026-01-01T00:00:00Z', value: 1000 },
        { date: '2026-01-02T00:00:00Z', value: 999 },
      ]);
      near(r.totalReturn, -0.001);
    });
  });

  describe('máxima caída', () => {
    const series = (indices: number[]) =>
      indices.map((index, i) => ({
        date: `2026-0${i + 1}-01T00:00:00Z`,
        index,
        cumulativeReturn: index / 100 - 1,
      }));

    it('calcula la peor caída de máximo a mínimo y su recuperación', () => {
      const dd = maxDrawdown(series([100, 120, 90, 100, 130, 117]));
      near(dd.depth, 0.25);
      assert.equal(dd.peakDate, '2026-02-01T00:00:00Z');
      assert.equal(dd.troughDate, '2026-03-01T00:00:00Z');
      assert.equal(dd.recoveryDate, '2026-05-01T00:00:00Z');
    });

    it('sin recuperación, recoveryDate es null', () => {
      const dd = maxDrawdown(series([100, 80, 90]));
      near(dd.depth, 0.2);
      assert.equal(dd.recoveryDate, null);
    });

    it('serie creciente o vacía: caída 0', () => {
      assert.equal(maxDrawdown(series([100, 101, 105])).depth, 0);
      assert.deepEqual(maxDrawdown([]), { depth: 0, peakDate: null, troughDate: null, recoveryDate: null });
    });

    it('una aportación grande no oculta ni inventa caídas', () => {
      // Saldo: 1000 → 900 (−10 %) → aportación de 5000 → 5900. El saldo "sube" pero la caída fue del 10 %.
      const ops = [depositAt(1000, '2026-01-01T00:00:00Z'), depositAt(5000, '2026-03-01T00:00:00Z')];
      const m = computePortfolioMetrics(ops, [
        { date: '2026-01-01T00:00:00Z', value: 1000 },
        { date: '2026-02-01T00:00:00Z', value: 900 },
        { date: '2026-03-01T00:00:00Z', value: 5900 },
      ]);
      near(m.maxDrawdown.depth, 0.1);
      assert.equal(m.maxDrawdown.recoveryDate, null);
    });
  });

  describe('costes', () => {
    it('suma comisiones de órdenes y sueltas, custodia e impuestos estimados', () => {
      const ops: LedgerOperation[] = [
        deposit(10000),
        buy('VWCE', 10, 100, 1),
        sell('VWCE', 5, 110, 1),
        { ...deposit(1), type: 'fee', amount: 0.1 } as LedgerOperation,
        { ...deposit(1), type: 'custody', amount: 2.5 } as LedgerOperation,
        dividend('VWCE', 10),
      ];
      const c = summarizeCosts(ops, 3.2);
      assert.equal(c.fees, 2.1);
      assert.equal(c.custody, 2.5);
      assert.equal(c.estimatedTaxes, 3.2);
      assert.equal(c.total, 7.8);
      assert.equal(c.dividendWithholding, 1.9);
    });

    it('sin operaciones todo es 0 y rechaza impuestos inválidos', () => {
      const c = summarizeCosts([]);
      assert.deepEqual(c, { fees: 0, custody: 0, estimatedTaxes: 0, total: 0, dividendWithholding: 0 });
      assert.throws(() => summarizeCosts([], -1));
      assert.throws(() => summarizeCosts([], NaN));
    });

    it('no acumula errores de coma flotante', () => {
      const ops: LedgerOperation[] = Array.from({ length: 1000 }, () => buy('VWCE', 1, 1, 0.1));
      assert.equal(summarizeCosts(ops).fees, 100);
    });
  });

  describe('computePortfolioMetrics', () => {
    it('junta rentabilidad, caída, costes, ingresado y ganancia', () => {
      const ops: LedgerOperation[] = [
        depositAt(1000, '2026-01-01T00:00:00Z'),
        depositAt(500, '2026-02-01T00:00:00Z'),
      ];
      const m = computePortfolioMetrics(
        ops,
        [
          { date: '2026-01-01T00:00:00Z', value: 1000 },
          { date: '2026-02-01T00:00:00Z', value: 1600 },
        ],
        { estimatedTaxes: 5 },
      );
      near(m.returns.totalReturn, 0.1);
      assert.equal(m.totalDeposited, 1500);
      assert.equal(m.gain, 100);
      assert.equal(m.costs.total, 5);
      assert.equal(m.maxDrawdown.depth, 0);
    });

    it('sin valoraciones, gain es null', () => {
      assert.equal(computePortfolioMetrics([], []).gain, null);
    });
  });
});

// ─── SBX-07 · Aportaciones mensuales y plan automático de referencia ─────────

const contributions = await import('../../src/engine/sandbox/contributions.ts');
const {
  INITIAL_DEPOSIT_KEY,
  contributionDueDate,
  contributionIdempotencyKey,
  contributionPeriod,
  dueContributionSchedule,
  planContributions,
  resolvePortfolioStartedAt,
} = contributions;

const benchmarkModule = await import('../../src/engine/sandbox/benchmark.ts');
const {
  BENCHMARK_ETF,
  BENCHMARK_TICKER,
  buildBenchmark,
  buildBenchmarkFromOperations,
  buildValuationSeries,
  calculateBenchmarkOrderFee,
  createPriceResolver,
  extractDeposits,
  quoteBenchmarkBuy,
  valueBenchmarkSeries,
  valueLedgerAt,
} = benchmarkModule;

const catalogModule = await import('../../src/data/sandboxCatalog.ts');
const { isSandboxTicker } = catalogModule;

describe('SBX-07 · Aportaciones mensuales y plan automático de referencia', () => {
  describe('Aportaciones mensuales (contributions.ts)', () => {
    it('varios meses sin abrir: genera todas las atrasadas con su executedAt real y es idempotente al reevaluar', () => {
      const startedAt = '2026-01-15T10:30:00.000Z';
      const initialOp: DepositOperation = {
        id: 'init-1',
        portfolioId: 'p-sbx',
        executedAt: startedAt,
        idempotencyKey: INITIAL_DEPOSIT_KEY,
        type: 'deposit',
        amount: 10000,
      };

      // El usuario no abre la cartera durante más de 6 meses (hasta el 25 de julio).
      const firstOpen = planContributions({
        portfolioId: 'p-sbx',
        startedAt,
        asOf: '2026-07-25T18:00:00.000Z',
        monthlyContribution: 300,
        existingOperations: [initialOp],
      });

      assert.equal(firstOpen.dueCount, 6);
      assert.equal(firstOpen.skippedKeys.length, 0);
      assert.deepEqual(
        firstOpen.operations.map((op) => [op.idempotencyKey, op.executedAt, op.amount]),
        [
          ['contribution:2026-02', '2026-02-15T10:30:00.000Z', 300],
          ['contribution:2026-03', '2026-03-15T10:30:00.000Z', 300],
          ['contribution:2026-04', '2026-04-15T10:30:00.000Z', 300],
          ['contribution:2026-05', '2026-05-15T10:30:00.000Z', 300],
          ['contribution:2026-06', '2026-06-15T10:30:00.000Z', 300],
          ['contribution:2026-07', '2026-07-15T10:30:00.000Z', 300],
        ],
      );

      let ledgerOps: LedgerOperation[] = [initialOp, ...firstOpen.operations];
      assert.equal(derive(ledgerOps).totalDeposited, 10000 + 6 * 300);

      // Reabrir dos veces el mismo día o días después antes del siguiente mes no duplica nada.
      const secondOpen = planContributions({
        portfolioId: 'p-sbx',
        startedAt,
        asOf: '2026-08-15T10:29:59.999Z',
        monthlyContribution: 300,
        existingOperations: ledgerOps,
      });
      assert.equal(secondOpen.operations.length, 0);
      assert.equal(secondOpen.skippedKeys.length, 6);
      assert.equal(secondOpen.dueCount, 6);

      // Un milisegundo después, al cumplirse agosto y septiembre, solo añade las 2 nuevas.
      const thirdOpen = planContributions({
        portfolioId: 'p-sbx',
        startedAt,
        asOf: '2026-09-20T09:00:00.000Z',
        monthlyContribution: 300,
        existingOperations: ledgerOps,
      });
      assert.deepEqual(
        thirdOpen.operations.map((op) => op.idempotencyKey),
        ['contribution:2026-08', 'contribution:2026-09'],
      );
      assert.equal(thirdOpen.skippedKeys.length, 6);
      ledgerOps = [...ledgerOps, ...thirdOpen.operations];
      assert.equal(derive(ledgerOps).totalDeposited, 10000 + 8 * 300);

      // Intentar forzar una operación ya existente en appendOperation también se rechaza por clave.
      expectReject(appendOperation(ledgerOps, firstOpen.operations[0]), 'duplicate');
    });

    it('alta en día 31 y años bisiestos: ajusta fin de mes sin arrastrar el día 28 a los meses siguientes', () => {
      // 2024 es bisiesto (febrero 29 días); 2025 no (febrero 28 días).
      const leapStart = '2024-01-31T08:15:00.000Z';
      const schedule = dueContributionSchedule({
        startedAt: leapStart,
        asOf: '2025-03-31T08:15:00.000Z',
      });

      assert.equal(schedule.length, 14);
      assert.equal(schedule[0].dueAt, '2024-02-29T08:15:00.000Z');
      assert.equal(schedule[0].idempotencyKey, 'contribution:2024-02');
      assert.equal(schedule[1].dueAt, '2024-03-31T08:15:00.000Z');
      assert.equal(schedule[2].dueAt, '2024-04-30T08:15:00.000Z');
      assert.equal(schedule[3].dueAt, '2024-05-31T08:15:00.000Z');
      // Mes 13 = febrero de 2025 (no bisiesto → día 28), mes 14 = marzo 2025 (vuelve al 31).
      assert.equal(schedule[12].dueAt, '2025-02-28T08:15:00.000Z');
      assert.equal(schedule[13].dueAt, '2025-03-31T08:15:00.000Z');

      // Alta el 29 de febrero en año bisiesto: 28 feb en años normales y 29 feb cuatro años después.
      const feb29 = '2024-02-29T12:00:00.000Z';
      assert.equal(contributionDueDate(feb29, 12), '2025-02-28T12:00:00.000Z');
      assert.equal(contributionDueDate(feb29, 48), '2028-02-29T12:00:00.000Z');
    });

    it('normaliza fechas con huso horario a UTC sin duplicar meses', () => {
      // 2026-02-01T00:30:00+02:00 equivale a 2026-01-31T22:30:00.000Z (enero en UTC).
      const plan = planContributions({
        portfolioId: 'p-tz',
        startedAt: '2026-02-01T00:30:00+02:00',
        asOf: '2026-03-31T22:30:00.000Z',
        monthlyContribution: 150.5,
      });
      assert.deepEqual(
        plan.operations.map((o) => [o.idempotencyKey, o.executedAt]),
        [
          ['contribution:2026-02', '2026-02-28T22:30:00.000Z'],
          ['contribution:2026-03', '2026-03-31T22:30:00.000Z'],
        ],
      );
    });

    it('monthlyContribution <= 0 o asOf anterior al primer mes no generan aportaciones', () => {
      const base = {
        portfolioId: 'p-zero',
        startedAt: '2026-01-01T00:00:00.000Z',
        asOf: '2026-12-31T00:00:00.000Z',
      };
      assert.deepEqual(planContributions({ ...base, monthlyContribution: 0 }), {
        operations: [],
        skippedKeys: [],
        dueCount: 0,
      });
      assert.deepEqual(planContributions({ ...base, monthlyContribution: -100 }), {
        operations: [],
        skippedKeys: [],
        dueCount: 0,
      });
      assert.deepEqual(
        planContributions({
          portfolioId: 'p-early',
          startedAt: '2026-03-10T10:00:00.000Z',
          asOf: '2026-03-10T10:00:00.000Z',
          monthlyContribution: 250,
        }).operations,
        [],
      );
      assert.deepEqual(
        dueContributionSchedule({
          startedAt: '2026-03-10T10:00:00.000Z',
          asOf: '2026-02-01T00:00:00.000Z',
        }),
        [],
      );
    });

    it('resolvePortfolioStartedAt prioriza executedAt de initial-deposit (máquina del tiempo) sobre createdAt', () => {
      const portfolio = { createdAt: '2026-12-21T16:00:00.000Z' };
      const simulatedInit: DepositOperation = {
        id: 'op-init',
        portfolioId: 'p-camp',
        executedAt: '2008-03-01T00:00:00.000Z',
        idempotencyKey: INITIAL_DEPOSIT_KEY,
        type: 'deposit',
        amount: 10000,
      };
      assert.equal(resolvePortfolioStartedAt(portfolio, [simulatedInit]), '2008-03-01T00:00:00.000Z');
      assert.equal(resolvePortfolioStartedAt(portfolio, []), '2026-12-21T16:00:00.000Z');
    });

    it('rechaza fechas o importes con formato inválido', () => {
      assert.throws(() => contributionPeriod('fecha-mala'));
      assert.throws(() => contributionIdempotencyKey('2026-13'));
      assert.throws(() => contributionDueDate('2026-01-01T00:00:00.000Z', 0));
      assert.throws(() =>
        planContributions({
          portfolioId: 'p1',
          startedAt: 'no-iso',
          asOf: '2026-05-01T00:00:00.000Z',
          monthlyContribution: 100,
        }),
      );
      assert.throws(() =>
        planContributions({
          portfolioId: 'p1',
          startedAt: '2026-01-01T00:00:00.000Z',
          asOf: '2026-05-01T00:00:00.000Z',
          monthlyContribution: 100.123,
        }),
      );
      assert.throws(() =>
        planContributions({
          portfolioId: 'p1',
          startedAt: '2026-01-01T00:00:00.000Z',
          asOf: '2026-05-01T00:00:00.000Z',
          monthlyContribution: Number.NaN,
        }),
      );
    });
  });

  describe('Plan automático de referencia en VWCE (benchmark.ts)', () => {
    const priceSeries = [
      { date: '2026-01-15T00:00:00.000Z', price: 120.0 },
      { date: '2026-02-15T00:00:00.000Z', price: 125.5 },
      { date: '2026-03-15T00:00:00.000Z', price: 118.25 },
      { date: '2026-04-01T00:00:00.000Z', price: 121.0 },
      { date: '2026-04-15T00:00:00.000Z', price: 124.8 },
    ];
    const resolvePrice = createPriceResolver(priceSeries);

    it('el ETF de referencia es VWCE y pertenece al catálogo cerrado SANDBOX_CATALOG', () => {
      assert.equal(BENCHMARK_TICKER, 'VWCE');
      assert.equal(BENCHMARK_ETF.ticker, 'VWCE');
      assert.equal(BENCHMARK_ETF.assetClass, 'global_equity');
      assert.equal(BENCHMARK_ETF.dividendPolicy, 'acc');
      assert.ok(isSandboxTicker(BENCHMARK_TICKER));
    });

    it('construye un libro válido en VWCE para todos los brókers con comisiones exactas y sin saldo negativo', () => {
      const startedAt = '2026-01-15T10:00:00.000Z';
      const initial: DepositOperation = {
        id: INITIAL_DEPOSIT_KEY,
        portfolioId: 'p1',
        executedAt: startedAt,
        idempotencyKey: INITIAL_DEPOSIT_KEY,
        type: 'deposit',
        amount: 10000,
      };
      const monthly = planContributions({
        portfolioId: 'p1',
        startedAt,
        asOf: '2026-04-15T10:00:00.000Z',
        monthlyContribution: 300,
      });
      const userDeposits = [initial, ...monthly.operations];

      const brokers = ['traderepublic', 'myinvestor', 'ing_active', 'ing_inactive', 'traditional_bank'] as const;
      for (const brokerId of brokers) {
        const bm = buildBenchmarkFromOperations({
          brokerId,
          userOperations: userDeposits,
          resolvePrice,
          asOf: '2026-04-20T00:00:00.000Z',
        });

        // El libro completo es aceptado por deriveLedgerState con validación de catálogo cerrado.
        const check = deriveLedgerState(bm.operations, { isKnownTicker: isSandboxTicker });
        assert.ok(check.ok, check.ok ? '' : `${brokerId}: ${check.reason}`);
        assert.deepEqual(check.state, bm.state);

        // Equivalencia exacta de ingresos aportados.
        assert.equal(bm.state.totalDeposited, 10900);
        assert.ok(bm.state.cash >= 0, `${brokerId}: efectivo negativo`);

        // Todas las compras son de VWCE y su comisión coincide al céntimo con calculateOrderFee.
        const buys = bm.operations.filter((op): op is BuyOperation => op.type === 'buy');
        assert.equal(buys.length, 4);
        for (const b of buys) {
          assert.equal(b.ticker, 'VWCE');
          assert.equal(b.fee, calculateOrderFee(brokerId, 'buy', b.amount));
        }
      }

      // Verifica diferencias reales de costes entre brókers:
      const tr = buildBenchmarkFromOperations({ brokerId: 'traderepublic', userOperations: userDeposits, resolvePrice });
      const trFree = buildBenchmarkFromOperations({
        brokerId: 'traderepublic',
        userOperations: userDeposits,
        resolvePrice,
        feeOptions: { tradeRepublicSavingsPlanFree: true },
      });
      const bank = buildBenchmarkFromOperations({
        brokerId: 'traditional_bank',
        userOperations: userDeposits,
        resolvePrice,
      });
      const ingActive = buildBenchmarkFromOperations({
        brokerId: 'ing_active',
        userOperations: userDeposits,
        resolvePrice,
      });
      const ingInactive = buildBenchmarkFromOperations({
        brokerId: 'ing_inactive',
        userOperations: userDeposits,
        resolvePrice,
      });

      assert.equal(tr.state.totalFees, 4); // 4 órdenes × 1 €
      assert.equal(trFree.state.totalFees, 0); // opción explícita Sparplan 0 €
      assert.equal(bank.state.totalFees, 48); // 4 órdenes × 12 €
      assert.equal(ingActive.state.totalCustody, 0); // operó en T1 → 0 € custodia
      // ing_inactive genera 4,84 € de custodia al cierre de T1, limitada al efectivo sobrante tras marzo.
      assert.ok(roundEur(ingInactive.state.totalCustody + ingInactive.deferredCustody) === 4.84);
    });

    it('equivalencia exacta con la cartera del usuario: mismos ingresos y empate a 0,00 € si compra VWCE en las mismas fechas', () => {
      const t0 = '2026-01-15T10:00:00.000Z';
      const t1 = '2026-02-15T10:00:00.000Z';

      // Usuario que compra otros ETFs, vende y deja liquidez: totalDeposited debe ser idéntico al benchmark.
      const activeUserOps: LedgerOperation[] = [
        { id: 'd0', portfolioId: 'u1', executedAt: t0, idempotencyKey: 'initial-deposit', type: 'deposit', amount: 5000 },
        { ...buy('SXR8', 5, 500, calculateOrderFee('myinvestor', 'buy', 2500)), executedAt: t0 },
        { id: 'd1', portfolioId: 'u1', executedAt: t1, idempotencyKey: 'contribution:2026-02', type: 'deposit', amount: 400 },
        { ...sell('SXR8', 2, 520, calculateOrderFee('myinvestor', 'sell', 1040)), executedAt: t1 },
      ];
      const userState = derive(activeUserOps);
      const bmForActive = buildBenchmarkFromOperations({
        brokerId: 'myinvestor',
        userOperations: activeUserOps,
        resolvePrice,
      });
      assert.equal(bmForActive.state.totalDeposited, userState.totalDeposited);
      assert.equal(extractDeposits(bmForActive.operations).length, 2);

      // Usuario disciplinado que invierte cada ingreso disponible en VWCE en las mismas fechas con el mismo bróker:
      // debe empatar al céntimo con el benchmark (requisito de la 3.ª estrella en SBX-20).
      const passiveOps: LedgerOperation[] = [];
      let passiveState = createEmptyState();
      const schedule: [string, number][] = [
        [t0, 10000],
        [t1, 300],
      ];
      for (let idx = 0; idx < schedule.length; idx++) {
        const [dt, amt] = schedule[idx];
        const dep: DepositOperation = {
          id: `pd-${idx}`,
          portfolioId: 'u2',
          executedAt: dt,
          idempotencyKey: `pd-${idx}`,
          type: 'deposit',
          amount: amt,
        };
        passiveOps.push(dep);
        passiveState = derive(passiveOps);
        const p = resolvePrice(dt)!;
        const q = quoteBenchmarkBuy(passiveState, { brokerId: 'traderepublic', price: p });
        assert.ok(q.ok);
        passiveOps.push({
          id: `pb-${idx}`,
          portfolioId: 'u2',
          executedAt: dt,
          idempotencyKey: `pb-${idx}`,
          type: 'buy',
          ticker: 'VWCE',
          shares: q.quote.shares,
          price: q.quote.price,
          amount: q.quote.amount,
          fee: q.quote.fee,
        });
        passiveState = derive(passiveOps);
      }

      const bmForPassive = buildBenchmarkFromOperations({
        brokerId: 'traderepublic',
        userOperations: passiveOps,
        resolvePrice,
      });
      assert.equal(bmForPassive.state.cash, passiveState.cash);
      assert.equal(bmForPassive.state.totalFees, passiveState.totalFees);
      assert.equal(bmForPassive.state.positions[0].shares, passiveState.positions[0].shares);
      const userVal = valuePositions(passiveState, { VWCE: 130 }).totalValue;
      const bmVal = valuePositions(bmForPassive.state, { VWCE: 130 }).totalValue;
      assert.equal(userVal, bmVal);
    });

    it('aportación pequeña que no cubre comisión o fecha sin precio: acumula en efectivo sin saldo negativo y compra en la siguiente', () => {
      // Banca tradicional cobra 12 € por compra: dos aportaciones de 10 € no alcanzan la primera vez, pero sí la segunda (20 €).
      const bmSmall = buildBenchmark({
        brokerId: 'traditional_bank',
        deposits: [
          { amount: 10, executedAt: '2026-01-15T10:00:00.000Z', idempotencyKey: 'm1' },
          { amount: 10, executedAt: '2026-02-15T10:00:00.000Z', idempotencyKey: 'm2' },
        ],
        resolvePrice,
      });
      assert.equal(bmSmall.skippedBuys.length, 1);
      assert.equal(bmSmall.skippedBuys[0].reason, 'insufficient_cash');
      assert.equal(bmSmall.skippedBuys[0].availableCash, 10);
      const buys = bmSmall.operations.filter((op) => op.type === 'buy');
      assert.equal(buys.length, 1);
      assert.equal(buys[0].executedAt, '2026-02-15T10:00:00.000Z');
      assert.ok(bmSmall.state.cash >= 0);
      assert.equal(bmSmall.state.totalDeposited, 20);
      assert.equal(bmSmall.state.totalFees, 12);

      // Si el primer ingreso ocurre antes del primer precio disponible, reserva el efectivo e invierte todo en el segundo.
      const bmMissingPrice = buildBenchmark({
        brokerId: 'myinvestor',
        deposits: [
          { amount: 500, executedAt: '2026-01-05T10:00:00.000Z', idempotencyKey: 'early' },
          { amount: 300, executedAt: '2026-01-15T10:00:00.000Z', idempotencyKey: 'on-price' },
        ],
        resolvePrice,
      });
      assert.equal(bmMissingPrice.skippedBuys.length, 1);
      assert.equal(bmMissingPrice.skippedBuys[0].reason, 'missing_price');
      const mergedBuy = bmMissingPrice.operations.find((op): op is BuyOperation => op.type === 'buy');
      assert.ok(mergedBuy);
      // En la segunda fecha invierte los 800 € acumulados (menos 0,12 % de comisión).
      assert.ok(mergedBuy.amount > 798);
      assert.ok(bmMissingPrice.state.cash >= 0);
    });

    it('valora puntualmente y construye series temporales listas para SBX-16 y computePortfolioMetrics (SBX-08)', () => {
      const bm = buildBenchmark({
        brokerId: 'traderepublic',
        deposits: [
          { amount: 1000, executedAt: '2026-01-15T10:00:00.000Z', idempotencyKey: 'initial-deposit' },
          { amount: 200, executedAt: '2026-02-15T10:00:00.000Z', idempotencyKey: 'contribution:2026-02' },
        ],
        resolvePrice,
      });

      const snapJan = valueLedgerAt(bm.operations, '2026-01-20T00:00:00.000Z', { VWCE: 120 });
      assert.equal(snapJan.totalDeposited, 1000);
      assert.equal(snapJan.value, 999); // 1.000 € − 1 € de comisión al mismo precio de 120 €

      const series = valueBenchmarkSeries(bm, [
        { date: '2026-01-15T23:59:59.000Z', price: 120 },
        { date: '2026-02-15T23:59:59.000Z', price: 132 }, // +10 % sobre VWCE antes del segundo ingreso
      ]);
      assert.equal(series.hasMissingPrices, false);
      assert.equal(series.points.length, 2);
      assert.equal(series.points[0].totalDeposited, 1000);
      assert.equal(series.points[1].totalDeposited, 1200);

      // Compatible directamente con computePortfolioMetrics (SBX-08).
      const bmMetrics = computePortfolioMetrics(bm.operations, series.points);
      assert.equal(bmMetrics.totalDeposited, 1200);
      assert.equal(bmMetrics.costs.fees, 2);
      assert.ok(bmMetrics.returns.totalReturn > 0.09);

      // buildValuationSeries también funciona aunque las operaciones no vengan en orden cronológico estricto.
      const outOfOrder: LedgerOperation[] = [
        { id: 'd2', portfolioId: 'p', executedAt: '2026-02-10T00:00:00.000Z', idempotencyKey: 'd2', type: 'deposit', amount: 500 },
        { id: 'd1', portfolioId: 'p', executedAt: '2026-01-10T00:00:00.000Z', idempotencyKey: 'd1', type: 'deposit', amount: 1000 },
      ];
      const ooSeries = buildValuationSeries(outOfOrder, [
        { date: '2026-01-15T00:00:00.000Z', prices: {} },
        { date: '2026-02-15T00:00:00.000Z', prices: {} },
      ]);
      assert.deepEqual(ooSeries.points.map((p) => p.value), [1000, 1500]);
    });

    it('ajusta al céntimo la comisión proporcional en bordes de redondeo y devenga custodia por inactividad sin aportaciones', () => {
      // Borde de redondeo en ING: sobre 5,01 € la comisión estimada sería 3,01 €, pero sobre el importe real (2,01 €) es 3,00 €.
      const s501 = derive([{ ...deposit(5.01), executedAt: '2026-01-15T10:00:00.000Z' }]);
      const qIng = quoteBenchmarkBuy(s501, { brokerId: 'ing_active', price: 1 });
      assert.ok(qIng.ok);
      assert.equal(qIng.quote.amount, 2.01);
      assert.equal(qIng.quote.fee, 3.0);
      assert.equal(qIng.quote.cashAfter, 0);

      // Cartera sin aportación mensual en ING Plan Activo: T1 paga 0 € de custodia (compró en enero),
      // T2 no opera y devenga 4,84 € de custodia al cierre de junio (limitada al efectivo sobrante + aplazada).
      const bmNoMonthly = buildBenchmark({
        brokerId: 'ing_active',
        deposits: [{ amount: 10000, executedAt: '2026-01-15T10:00:00.000Z', idempotencyKey: 'initial-deposit' }],
        resolvePrice,
        asOf: '2026-07-05T00:00:00.000Z',
      });
      assert.ok(deriveLedgerState(bmNoMonthly.operations, { isKnownTicker: isSandboxTicker }).ok);
      assert.ok(bmNoMonthly.state.cash >= 0);
      assert.equal(roundEur(bmNoMonthly.state.totalCustody + bmNoMonthly.deferredCustody), 4.84);
    });

    it('rechaza brókers desconocidos o tickers fuera del catálogo', () => {
      assert.throws(() => calculateBenchmarkOrderFee('broker_falso', 100), /desconocido/);
      assert.throws(() =>
        buildBenchmark({
          brokerId: 'traderepublic',
          deposits: [{ amount: 100, executedAt: '2026-01-15T10:00:00.000Z' }],
          resolvePrice,
          ticker: 'TQQQ',
        }),
      );
    });
  });
});

// ─── SBX-10 · API del sandbox: crear cartera y operar ────────────────────────

import { Readable } from 'node:stream';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type {
  AppendOperationsRpcInput,
  CreatePortfolioRpcInput,
  PortfolioRecord,
  SandboxStore,
} from '../../api/_sandbox/store.ts';
import type {
  SandboxOperationRow,
  SandboxPortfolioRow,
} from '../../api/_sandbox/mappers.ts';
import type { YahooQuoteLike } from '../../api/_sandbox/quotes.ts';
import type {
  SandboxApiErrorBody,
  SandboxCreateResponseBody,
  SandboxOrderResponseBody,
  SandboxQuoteResponseBody,
  SandboxStateResponseBody,
} from '../../api/_sandbox/service.ts';

const ordersModule = await import('../../src/engine/sandbox/orders.ts');
const { quoteBrokerBuy, quoteBrokerSell } = ordersModule;

const quotesApiModule = await import('../../api/_sandbox/quotes.ts');
const { createYahooQuoteProvider, parseYahooMarketTime, validateYahooEurQuote } = quotesApiModule;

const mappersModule = await import('../../api/_sandbox/mappers.ts');
const { mapOperationRow, mapPortfolioRow, sortOperationRows, toRpcOperationPayload } = mappersModule;

const serviceModule = await import('../../api/_sandbox/service.ts');
const { handleSandboxRequest } = serviceModule;

const sandboxApiModule = await import('../../api/sandbox.ts');
const { createSandboxHandler } = sandboxApiModule;

const { getSandboxEtf } = catalogModule;

/**
 * Doble en memoria de `SandboxStore` que replica las tablas `sandbox_portfolios` y
 * `sandbox_operations` (guardando importes como cadenas decimales como PostgREST) y las
 * garantías de las funciones SQL `sandbox_create_portfolio` y `sandbox_append_operations`.
 */
function createInMemorySandboxStore(tokens: Readonly<Record<string, string>> = { 'tok-ana': 'user-ana', 'tok-luis': 'user-luis' }) {
  let idSeq = 0;
  const nextUuid = (prefix: string) => `${prefix}-${++idSeq}`;
  const portfolioRows: SandboxPortfolioRow[] = [];
  const operationRows: SandboxOperationRow[] = [];

  const store: SandboxStore & {
    portfolioRows: SandboxPortfolioRow[];
    operationRows: SandboxOperationRow[];
    archivePortfolio: (portfolioId: string) => void;
  } = {
    portfolioRows,
    operationRows,
    archivePortfolio(portfolioId: string) {
      const row = portfolioRows.find((r) => r.id === portfolioId);
      if (row) row.status = 'archived';
    },

    async verifyAccessToken(token: string) {
      const userId = tokens[token];
      return userId ? { userId } : null;
    },

    async findActivePortfolio(userId: string, mode) {
      const found = [...portfolioRows]
        .reverse()
        .find((r) => r.user_id === userId && r.mode === mode && r.status === 'active');
      return found ? mapPortfolioRow(found) : null;
    },

    async findPortfolioById(userId: string, portfolioId: string): Promise<PortfolioRecord | null> {
      const found = portfolioRows.find((r) => r.user_id === userId && r.id === portfolioId);
      return found ? mapPortfolioRow(found) : null;
    },

    async findPortfolioByCreationKey(userId: string, creationKey: string): Promise<PortfolioRecord | null> {
      const found = portfolioRows.find((r) => r.user_id === userId && r.creation_key === creationKey);
      return found ? mapPortfolioRow(found) : null;
    },

    async listOperations(userId: string, portfolioId: string) {
      const rows = operationRows.filter((r) => r.user_id === userId && r.portfolio_id === portfolioId);
      return sortOperationRows(rows).map(mapOperationRow);
    },

    async createPortfolio(input: CreatePortfolioRpcInput) {
      const existing = portfolioRows.find(
        (r) => r.user_id === input.userId && r.creation_key === input.creationKey,
      );
      if (existing) {
        return { ok: true, portfolioId: existing.id, created: false };
      }

      if (
        input.initialCapital < 0 ||
        input.initialCapital !== roundEur(input.initialCapital) ||
        input.monthlyContribution < 0 ||
        input.monthlyContribution !== roundEur(input.monthlyContribution)
      ) {
        return {
          ok: false,
          code: 'invalid_portfolio',
          reason: 'El capital y la aportación deben tener como máximo 2 decimales.',
        };
      }

      const id = nextUuid('port');
      portfolioRows.push({
        id,
        user_id: input.userId,
        mode: input.mode,
        broker_id: input.brokerId,
        // Guardado como string decimal para verificar el mapeo PostgREST -> number
        initial_capital: input.initialCapital.toFixed(2),
        monthly_contribution: input.monthlyContribution.toFixed(2),
        level: input.level ?? null,
        simulated_month: input.simulatedMonth ?? null,
        status: 'active',
        creation_key: input.creationKey,
        created_at: input.startedAt,
      });

      if (input.initialCapital > 0) {
        operationRows.push({
          id: nextUuid('op-db'),
          portfolio_id: id,
          user_id: input.userId,
          type: 'deposit',
          executed_at: input.startedAt,
          idempotency_key: 'initial-deposit',
          ticker: null,
          shares: null,
          price: null,
          amount: input.initialCapital.toFixed(2),
          fee: '0.00',
          withholding: null,
          net_amount: null,
          ex_date: null,
          created_at: input.startedAt,
        });
      }

      return { ok: true, portfolioId: id, created: true };
    },

    async appendOperations(input: AppendOperationsRpcInput) {
      const portfolio = portfolioRows.find((r) => r.id === input.portfolioId && r.user_id === input.userId);
      if (!portfolio) {
        return {
          ok: false,
          code: 'portfolio_not_found',
          reason: 'La cartera no existe o no es tuya.',
          idempotencyKey: null,
        };
      }
      if (portfolio.status !== 'active') {
        return {
          ok: false,
          code: 'portfolio_not_active',
          reason: 'La cartera está cerrada y no admite operaciones.',
          idempotencyKey: null,
        };
      }

      const currentOps = await store.listOperations(input.userId, input.portfolioId);
      let derived = deriveLedgerState(currentOps);
      if (!derived.ok) {
        return { ok: false, code: derived.code, reason: derived.reason, idempotencyKey: null };
      }

      const staged: SandboxOperationRow[] = [];
      const inserted: Array<{ id: string; idempotencyKey: string }> = [];
      const duplicates: string[] = [];

      for (const op of input.operations) {
        const payload = toRpcOperationPayload(op);
        const already = operationRows.some(
          (r) => r.portfolio_id === input.portfolioId && r.idempotency_key === payload.idempotencyKey,
        );
        if (already) {
          duplicates.push(payload.idempotencyKey);
          continue;
        }

        // Comprobación estricta de decimales como en `sandbox_append_operations` (schema.sql)
        if (payload.amount !== roundEur(payload.amount) || (payload.fee ?? 0) !== roundEur(payload.fee ?? 0)) {
          return {
            ok: false,
            code: 'invalid_amount',
            reason: 'El importe debe tener como máximo 2 decimales.',
            idempotencyKey: payload.idempotencyKey,
          };
        }
        if (
          (payload.type === 'buy' || payload.type === 'sell') &&
          (payload.shares !== roundShares(payload.shares ?? 0) || payload.price !== roundShares(payload.price ?? 0))
        ) {
          return {
            ok: false,
            code: 'invalid_shares',
            reason: 'Las participaciones y el precio deben tener como máximo 4 decimales.',
            idempotencyKey: payload.idempotencyKey,
          };
        }

        const newId = nextUuid('op-db');
        const row: SandboxOperationRow = {
          id: newId,
          portfolio_id: input.portfolioId,
          user_id: input.userId,
          type: payload.type,
          executed_at: payload.executedAt,
          idempotency_key: payload.idempotencyKey,
          ticker: payload.ticker ?? null,
          shares: payload.shares !== undefined ? payload.shares.toFixed(4) : null,
          price: payload.price !== undefined ? payload.price.toFixed(4) : null,
          amount: payload.amount.toFixed(2),
          fee: (payload.fee ?? 0).toFixed(2),
          withholding: payload.withholding !== undefined ? payload.withholding.toFixed(4) : null,
          net_amount: payload.netAmount !== undefined ? payload.netAmount.toFixed(2) : null,
          ex_date: payload.exDate ?? null,
          created_at: payload.executedAt,
        };

        const mapped = mapOperationRow(row);
        const applied = applyOperation(derived.state, mapped);
        if (!applied.ok) {
          return {
            ok: false,
            code: applied.code,
            reason: applied.reason,
            idempotencyKey: payload.idempotencyKey,
          };
        }
        derived = { ok: true, state: applied.state };
        staged.push(row);
        inserted.push({ id: newId, idempotencyKey: payload.idempotencyKey });
      }

      operationRows.push(...staged);
      return { ok: true, cash: derived.state.cash, inserted, duplicates };
    },
  };

  return store;
}

describe('SBX-10 · API del sandbox: crear cartera y operar', () => {
  const NOW = '2026-12-21T11:30:00.000Z';
  const CLOSE_TIME = '2026-12-18T16:35:12.000Z';

  function makeQuotes(table: Record<string, YahooQuoteLike | Error>) {
    const requestedSymbols: string[] = [];
    const provider = createYahooQuoteProvider(async (yahooSymbol) => {
      requestedSymbols.push(yahooSymbol);
      const entry = table[yahooSymbol];
      if (entry instanceof Error) throw entry;
      return entry ?? null;
    });
    return { provider, requestedSymbols };
  }

  describe('Validación pura de cotizaciones EUR y mapeadores DB', () => {
    it('acepta cotización en EUR, redondea el precio a 4 decimales y extrae fecha y estado de mercado', () => {
      const vwce = getSandboxEtf('VWCE')!;
      const closed = validateYahooEurQuote(
        vwce,
        {
          regularMarketPrice: 132.456789,
          currency: 'EUR',
          regularMarketTime: new Date(CLOSE_TIME),
          marketState: 'CLOSED',
          fullExchangeName: 'XETRA',
        },
        NOW,
      );
      assert.equal(closed.ok, true);
      if (!closed.ok) return;
      assert.equal(closed.quote.ticker, 'VWCE');
      assert.equal(closed.quote.yahooSymbol, 'VWCE.DE');
      assert.equal(closed.quote.price, 132.4568);
      assert.equal(closed.quote.currency, 'EUR');
      assert.equal(closed.quote.priceAsOf, CLOSE_TIME);
      assert.equal(closed.quote.marketState, 'CLOSED');
      assert.equal(closed.quote.isMarketOpen, false);
      assert.equal(closed.quote.exchange, 'XETRA');

      // Epoch Unix en segundos con sesión abierta
      assert.equal(parseYahooMarketTime(1_766_311_200, NOW), '2025-12-21T10:00:00.000Z');
    });

    it('rechaza divisas distintas de EUR (USD, GBP, ausente) y precios inválidos o ausentes', () => {
      const vwce = getSandboxEtf('VWCE')!;
      for (const badCurrency of ['USD', 'GBP', 'GBp', '', undefined]) {
        const res = validateYahooEurQuote(
          vwce,
          { regularMarketPrice: 120.5, currency: badCurrency, marketState: 'REGULAR' },
          NOW,
        );
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.code, 'invalid_currency');
          assert.equal(res.status, 422);
        }
      }

      for (const badPrice of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, undefined, null]) {
        const res = validateYahooEurQuote(
          vwce,
          { regularMarketPrice: badPrice, currency: 'EUR', marketState: 'REGULAR' },
          NOW,
        );
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.code, 'price_unavailable');
          assert.equal(res.status, 502);
        }
      }
    });

    it('mapea filas de Supabase con columnas numeric en string a tipos exactos del motor', () => {
      const { portfolio, creationKey } = mapPortfolioRow({
        id: 'p-1',
        user_id: 'u-1',
        mode: 'sandbox',
        broker_id: 'traderepublic',
        initial_capital: '10000.00',
        monthly_contribution: '250.50',
        level: null,
        simulated_month: null,
        status: 'active',
        creation_key: 'ck-1',
        created_at: NOW,
      });
      assert.equal(creationKey, 'ck-1');
      assert.equal(typeof portfolio.initialCapital, 'number');
      assert.equal(portfolio.initialCapital, 10000);
      assert.equal(portfolio.monthlyContribution, 250.5);

      const buyOp = mapOperationRow({
        id: 'op-1',
        portfolio_id: 'p-1',
        user_id: 'u-1',
        type: 'buy',
        executed_at: NOW,
        idempotency_key: 'k-1',
        ticker: 'VWCE',
        shares: '4.0421',
        price: '123.4500',
        amount: '499.00',
        fee: '1.00',
        withholding: null,
        net_amount: null,
        ex_date: null,
      });
      assert.equal(buyOp.type, 'buy');
      if (buyOp.type === 'buy') {
        assert.equal(typeof buyOp.shares, 'number');
        assert.equal(buyOp.shares, 4.0421);
        assert.equal(buyOp.price, 123.45);
        assert.equal(buyOp.amount, 499);
        assert.equal(buyOp.fee, 1);
      }
    });
  });

  describe('Autenticación, aislamiento de usuario y métodos HTTP', () => {
    it('rechaza peticiones sin token Bearer o con token inválido con 401', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({});

      for (const header of [undefined, '', 'Basic abc', 'Bearer ', 'Bearer token-caducado']) {
        const res = await handleSandboxRequest(
          { method: 'GET', authorizationHeader: header, query: { action: 'state' } },
          { store, quotes, now: () => NOW },
        );
        assert.equal(res.status, 401);
        assert.equal(res.body.ok, false);
        assert.equal((res.body as SandboxApiErrorBody).code, 'unauthorized');
      }
    });

    it('ignora cualquier userId enviado en la petición y aísla las carteras por el token Bearer', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({
        'VWCE.DE': { regularMarketPrice: 100, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
      });

      const created = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'create',
            userId: 'user-luis', // intento de suplantación: debe ignorarse
            brokerId: 'traderepublic',
            initialCapital: 5000,
            monthlyContribution: 200,
            creationKey: 'ck-ana',
          },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(created.status, 201);
      const createdBody = created.body as SandboxCreateResponseBody;
      assert.equal(createdBody.portfolio.userId, 'user-ana');

      // Luis consulta su estado y no ve la cartera de Ana
      const luisState = await handleSandboxRequest(
        {
          method: 'GET',
          authorizationHeader: 'Bearer tok-luis',
          query: { action: 'state', userId: 'user-ana' },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(luisState.status, 200);
      assert.equal((luisState.body as SandboxStateResponseBody).portfolio, null);
    });

    it('rechaza GET en acciones de escritura (create, buy, sell) con 405 y falta de configuración con 500', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({});

      for (const action of ['create', 'buy', 'sell']) {
        const res = await handleSandboxRequest(
          { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action } },
          { store, quotes, now: () => NOW },
        );
        assert.equal(res.status, 405);
      }

      const misconfigured = await handleSandboxRequest(
        { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
        { store: null, quotes, now: () => NOW },
      );
      assert.equal(misconfigured.status, 500);
      assert.equal((misconfigured.body as SandboxApiErrorBody).code, 'server_misconfigured');
    });
  });

  describe('Alta de cartera (create) e idempotencia', () => {
    it('crea cartera sandbox, redondea a 2 decimales, registra initial-deposit y es idempotente por creationKey', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({});

      const first = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'create',
            brokerId: 'myinvestor',
            initialCapital: 10000.556,
            monthlyContribution: 300.124,
            creationKey: 'alta-1',
          },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(first.status, 201);
      const firstBody = first.body as SandboxCreateResponseBody;
      assert.equal(firstBody.ok, true);
      assert.equal(firstBody.created, true);
      assert.equal(firstBody.portfolio.mode, 'sandbox');
      assert.equal(firstBody.portfolio.brokerId, 'myinvestor');
      assert.equal(firstBody.portfolio.initialCapital, 10000.56);
      assert.equal(firstBody.portfolio.monthlyContribution, 300.12);
      assert.equal(firstBody.state.cash, 10000.56);
      assert.equal(firstBody.operations.length, 1);
      assert.equal(firstBody.operations[0].idempotencyKey, 'initial-deposit');

      // Doble clic con la misma creationKey: devuelve 200 con created: false y la misma cartera
      const retry = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'create',
            brokerId: 'myinvestor',
            initialCapital: 10000.556,
            monthlyContribution: 300.124,
            creationKey: 'alta-1',
          },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(retry.status, 200);
      const retryBody = retry.body as SandboxCreateResponseBody;
      assert.equal(retryBody.created, false);
      assert.equal(retryBody.portfolio.id, firstBody.portfolio.id);

      // Intentar crear otra cartera activa con distinta creationKey se rechaza con 409
      const duplicateActive = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'create',
            brokerId: 'traderepublic',
            initialCapital: 5000,
            monthlyContribution: 0,
            creationKey: 'alta-2',
          },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(duplicateActive.status, 409);
      assert.equal((duplicateActive.body as SandboxApiErrorBody).code, 'active_portfolio_exists');

      // Una vez archivada la anterior (flujo que usará SBX-17), sí permite crear una nueva activa
      store.archivePortfolio(firstBody.portfolio.id);
      const afterReset = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'create',
            brokerId: 'traderepublic',
            initialCapital: 5000,
            monthlyContribution: 0,
            creationKey: 'alta-2',
          },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(afterReset.status, 201);
    });

    it('valida brokerId, capital inicial, aportación mensual y creationKey', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({});
      const callCreate = (body: Record<string, unknown>) =>
        handleSandboxRequest(
          { method: 'POST', authorizationHeader: 'Bearer tok-ana', query: {}, body: { action: 'create', ...body } },
          { store, quotes, now: () => NOW },
        );

      assert.equal((await callCreate({ brokerId: 'robinhood', initialCapital: 1000, creationKey: 'k1' })).status, 400);
      assert.equal((await callCreate({ brokerId: 'traderepublic', initialCapital: 0, creationKey: 'k1' })).status, 400);
      assert.equal((await callCreate({ brokerId: 'traderepublic', initialCapital: -50, creationKey: 'k1' })).status, 400);
      assert.equal(
        (await callCreate({ brokerId: 'traderepublic', initialCapital: 1000, monthlyContribution: -1, creationKey: 'k1' })).status,
        400,
      );
      assert.equal((await callCreate({ brokerId: 'traderepublic', initialCapital: 1000, creationKey: '   ' })).status, 400);
    });
  });

  describe('Precio fijado en el servidor, mercado cerrado y rechazos de cotización', () => {
    it('ignora cualquier precio o comisión enviados por el cliente y usa el último cierre cuando el mercado está cerrado', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes, requestedSymbols } = makeQuotes({
        'AGGH.MI': {
          regularMarketPrice: 5.12,
          currency: 'EUR',
          regularMarketTime: new Date(CLOSE_TIME),
          marketState: 'CLOSED',
          fullExchangeName: 'Milan',
        },
      });

      await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'create', brokerId: 'traderepublic', initialCapital: 1000, creationKey: 'ck-price' },
        },
        { store, quotes, now: () => NOW },
      );

      const buyRes = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'buy',
            ticker: 'aggh',
            shares: 100,
            price: 0.01, // precio tramposo del cliente: debe ignorarse
            fee: 0, // comisión tramposa del cliente: debe ignorarse
            amount: 1, // importe tramposo del cliente: debe ignorarse
            idempotencyKey: 'buy-aggh-1',
          },
        },
        { store, quotes, now: () => NOW },
      );

      assert.equal(buyRes.status, 200);
      assert.deepEqual(requestedSymbols, ['AGGH.MI']);
      const body = buyRes.body as SandboxOrderResponseBody;
      assert.equal(body.operation.price, 5.12);
      assert.equal(body.operation.amount, 512);
      assert.equal(body.operation.fee, 1); // Trade Republic manual = 1 €
      assert.equal(body.state.cash, 1000 - 512 - 1);
      assert.equal(body.priceInfo.price, 5.12);
      assert.equal(body.priceInfo.priceAsOf, CLOSE_TIME);
      assert.equal(body.priceInfo.marketState, 'CLOSED');
      assert.equal(body.priceInfo.isMarketOpen, false);
    });

    it('rechaza comprar o vender si Yahoo devuelve USD, si no hay precio o si el ticker no está en el catálogo', async () => {
      const store = createInMemorySandboxStore();
      const quoteTable: Record<string, YahooQuoteLike | Error> = {
        'VWCE.DE': { regularMarketPrice: 125, currency: 'USD', regularMarketTime: NOW, marketState: 'REGULAR' },
        'SXR8.DE': { regularMarketPrice: 0, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
        'XEON.DE': new Error('Timeout en Yahoo Finance'),
      };
      const { provider: quotes } = makeQuotes(quoteTable);

      await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'create', brokerId: 'traderepublic', initialCapital: 5000, creationKey: 'ck-err' },
        },
        { store, quotes, now: () => NOW },
      );

      // 1. Ticker fuera del catálogo (p. ej. ETF apalancado TQQQ)
      const outside = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'buy', ticker: 'TQQQ', budget: 500, idempotencyKey: 'k-out' },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(outside.status, 400);
      assert.equal((outside.body as SandboxApiErrorBody).code, 'unknown_ticker');

      // 2. Divisa USD rechazada
      const usd = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'buy', ticker: 'VWCE', budget: 500, idempotencyKey: 'k-usd' },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(usd.status, 422);
      assert.equal((usd.body as SandboxApiErrorBody).code, 'invalid_currency');

      // 3. Precio 0 rechazado
      const noPrice = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'buy', ticker: 'SXR8', budget: 500, idempotencyKey: 'k-zero' },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(noPrice.status, 502);
      assert.equal((noPrice.body as SandboxApiErrorBody).code, 'price_unavailable');

      // 4. Caída de Yahoo Finance rechazada
      const networkErr = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'buy', ticker: 'XEON', budget: 500, idempotencyKey: 'k-net' },
        },
        { store, quotes, now: () => NOW },
      );
      assert.equal(networkErr.status, 502);
      assert.equal((networkErr.body as SandboxApiErrorBody).code, 'price_unavailable');

      // El saldo sigue intacto tras todos los rechazos
      const stateRes = await handleSandboxRequest(
        { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
        { store, quotes, now: () => NOW },
      );
      assert.equal((stateRes.body as SandboxCreateResponseBody).state.cash, 5000);
    });
  });

  describe('Compras por budget y por shares con cada bróker (ING, MyInvestor, Trade Republic, Banca Tradicional)', () => {
    const brokers = [
      { id: 'traderepublic', expectedSharesFeeOn1000: 1 },
      { id: 'myinvestor', expectedSharesFeeOn1000: 1.2 },
      { id: 'ing_active', expectedSharesFeeOn1000: 4 },
      { id: 'ing_inactive', expectedSharesFeeOn1000: 4 },
      { id: 'traditional_bank', expectedSharesFeeOn1000: 12 },
    ] as const;

    for (const broker of brokers) {
      it(`compra por shares y por budget respetando comisión y saldo máximo en ${broker.id}`, async () => {
        const store = createInMemorySandboxStore();
        const { provider: quotes } = makeQuotes({
          'VWCE.DE': { regularMarketPrice: 100, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
          'SXR8.DE': { regularMarketPrice: 543.21, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
        });

        await handleSandboxRequest(
          {
            method: 'POST',
            authorizationHeader: 'Bearer tok-ana',
            query: {},
            body: { action: 'create', brokerId: broker.id, initialCapital: 3000, creationKey: `ck-${broker.id}` },
          },
          { store, quotes, now: () => NOW },
        );

        // 1. Compra exacta de 10 participaciones a 100 € = 1.000 € brutos
        const byShares = await handleSandboxRequest(
          {
            method: 'POST',
            authorizationHeader: 'Bearer tok-ana',
            query: {},
            body: { action: 'buy', ticker: 'VWCE', shares: 10, idempotencyKey: `shares-${broker.id}` },
          },
          { store, quotes, now: () => NOW },
        );
        assert.equal(byShares.status, 200);
        const sharesBody = byShares.body as SandboxOrderResponseBody;
        assert.equal(sharesBody.operation.shares, 10);
        assert.equal(sharesBody.operation.amount, 1000);
        assert.equal(sharesBody.operation.fee, broker.expectedSharesFeeOn1000);

        const cashRemaining = sharesBody.state.cash;
        assert.equal(cashRemaining, roundEur(3000 - 1000 - broker.expectedSharesFeeOn1000));

        // 2. Compra invirtiendo TODO el efectivo restante como `budget`: nunca debe pasarse ni un céntimo
        const byBudget = await handleSandboxRequest(
          {
            method: 'POST',
            authorizationHeader: 'Bearer tok-ana',
            query: {},
            body: { action: 'buy', ticker: 'SXR8', budget: cashRemaining, idempotencyKey: `budget-${broker.id}` },
          },
          { store, quotes, now: () => NOW },
        );
        assert.equal(byBudget.status, 200);
        const budgetBody = byBudget.body as SandboxOrderResponseBody;
        const spent = roundEur(budgetBody.operation.amount + budgetBody.operation.fee);
        assert.ok(spent <= cashRemaining, `En ${broker.id} gastó ${spent} > presupuesto ${cashRemaining}`);
        assert.ok(budgetBody.state.cash >= 0);

        // Comprobar que una diezmilésima más habría superado el presupuesto
        const nextShares = roundShares(budgetBody.operation.shares + 0.0001);
        const nextGross = orderAmount(nextShares, 543.21);
        const nextFee = calculateOrderFee(broker.id, 'buy', nextGross);
        assert.ok(
          roundEur(nextGross + nextFee) > cashRemaining,
          `En ${broker.id} cabía 0,0001 participación más (${roundEur(nextGross + nextFee)} <= ${cashRemaining})`,
        );
      });
    }

    it('quoteBrokerBuy y quoteBrokerSell rechazan combinaciones inválidas y saldo insuficiente', () => {
      const s = derive([deposit(100)]);
      expectReject(quoteBrokerBuy(s, { brokerId: 'nadie', ticker: 'VWCE', price: 50, shares: 1 }), 'invalid_amount');
      expectReject(
        quoteBrokerBuy(s, { brokerId: 'traderepublic', ticker: 'VWCE', price: 50, shares: 1, budget: 50 }),
        'invalid_shares',
      );
      expectReject(
        quoteBrokerBuy(s, { brokerId: 'traditional_bank', ticker: 'VWCE', price: 50, budget: 12 }),
        'invalid_amount',
      );
      expectReject(
        quoteBrokerBuy(s, { brokerId: 'traderepublic', ticker: 'VWCE', price: 50, budget: 150 }),
        'insufficient_cash',
      );
      expectReject(quoteBrokerSell(s, { brokerId: 'traderepublic', ticker: 'VWCE', price: 50 }), 'insufficient_shares');
    });
  });

  describe('Ventas parciales y totales, estado con valoración/impuestos e idempotencia', () => {
    it('ejecuta venta parcial y venta total, calcula provisión de impuestos sin restarla del efectivo e informa de precios faltantes en state', async () => {
      const store = createInMemorySandboxStore();
      const quoteTable: Record<string, YahooQuoteLike | Error> = {
        'VWCE.DE': { regularMarketPrice: 100, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
        'VWRL.AS': { regularMarketPrice: 80, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
      };
      const { provider: quotes } = makeQuotes(quoteTable);

      await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'create', brokerId: 'traderepublic', initialCapital: 10000, creationKey: 'ck-sell' },
        },
        { store, quotes, now: () => NOW },
      );

      // Compra 20 VWCE a 100 € (comisión 1 €) y 10 VWRL a 80 € (comisión 1 €)
      await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'buy', ticker: 'VWCE', shares: 20, idempotencyKey: 'b-vwce' },
        },
        { store, quotes, now: () => NOW },
      );
      await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'buy', ticker: 'VWRL', shares: 10, idempotencyKey: 'b-vwrl' },
        },
        { store, quotes, now: () => NOW },
      );

      // Sube VWCE a 150 € -> venta parcial de 10 participaciones
      quoteTable['VWCE.DE'] = {
        regularMarketPrice: 150,
        currency: 'EUR',
        regularMarketTime: '2026-12-21T15:00:00.000Z',
        marketState: 'REGULAR',
      };

      const partialSell = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: {
            action: 'sell',
            ticker: 'VWCE',
            shares: 10,
            price: 9999, // enviado por cliente: debe ignorarse
            idempotencyKey: 's-vwce-half',
          },
        },
        { store, quotes, now: () => '2026-12-21T15:00:05.000Z' },
      );
      assert.equal(partialSell.status, 200);
      const partialBody = partialSell.body as SandboxOrderResponseBody;
      assert.equal(partialBody.operation.type, 'sell');
      assert.equal(partialBody.operation.shares, 10);
      assert.equal(partialBody.operation.price, 150);
      assert.equal(partialBody.operation.amount, 1500);
      assert.equal(partialBody.operation.fee, 1);

      // Quedan 10 VWCE y 10 VWRL; plusvalía realizada = (1500 - 1) - (1000 + 0,50) = 498,50 € -> 19 % = 94,72 €
      assert.equal(partialBody.taxes.provision, 94.72);
      const expectedCash = roundEur(10000 - 2001 - 801 + 1499);
      assert.equal(partialBody.state.cash, expectedCash); // la provisión fiscal NO se descuenta del efectivo
      assert.equal(partialBody.valuation.totalValue, roundEur(expectedCash + 10 * 150 + 10 * 80));
      assert.equal(partialBody.valuation.netValue, roundEur(partialBody.valuation.totalValue - 94.72));

      // Las posiciones incluyen assetClass y dividendPolicy enriquecidos desde el catálogo cerrado
      const vwrlPos = partialBody.state.positions.find((p) => p.ticker === 'VWRL')!;
      assert.equal(vwrlPos.assetClass, 'global_equity');
      assert.equal(vwrlPos.dividendPolicy, 'dist');

      // Doble clic en la venta con la misma idempotencyKey: no vuelve a vender las 10 restantes
      const retrySell = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'sell', ticker: 'VWCE', shares: 10, idempotencyKey: 's-vwce-half' },
        },
        { store, quotes, now: () => '2026-12-21T15:00:06.000Z' },
      );
      assert.equal(retrySell.status, 200);
      const retrySellBody = retrySell.body as SandboxOrderResponseBody;
      assert.equal(retrySellBody.duplicate, true);
      assert.equal(retrySellBody.state.positions.find((p) => p.ticker === 'VWCE')?.shares, 10);

      // Reutilizar la misma idempotencyKey para otro ETF se rechaza con 409
      const reusedWrongKey = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'sell', ticker: 'VWRL', shares: 5, idempotencyKey: 's-vwce-half' },
        },
        { store, quotes, now: () => '2026-12-21T15:00:07.000Z' },
      );
      assert.equal(reusedWrongKey.status, 409);

      // Venta total omitiendo `shares` cierra las 10 VWCE restantes
      const fullSellOmitted = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'sell', ticker: 'VWCE', idempotencyKey: 's-vwce-rest' },
        },
        { store, quotes, now: () => '2026-12-21T15:05:00.000Z' },
      );
      assert.equal(fullSellOmitted.status, 200);
      assert.equal(
        (fullSellOmitted.body as SandboxOrderResponseBody).state.positions.find((p) => p.ticker === 'VWCE'),
        undefined,
      );

      // Si al pedir `state` falla temporalmente Yahoo en VWRL, se señala en missingPrices sin tumbar la lectura
      quoteTable['VWRL.AS'] = new Error('Bolsa temporalmente sin respuesta');
      const degradedState = await handleSandboxRequest(
        { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'get' } },
        { store, quotes, now: () => '2026-12-21T15:10:00.000Z' },
      );
      assert.equal(degradedState.status, 200);
      const degradedBody = degradedState.body as SandboxCreateResponseBody;
      assert.deepEqual(degradedBody.valuation.missingPrices, ['VWRL']);
      assert.equal(degradedBody.valuation.positionsValue, 801); // valorado a coste (800 + 1 € comisión)

      // Restablecemos cotización y vendemos todo VWRL con `sellAll: true`
      quoteTable['VWRL.AS'] = { regularMarketPrice: 82, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' };
      const sellAllExplicit = await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'sell', ticker: 'VWRL', sellAll: true, idempotencyKey: 's-vwrl-all' },
        },
        { store, quotes, now: () => '2026-12-21T15:15:00.000Z' },
      );
      assert.equal(sellAllExplicit.status, 200);
      assert.equal((sellAllExplicit.body as SandboxOrderResponseBody).state.positions.length, 0);
    });

    it('invoca el punto de enganche accrueOnOpen (preparado para SBX-11) al consultar state y soporta action=quote', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({
        'VWCE.DE': { regularMarketPrice: 130.25, currency: 'EUR', regularMarketTime: CLOSE_TIME, marketState: 'CLOSED' },
      });

      await handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-ana',
          query: {},
          body: { action: 'create', brokerId: 'myinvestor', initialCapital: 1000, monthlyContribution: 250, creationKey: 'ck-hook' },
        },
        { store, quotes, now: () => NOW },
      );

      const stateWithHook = await handleSandboxRequest(
        { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
        {
          store,
          quotes,
          now: () => '2027-01-21T10:00:00.000Z',
          accrueOnOpen: async ({ userId, portfolio, store: s }) => {
            const dueDeposit: DepositOperation = {
              id: 'pending-dep',
              portfolioId: portfolio.id,
              executedAt: '2027-01-21T00:00:00.000Z',
              idempotencyKey: 'contrib:2027-01',
              type: 'deposit',
              amount: portfolio.monthlyContribution,
            };
            await s.appendOperations({ userId, portfolioId: portfolio.id, operations: [dueDeposit] });
            const updated = await s.listOperations(userId, portfolio.id);
            return {
              operations: updated,
              accrual: { appliedCount: 1, warnings: [] },
            };
          },
        },
      );
      assert.equal(stateWithHook.status, 200);
      const hookedBody = stateWithHook.body as SandboxCreateResponseBody;
      assert.equal(hookedBody.accrual.appliedCount, 1);
      assert.equal(hookedBody.state.cash, 1250);

      // Acción `quote` devuelve cotización validada en EUR del catálogo
      const quoteRes = await handleSandboxRequest(
        { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'quote', tickers: 'vwce' } },
        { store, quotes, now: () => NOW },
      );
      assert.equal(quoteRes.status, 200);
      const quoteBody = quoteRes.body as SandboxQuoteResponseBody;
      assert.equal(quoteBody.quotes.VWCE.price, 130.25);
      assert.equal(quoteBody.quotes.VWCE.priceAsOf, CLOSE_TIME);
    });
  });

  describe('Adaptador HTTP de api/sandbox.ts (Vercel y Vite dev server)', () => {
    function createMockRes() {
      const headers: Record<string, string> = {};
      let statusCode = 200;
      let jsonBody: unknown = undefined;
      let ended = false;
      const res = {
        setHeader(k: string, v: string) {
          headers[k.toLowerCase()] = v;
        },
        status(code: number) {
          statusCode = code;
          return res;
        },
        json(payload: unknown) {
          jsonBody = payload;
          ended = true;
          return res;
        },
        end() {
          ended = true;
          return res;
        },
      } as unknown as VercelResponse;
      return { res, getStatus: () => statusCode, getJson: () => jsonBody, getHeaders: () => headers, isEnded: () => ended };
    }

    it('procesa peticiones POST con stream crudo (como vite.config.ts en npm run dev) y con req.body pre-parseado (Vercel)', async () => {
      const store = createInMemorySandboxStore();
      const { provider: quotes } = makeQuotes({
        'VWCE.DE': { regularMarketPrice: 120, currency: 'EUR', regularMarketTime: NOW, marketState: 'REGULAR' },
      });
      const handler = createSandboxHandler(() => ({ store, quotes, now: () => NOW }));

      // 1. Stream crudo sin `req.body` (emulación exacta de `vite.config.ts`)
      const rawPayload = JSON.stringify({
        action: 'create',
        brokerId: 'traderepublic',
        initialCapital: 2000,
        monthlyContribution: 100,
        creationKey: 'ck-stream',
      });
      const streamReq = Object.assign(Readable.from([Buffer.from(rawPayload, 'utf8')]), {
        method: 'POST',
        headers: { authorization: 'Bearer tok-ana', 'content-type': 'application/json' },
        query: {},
      }) as unknown as VercelRequest;
      const mock1 = createMockRes();
      await handler(streamReq, mock1.res);
      assert.equal(mock1.getStatus(), 201);
      assert.equal((mock1.getJson() as SandboxCreateResponseBody).state.cash, 2000);

      // 2. `req.body` ya parseado como objeto (emulación de `@vercel/node` en producción)
      const vercelReq = {
        method: 'POST',
        headers: { authorization: 'Bearer tok-ana' },
        query: { action: 'buy' },
        body: { ticker: 'VWCE', shares: 5, idempotencyKey: 'buy-vercel-1' },
      } as unknown as VercelRequest;
      const mock2 = createMockRes();
      await handler(vercelReq, mock2.res);
      assert.equal(mock2.getStatus(), 200);
      assert.equal((mock2.getJson() as SandboxOrderResponseBody).state.cash, 2000 - 600 - 1);

      // 3. JSON mal formado devuelve 400 `invalid_json`
      const badJsonReq = Object.assign(Readable.from([Buffer.from('{no-es-json', 'utf8')]), {
        method: 'POST',
        headers: { authorization: 'Bearer tok-ana', 'content-type': 'application/json' },
        query: {},
      }) as unknown as VercelRequest;
      const mock3 = createMockRes();
      await handler(badJsonReq, mock3.res);
      assert.equal(mock3.getStatus(), 400);
      assert.equal((mock3.getJson() as SandboxApiErrorBody).code, 'invalid_json');
    });
  });
});

// ─── SBX-20 · Niveles y puntuación de la campaña ─────────────────────────────

const fsPromises = await import('node:fs/promises');
const pathMod = await import('node:path');
const urlMod = await import('node:url');

const sandboxTypes = await import('../../src/types/sandbox.ts');
const {
  CAMPAIGN_HISTORY_LEVEL_IDS,
  CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION,
  CAMPAIGN_INITIAL_CAPITAL,
} = sandboxTypes;

const scoring = await import('../../src/engine/sandbox/scoring.ts');
const {
  CAMPAIGN_ASSET_LABELS,
  bestStarsByLevel,
  buildCampaignProgress,
  evaluateCampaignScore,
  isCampaignLevelUnlocked,
  nextUnlockedCampaignLevel,
  scoreCampaignPortfolio,
  totalCampaignStars,
} = scoring;

const campaignLevels = await import('../../api/_campaign/levels.ts');
const {
  CAMPAIGN_HISTORY_LEVELS,
  countInclusiveMonths,
  getCampaignHistoryLevel,
  isCampaignHistoryLevelId,
  listPublicCampaignHistoryLevels,
  toPublicCampaignLevel,
} = campaignLevels;

interface SeriesJsonSnapshot {
  meses: string[];
  cambioEurUsd: Array<number | null>;
  series: Record<
    string,
    {
      ticker: string;
      preciosEur: Array<number | null>;
    }
  >;
}

const testDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
const seriesJsonPath = pathMod.resolve(testDir, '../../api/_campaign/series.json');
const campaignSeries = JSON.parse(await fsPromises.readFile(seriesJsonPath, 'utf8')) as SeriesJsonSnapshot;

describe('SBX-20 · Niveles y puntuación de la campaña', () => {
  describe('Integridad de los 5 niveles frente a api/_campaign/series.json', () => {
    it('define exactamente los 5 niveles históricos en orden (2008, 2011, 2013-2017, 2020 y 2022)', () => {
      assert.deepEqual(
        CAMPAIGN_HISTORY_LEVELS.map((l) => l.id),
        [...CAMPAIGN_HISTORY_LEVEL_IDS],
      );
      assert.deepEqual(
        CAMPAIGN_HISTORY_LEVELS.map((l) => l.order),
        [1, 2, 3, 4, 5],
      );
      for (const id of CAMPAIGN_HISTORY_LEVEL_IDS) {
        assert.equal(isCampaignHistoryLevelId(id), true);
        assert.equal(getCampaignHistoryLevel(id)?.id, id);
      }
      assert.equal(isCampaignHistoryLevelId('1999'), false);
      assert.equal(getCampaignHistoryLevel('1999'), undefined);
    });

    it('impone capital inicial obligatorio de 10.000 € y aportación mensual de 300 € en todos los niveles', () => {
      assert.equal(CAMPAIGN_INITIAL_CAPITAL, 10_000);
      assert.equal(CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION, 300);
      for (const level of CAMPAIGN_HISTORY_LEVELS) {
        assert.equal(level.initialCapital, 10_000, `Nivel ${level.id}: capital inicial debe ser 10.000 €`);
        assert.equal(level.monthlyContribution, 300, `Nivel ${level.id}: aportación mensual debe ser 300 €`);
        assert.equal(level.kind, 'history');
        assert.equal(level.durationDays, null);
        assert.ok(level.maxDrawdownLimit > 0 && level.maxDrawdownLimit < 1, `Nivel ${level.id}: límite de caída inválido`);
      }
    });

    it('ninguno de los 5 niveles tiene un solo null en series.json para sus clases de activo ni cambio EUR/USD', () => {
      for (const level of CAMPAIGN_HISTORY_LEVELS) {
        const startIdx = campaignSeries.meses.indexOf(level.startMonth);
        const endIdx = campaignSeries.meses.indexOf(level.endMonth);
        assert.ok(startIdx >= 0, `Nivel ${level.id}: startMonth ${level.startMonth} no existe en series.json`);
        assert.ok(endIdx >= 0, `Nivel ${level.id}: endMonth ${level.endMonth} no existe en series.json`);
        assert.ok(startIdx < endIdx, `Nivel ${level.id}: startMonth debe ser anterior a endMonth`);

        const expectedMonths = countInclusiveMonths(level.startMonth, level.endMonth);
        assert.equal(level.durationMonths, expectedMonths);
        assert.equal(endIdx - startIdx + 1, expectedMonths, `Nivel ${level.id}: meses no consecutivos en series.json`);

        for (let idx = startIdx; idx <= endIdx; idx++) {
          const month = campaignSeries.meses[idx];
          const fx = campaignSeries.cambioEurUsd[idx];
          assert.ok(typeof fx === 'number' && Number.isFinite(fx) && fx > 0, `FX nulo en ${month}`);
        }

        assert.ok(level.availableAssets.length >= 2);
        for (const asset of level.availableAssets) {
          const serie = campaignSeries.series[asset.assetClass];
          assert.ok(serie, `Clase ${asset.assetClass} ausente en series.json`);
          for (let idx = startIdx; idx <= endIdx; idx++) {
            const month = campaignSeries.meses[idx];
            const price = serie.preciosEur[idx];
            assert.ok(
              typeof price === 'number' && Number.isFinite(price) && price > 0,
              `Hueco o precio inválido en nivel ${level.id}, clase ${asset.assetClass}, mes ${month}: ${String(price)}`,
            );
          }
        }
      }
    });

    it('el nivel 2008 arranca en 2008-03 (primer mes de ACWI sin relleno) y captura otoño de 2008 y suelo de 2009', () => {
      const level2008 = getCampaignHistoryLevel('nivel_1');
      assert.ok(level2008);
      assert.equal(level2008.startMonth, '2008-03');
      // Verificamos que justo el mes anterior (2008-02) es null en global_equity, justificando el inicio en 2008-03.
      const prevIdx = campaignSeries.meses.indexOf('2008-02');
      assert.equal(campaignSeries.series.global_equity.preciosEur[prevIdx], null);

      const startIdx = campaignSeries.meses.indexOf(level2008.startMonth);
      const endIdx = campaignSeries.meses.indexOf(level2008.endMonth);
      const sliceMonths = campaignSeries.meses.slice(startIdx, endIdx + 1);
      assert.ok(sliceMonths.includes('2008-09') && sliceMonths.includes('2008-10'), 'Debe incluir el desplome de Lehman');
      assert.ok(sliceMonths.includes('2009-02') && sliceMonths.includes('2009-03'), 'Debe incluir el suelo de 2009');
    });

    it('usa etiquetas anónimas en tipo frase sin emojis ni recomendaciones y oculta fechas/tickers en la vista pública', () => {
      const expectedLabels = [
        'Bolsa mundial',
        'S&P 500',
        'Tecnología',
        'Bonos',
        'Oro',
        'Bolsa defensiva',
        'Monetario',
      ];
      assert.deepEqual(Object.values(CAMPAIGN_ASSET_LABELS), expectedLabels);

      const emojiRegex = /\p{Extended_Pictographic}/u;
      const forbiddenAdviceRegex = /\b(compra|comprar|vende|vender|reequilibra|reequilibrar|te conviene)\b/i;
      const yearLeakRegex = /\b(2007|2008|2009|2010|2011|2012|2013|2014|2015|2016|2017|2020|2021|2022|2023)\b/;
      const zeroPaddedNumberRegex = /\b0[1-9]\b/;

      const publicLevels = listPublicCampaignHistoryLevels();
      assert.equal(publicLevels.length, 5);

      CAMPAIGN_HISTORY_LEVELS.forEach((level, idx) => {
        const pub = toPublicCampaignLevel(level);
        assert.deepEqual(pub, publicLevels[idx]);
        assert.equal('startMonth' in pub, false);
        assert.equal('endMonth' in pub, false);
        assert.equal('reveal' in pub, false);

        assert.equal(yearLeakRegex.test(pub.publicTitle), false, `Fuga de año en publicTitle: ${pub.publicTitle}`);
        assert.equal(yearLeakRegex.test(pub.publicDescription), false, `Fuga de año en publicDescription: ${pub.publicDescription}`);
        assert.equal(zeroPaddedNumberRegex.test(pub.publicTitle), false, `Numeración 01/02 prohibida: ${pub.publicTitle}`);

        for (const text of [
          pub.publicTitle,
          pub.publicDescription,
          level.reveal.historicalTitle,
          level.reveal.periodLabel,
          level.reveal.historicalContext,
          ...pub.availableAssets.flatMap((a) => [a.label, a.description]),
        ]) {
          assert.equal(emojiRegex.test(text), false, `Emoji prohibido en: ${text}`);
          assert.equal(forbiddenAdviceRegex.test(text), false, `Texto directivo prohibido en: ${text}`);
        }

        // Los instrumentos revelados coinciden con los tickers reales de series.json.
        for (const inst of level.reveal.revealedInstruments) {
          assert.equal(inst.proxyTicker, campaignSeries.series[inst.assetClass].ticker);
        }
      });
    });

    it('en cada uno de los 5 niveles existe una asignación válida sobre series.json que alcanza las 3 estrellas', () => {
      function runDcaOnSeries(
        startMonth: string,
        endMonth: string,
        weights: Partial<Record<string, number>>,
      ): { operations: LedgerOperation[]; valuations: Array<{ date: string; value: number }> } {
        const i0 = campaignSeries.meses.indexOf(startMonth);
        const i1 = campaignSeries.meses.indexOf(endMonth);
        const ops: LedgerOperation[] = [];
        const valuations: Array<{ date: string; value: number }> = [];
        const sharesByClass: Record<string, number> = {};

        for (let i = i0; i <= i1; i++) {
          const date = `${campaignSeries.meses[i]}-15T12:00:00.000Z`;
          const contribution = i === i0 ? CAMPAIGN_INITIAL_CAPITAL : CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION;
          ops.push(depositAt(contribution, date));
          for (const [ac, weight] of Object.entries(weights)) {
            if (!weight) continue;
            const px = campaignSeries.series[ac].preciosEur[i]!;
            sharesByClass[ac] = (sharesByClass[ac] ?? 0) + (contribution * weight) / px;
          }
          let total = 0;
          for (const [ac, held] of Object.entries(sharesByClass)) {
            total += held * campaignSeries.series[ac].preciosEur[i]!;
          }
          valuations.push({ date, value: roundEur(total) });
        }
        return { operations: ops, valuations };
      }

      const winningAllocations: Record<string, Record<string, number>> = {
        'nivel_1': { global_equity: 0.6, bonds: 0.4 },
        'nivel_2': { global_equity: 0.6, bonds: 0.4 },
        'nivel_3': { global_equity: 1 },
        'nivel_4': { global_equity: 1 },
        'nivel_5': { global_equity: 0.5, gold: 0.25, cash: 0.25 },
      };

      for (const level of CAMPAIGN_HISTORY_LEVELS) {
        const benchmark = runDcaOnSeries(level.startMonth, level.endMonth, { global_equity: 1 });
        const benchmarkFinalValue = benchmark.valuations.at(-1)!.value;
        const candidate = runDcaOnSeries(level.startMonth, level.endMonth, winningAllocations[level.id]);

        const result = scoreCampaignPortfolio({
          completed: true,
          operations: candidate.operations,
          valuations: candidate.valuations,
          benchmarkFinalValue,
          maxDrawdownLimit: level.maxDrawdownLimit,
        });
        assert.equal(result.stars, 3, `El nivel ${level.id} debe permitir alcanzar 3 estrellas`);
      }
    });
  });

  describe('Desbloqueo secuencial de niveles', () => {
    it('de inicio solo el nivel 1 (2008) está desbloqueado y los demás permanecen cerrados', () => {
      const progress = buildCampaignProgress({});
      assert.deepEqual(
        progress.map((p) => [p.levelId, p.unlocked, p.bestStars, p.completed]),
        [
          ['nivel_1', true, 0, false],
          ['nivel_2', false, 0, false],
          ['nivel_3', false, 0, false],
          ['nivel_4', false, 0, false],
          ['nivel_5', false, 0, false],
        ],
      );
      assert.equal(isCampaignLevelUnlocked('nivel_1', {}), true);
      assert.equal(isCampaignLevelUnlocked('nivel_2', {}), false);
      assert.equal(isCampaignLevelUnlocked('inexistente', {}), false);
      assert.equal(nextUnlockedCampaignLevel({}), 'nivel_1');
      assert.deepEqual(totalCampaignStars({}), { earned: 0, maxPossible: 15 });
    });

    it('0 estrellas (partida a medias) no desbloquea el siguiente nivel; 1 estrella o más sí', () => {
      assert.equal(isCampaignLevelUnlocked('nivel_2', { 'nivel_1': 0 }), false);
      assert.equal(isCampaignLevelUnlocked('nivel_2', { 'nivel_1': 1 }), true);
      assert.equal(isCampaignLevelUnlocked('nivel_3', { 'nivel_1': 1 }), false);

      const partial = { 'nivel_1': 2 as const, 'nivel_2': 1 as const, 'nivel_3': 3 as const };
      assert.equal(isCampaignLevelUnlocked('nivel_4', partial), true);
      assert.equal(isCampaignLevelUnlocked('nivel_5', partial), false);
      assert.equal(nextUnlockedCampaignLevel(partial), 'nivel_4');
      assert.deepEqual(totalCampaignStars(partial), { earned: 6, maxPossible: 15 });

      const allDone = { ...partial, 'nivel_4': 1 as const, 'nivel_5': 2 as const };
      assert.equal(isCampaignLevelUnlocked('nivel_5', allDone), true);
      assert.equal(nextUnlockedCampaignLevel(allDone), null);
      assert.deepEqual(totalCampaignStars(allDone), { earned: 9, maxPossible: 15 });
    });

    it('no permite saltos en la cadena si un nivel previo no tiene estrellas', () => {
      const broken = { 'nivel_1': 0 as const, 'nivel_2': 3 as const };
      const progress = buildCampaignProgress(broken);
      assert.equal(progress[0].unlocked, true);
      assert.equal(progress[1].unlocked, false);
      assert.equal(progress[2].unlocked, false);
    });

    it('bestStarsByLevel conserva el mejor resultado aunque se repita un nivel con peor puntuación', () => {
      const best = bestStarsByLevel([
        { levelId: 'nivel_1', stars: 1 },
        { levelId: 'nivel_1', stars: 3 },
        { levelId: 'nivel_1', stars: 0 },
        { levelId: 'nivel_2', stars: 2 },
      ]);
      assert.deepEqual(best, { 'nivel_1': 3, 'nivel_2': 2 });
      assert.equal(isCampaignLevelUnlocked('nivel_3', best), true);
    });
  });

  describe('Puntuación de 0, 1, 2 y 3 estrellas', () => {
    it('0 estrellas cuando la partida no se ha terminado, aunque las métricas parciales sean buenas', () => {
      const res = evaluateCampaignScore({
        completed: false,
        userFinalValue: 12_000,
        benchmarkFinalValue: 11_000,
        userMaxDrawdown: 0.02,
        maxDrawdownLimit: 0.2,
      });
      assert.equal(res.stars, 0);
      assert.deepEqual(res.criteria, {
        completed: false,
        withinDrawdownLimit: false,
        beatBenchmark: false,
      });
    });

    it('1 estrella al terminar superando la caída máxima del nivel (incluso si bate al plan automático)', () => {
      const belowBench = evaluateCampaignScore({
        completed: true,
        userFinalValue: 14_500,
        benchmarkFinalValue: 16_000,
        userMaxDrawdown: 0.35,
        maxDrawdownLimit: 0.3,
      });
      assert.equal(belowBench.stars, 1);
      assert.deepEqual(belowBench.criteria, {
        completed: true,
        withinDrawdownLimit: false,
        beatBenchmark: false,
      });

      const recklessBeat = evaluateCampaignScore({
        completed: true,
        userFinalValue: 19_000,
        benchmarkFinalValue: 18_000,
        userMaxDrawdown: 0.24,
        maxDrawdownLimit: 0.11,
      });
      assert.equal(recklessBeat.stars, 1);
      assert.deepEqual(recklessBeat.criteria, {
        completed: true,
        withinDrawdownLimit: false,
        beatBenchmark: true,
      });
    });

    it('2 estrellas al terminar dentro de la caída máxima pero por debajo del plan automático', () => {
      const res = evaluateCampaignScore({
        completed: true,
        userFinalValue: 15_999.99,
        benchmarkFinalValue: 16_000,
        userMaxDrawdown: 1 - 80 / 100, // exactamente 0.2 con aritmética IEEE-754
        maxDrawdownLimit: 0.2,
      });
      assert.equal(res.stars, 2);
      assert.deepEqual(res.criteria, {
        completed: true,
        withinDrawdownLimit: true,
        beatBenchmark: false,
      });
      assert.equal(res.excessValue, -0.01);
    });

    it('3 estrellas al terminar dentro de la caída máxima e igualar o superar al plan automático', () => {
      const tie = evaluateCampaignScore({
        completed: true,
        userFinalValue: 16_651.01,
        benchmarkFinalValue: 16_651.01,
        userMaxDrawdown: 0.154,
        maxDrawdownLimit: 0.3,
      });
      assert.equal(tie.stars, 3);
      assert.equal(tie.excessValue, 0);

      const ahead = evaluateCampaignScore({
        completed: true,
        userFinalValue: 17_397.55,
        benchmarkFinalValue: 16_651.01,
        userMaxDrawdown: 0.154,
        maxDrawdownLimit: 0.3,
      });
      assert.equal(ahead.stars, 3);
      assert.equal(ahead.excessValue, 746.54);
    });

    it('rechaza valores negativos, no finitos o listas de valoraciones vacías', () => {
      assert.throws(() =>
        evaluateCampaignScore({
          completed: true,
          userFinalValue: -1,
          benchmarkFinalValue: 10_000,
          userMaxDrawdown: 0.1,
          maxDrawdownLimit: 0.2,
        }),
      );
      assert.throws(() =>
        evaluateCampaignScore({
          completed: true,
          userFinalValue: 10_000,
          benchmarkFinalValue: 10_000,
          userMaxDrawdown: Number.NaN,
          maxDrawdownLimit: 0.2,
        }),
      );
      assert.throws(() =>
        scoreCampaignPortfolio({
          completed: true,
          operations: [depositAt(10_000, '2026-01-01T00:00:00.000Z')],
          valuations: [],
          benchmarkFinalValue: 10_000,
          maxDrawdownLimit: 0.2,
        }),
      );
    });
  });

  describe('Operar más no suma puntos', () => {
    it('dos carteras con el mismo resultado final y caída obtienen idénticas estrellas con 1 o con 50 operaciones', () => {
      const t0 = '2020-01-15T10:00:00.000Z';
      const t1 = '2020-02-15T10:00:00.000Z';
      const t2 = '2020-03-15T10:00:00.000Z';
      const t3 = '2020-04-15T10:00:00.000Z';

      // Cartera pasiva: 1 depósito + 1 sola operación de compra (100 participaciones a 100 €).
      const passiveOps: LedgerOperation[] = [
        depositAt(10_000, t0),
        at(buy('VWCE', 100, 100, 0), t0),
      ];

      // Cartera hiperactiva: el mismo depósito inicial + 50 operaciones (25 compras + 25 ventas = 50 órdenes,
      // cerrando con la misma posición final de 100 participaciones).
      const hyperactiveOps: LedgerOperation[] = [depositAt(10_000, t0)];
      for (let i = 0; i < 24; i++) {
        const ts = `2020-01-${String(16 + (i % 12)).padStart(2, '0')}T10:${String(i).padStart(2, '0')}:00.000Z`;
        hyperactiveOps.push(at(buy('VWCE', 100, 100, 0), ts));
        hyperactiveOps.push(at(sell('VWCE', 100, 100, 0), ts));
      }
      // Operaciones 49 y 50: compra 100, vende 50 y recompra 50 → exactamente 50 operaciones de compra/venta.
      // (Ajustamos a 24 idas y vueltas = 48 órdenes + compra de 50 + compra de 50 = 50 órdenes exactas).
      hyperactiveOps.push(at(buy('VWCE', 50, 100, 0), '2020-01-29T10:00:00.000Z'));
      hyperactiveOps.push(at(buy('VWCE', 50, 100, 0), '2020-01-29T11:00:00.000Z'));

      const tradeCount = (ops: LedgerOperation[]) =>
        ops.filter((op) => op.type === 'buy' || op.type === 'sell').length;
      assert.equal(tradeCount(passiveOps), 1);
      assert.equal(tradeCount(hyperactiveOps), 50);

      // Ambas carteras son válidas en el motor del libro y terminan con idéntica posición y efectivo.
      const statePassive = derive(passiveOps);
      const stateHyper = derive(hyperactiveOps);
      assert.equal(statePassive.cash, stateHyper.cash);
      assert.equal(statePassive.positions[0].shares, 100);
      assert.equal(stateHyper.positions[0].shares, 100);

      // Misma evolución de valor a cierre de cada mes (caída del 15 % en t2 y cierre en 11.200 € en t3).
      const valuations = [
        { date: t0, value: 10_000 },
        { date: t1, value: 9_500 },
        { date: t2, value: 8_500 },
        { date: t3, value: 11_200 },
      ];

      for (const benchmarkFinalValue of [11_000, 11_500]) {
        const passiveScore = scoreCampaignPortfolio({
          completed: true,
          operations: passiveOps,
          valuations,
          benchmarkFinalValue,
          maxDrawdownLimit: 0.2,
        });
        const hyperScore = scoreCampaignPortfolio({
          completed: true,
          operations: hyperactiveOps,
          valuations,
          benchmarkFinalValue,
          maxDrawdownLimit: 0.2,
        });
        assert.deepEqual(hyperScore, passiveScore);
      }
    });
  });

  describe('countInclusiveMonths', () => {
    it('cuenta meses inclusivos y rechaza formatos o rangos invertidos', () => {
      assert.equal(countInclusiveMonths('2008-03', '2009-12'), 22);
      assert.equal(countInclusiveMonths('2013-01', '2017-12'), 60);
      assert.equal(countInclusiveMonths('2022-06', '2022-06'), 1);
      assert.throws(() => countInclusiveMonths('2022-06', '2022-05'));
      assert.throws(() => countInclusiveMonths('2022-13', '2023-01'));
      assert.throws(() => countInclusiveMonths('2022/01', '2022/12'));
    });
  });
});


// ─── SBX-11 · Devengo al abrir: aportaciones, custodia y dividendos ──────────

const sbx11_accrualEngine = await import('../../src/engine/sandbox/accrual.ts');
const sbx11_quotesMod = await import('../../api/_sandbox/quotes.ts');
const sbx11_serviceMod = await import('../../api/_sandbox/service.ts');
const sbx11_mappersMod = await import('../../api/_sandbox/mappers.ts');
const sbx11_ledgerMod = await import('../../src/engine/sandbox/ledger.ts');
const sbx11_catalogMod = await import('../../src/data/sandboxCatalog.ts');

import type {
  SandboxCreateResponseBody as sbx11_SandboxCreateResponseBody,
  SandboxOrderResponseBody as sbx11_SandboxOrderResponseBody,
  SandboxStateResponseBody as sbx11_SandboxStateResponseBody,
} from '../../api/_sandbox/service.ts';
import type {
  YahooChartLike as sbx11_YahooChartLike,
  YahooQuoteLike as sbx11_YahooQuoteLike,
} from '../../api/_sandbox/quotes.ts';
import type {
  SandboxOperationRow as sbx11_SandboxOperationRow,
  SandboxPortfolioRow as sbx11_SandboxPortfolioRow,
} from '../../api/_sandbox/mappers.ts';
import type { SandboxStore as sbx11_SandboxStore } from '../../api/_sandbox/store.ts';

function sbx11_createTestStore() {
  const tokenToUser = new Map<string, string>([
    ['tok-ana', 'user-ana'],
    ['tok-luis', 'user-luis'],
  ]);
  const portfolioRows: sbx11_SandboxPortfolioRow[] = [];
  const operationRows: sbx11_SandboxOperationRow[] = [];
  let idSeq = 0;
  let appendCalls = 0;
  const nextId = (prefix: string) => `${prefix}-${++idSeq}`;

  const store: sbx11_SandboxStore & {
    getAppendCalls: () => number;
    archivePortfolio: (portfolioId: string) => void;
  } = {
    getAppendCalls: () => appendCalls,
    archivePortfolio(portfolioId: string) {
      const p = portfolioRows.find((r) => r.id === portfolioId);
      if (p) p.status = 'archived';
    },
    async verifyAccessToken(token: string) {
      const userId = tokenToUser.get(token.trim());
      return userId ? { userId } : null;
    },
    async findActivePortfolio(userId, mode) {
      const found = [...portfolioRows]
        .reverse()
        .find((r) => r.user_id === userId && r.mode === mode && r.status === 'active');
      return found ? sbx11_mappersMod.mapPortfolioRow(found) : null;
    },
    async findPortfolioById(userId, portfolioId) {
      const found = portfolioRows.find((r) => r.user_id === userId && r.id === portfolioId);
      return found ? sbx11_mappersMod.mapPortfolioRow(found) : null;
    },
    async findPortfolioByCreationKey(userId, creationKey) {
      const found = portfolioRows.find(
        (r) => r.user_id === userId && r.creation_key === creationKey,
      );
      return found ? sbx11_mappersMod.mapPortfolioRow(found) : null;
    },
    async listOperations(userId, portfolioId) {
      const rows = operationRows.filter(
        (r) => r.user_id === userId && r.portfolio_id === portfolioId,
      );
      return sbx11_mappersMod.sortOperationRows(rows).map(sbx11_mappersMod.mapOperationRow);
    },
    async createPortfolio(input) {
      const existing = portfolioRows.find(
        (r) => r.user_id === input.userId && r.creation_key === input.creationKey,
      );
      if (existing) {
        return { ok: true, portfolioId: existing.id, created: false };
      }
      const portfolioId = nextId('sbx11-pf');
      portfolioRows.push({
        id: portfolioId,
        user_id: input.userId,
        mode: input.mode,
        broker_id: input.brokerId,
        initial_capital: input.initialCapital.toFixed(2),
        monthly_contribution: input.monthlyContribution.toFixed(2),
        level: input.level ?? null,
        simulated_month: input.simulatedMonth ?? null,
        status: 'active',
        creation_key: input.creationKey,
        created_at: input.startedAt,
      });
      operationRows.push({
        id: nextId('sbx11-op'),
        portfolio_id: portfolioId,
        user_id: input.userId,
        type: 'deposit',
        executed_at: input.startedAt,
        idempotency_key: 'initial-deposit',
        ticker: null,
        shares: null,
        price: null,
        amount: input.initialCapital.toFixed(2),
        fee: '0.00',
        withholding: null,
        net_amount: null,
        ex_date: null,
        created_at: input.startedAt,
      });
      return { ok: true, portfolioId, created: true };
    },
    async appendOperations(input) {
      appendCalls++;
      const pRow = portfolioRows.find(
        (r) => r.id === input.portfolioId && r.user_id === input.userId,
      );
      if (!pRow) {
        return {
          ok: false,
          code: 'portfolio_not_found',
          reason: 'La cartera no existe.',
          idempotencyKey: null,
        };
      }
      if (pRow.status !== 'active') {
        return {
          ok: false,
          code: 'portfolio_not_active',
          reason: 'La cartera no está activa.',
          idempotencyKey: null,
        };
      }

      const currentOps = await store.listOperations(input.userId, input.portfolioId);
      let derived = sbx11_ledgerMod.deriveLedgerState(currentOps);
      if (!derived.ok) {
        return { ok: false, code: derived.code, reason: derived.reason, idempotencyKey: null };
      }

      const staged: sbx11_SandboxOperationRow[] = [];
      const ledger = [...currentOps];
      const inserted: Array<{ id: string; idempotencyKey: string }> = [];
      const duplicates: string[] = [];

      for (const op of input.operations) {
        const payload = sbx11_mappersMod.toRpcOperationPayload(op);
        const already = operationRows.some(
          (r) => r.portfolio_id === input.portfolioId && r.idempotency_key === payload.idempotencyKey,
        );
        if (already) {
          duplicates.push(payload.idempotencyKey);
          continue;
        }

        const newId = nextId('sbx11-op');
        const row: sbx11_SandboxOperationRow = {
          id: newId,
          portfolio_id: input.portfolioId,
          user_id: input.userId,
          type: payload.type,
          executed_at: payload.executedAt,
          idempotency_key: payload.idempotencyKey,
          ticker: payload.ticker ?? null,
          shares: payload.shares !== undefined ? payload.shares.toFixed(4) : null,
          price: payload.price !== undefined ? payload.price.toFixed(4) : null,
          amount: payload.amount.toFixed(2),
          fee: (payload.fee ?? 0).toFixed(2),
          withholding: payload.withholding !== undefined ? payload.withholding.toFixed(4) : null,
          net_amount: payload.netAmount !== undefined ? payload.netAmount.toFixed(2) : null,
          ex_date: payload.exDate ?? null,
          created_at: payload.executedAt,
        };

        const mapped = sbx11_mappersMod.mapOperationRow(row);
        const applied = sbx11_ledgerMod.appendOperation(ledger, mapped);
        if (!applied.ok) {
          return {
            ok: false,
            code: applied.code,
            reason: applied.reason,
            idempotencyKey: payload.idempotencyKey,
          };
        }
        derived = { ok: true, state: applied.state };
        ledger.push(mapped);
        staged.push(row);
        inserted.push({ id: newId, idempotencyKey: payload.idempotencyKey });
      }

      operationRows.push(...staged);
      return { ok: true, cash: derived.state.cash, inserted, duplicates };
    },
  };

  return store;
}

function sbx11_makeProviders(params: {
  quotes: Record<string, sbx11_YahooQuoteLike | Error>;
  charts?: Record<string, sbx11_YahooChartLike | Error>;
}) {
  const chartCalls: Array<{ symbol: string; from: string; to: string }> = [];
  const quoteProvider = sbx11_quotesMod.createYahooQuoteProvider(async (symbol) => {
    const entry = params.quotes[symbol];
    if (entry instanceof Error) throw entry;
    return entry ?? null;
  });
  const eventsProvider = sbx11_quotesMod.createYahooCorporateEventsProvider(
    async (symbol, window) => {
      chartCalls.push({ symbol, from: window.from, to: window.to });
      const entry = params.charts?.[symbol];
      if (entry instanceof Error) throw entry;
      return entry ?? { meta: { currency: 'EUR', symbol }, events: {}, quotes: [] };
    },
  );
  return { quoteProvider, eventsProvider, chartCalls };
}

describe('SBX-11 · Devengo al abrir: aportaciones, custodia y dividendos', () => {
  it('devenga varios meses y trimestres cerrados en orden cronológico real (aportaciones, dividendos en exDate y custodia) en un solo lote atómico e idempotente', async () => {
    const store = sbx11_createTestStore();
    const { quoteProvider, eventsProvider } = sbx11_makeProviders({
      quotes: {
        'VWRL.AS': {
          regularMarketPrice: 110,
          currency: 'EUR',
          regularMarketTime: '2026-10-20T09:00:00.000Z',
          marketState: 'REGULAR',
        },
        'VWCE.DE': {
          regularMarketPrice: 130,
          currency: 'EUR',
          regularMarketTime: '2026-10-20T09:00:00.000Z',
          marketState: 'REGULAR',
        },
      },
      charts: {
        'VWRL.AS': {
          meta: { currency: 'EUR', symbol: 'VWRL.AS' },
          events: {
            dividends: [
              // Anterior a la compra del 16 de enero: NO debe cobrarse
              { date: '2025-12-18T08:00:00.000Z', amount: 0.45 },
              // Tres dividendos trimestrales vencidos mientras estaba en cartera
              { date: '2026-03-26T08:00:00.000Z', amount: 0.5 },
              { date: '2026-06-25T08:00:00.000Z', amount: 0.55 },
              { date: '2026-09-24T08:00:00.000Z', amount: 0.6 },
              // Anunciado a futuro (> now): NO debe devengarse todavía
              { date: '2026-12-20T08:00:00.000Z', amount: 0.65 },
            ],
          },
        },
        // Aunque Yahoo devolviera un evento espurio en un ETF de acumulación, `isDistributing` lo descarta
        'VWCE.DE': {
          meta: { currency: 'EUR', symbol: 'VWCE.DE' },
          events: {
            dividends: [{ date: '2026-06-15T08:00:00.000Z', amount: 1.0 }],
          },
        },
      },
    });

    // 1. Alta el 15 de enero de 2026 en ING Plan Activo (5.000 € + 200 €/mes)
    const createRes = await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: {
          action: 'create',
          brokerId: 'ing_active',
          initialCapital: 5000,
          monthlyContribution: 200,
          creationKey: 'sbx11-crono',
        },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-01-15T10:00:00.000Z' },
    );
    assert.equal(createRes.status, 201);

    // 2. El 16 de enero compra 20 VWRL (dist, 2.000 € + 5 € comisión ING) y 10 VWCE (acc, 1.200 € + 4,20 € comisión ING)
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'VWRL', shares: 20, idempotencyKey: 'b-vwrl' },
      },
      {
        store,
        quotes: sbx11_quotesMod.createYahooQuoteProvider(async () => ({
          regularMarketPrice: 100,
          currency: 'EUR',
          regularMarketTime: '2026-01-16T11:00:00.000Z',
          marketState: 'REGULAR',
        })),
        events: eventsProvider,
        now: () => '2026-01-16T11:00:00.000Z',
      },
    );
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'VWCE', shares: 10, idempotencyKey: 'b-vwce' },
      },
      {
        store,
        quotes: sbx11_quotesMod.createYahooQuoteProvider(async () => ({
          regularMarketPrice: 120,
          currency: 'EUR',
          regularMarketTime: '2026-01-16T11:05:00.000Z',
          marketState: 'REGULAR',
        })),
        events: eventsProvider,
        now: () => '2026-01-16T11:05:00.000Z',
      },
    );

    const callsBeforeOpen = store.getAppendCalls();

    // 3. Cartera sin abrir durante 9 meses hasta el 20 de octubre de 2026 (Q1, Q2 y Q3 cerrados; Q4 en curso)
    const open1 = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-10-20T09:00:00.000Z' },
    );
    assert.equal(open1.status, 200);
    const body1 = open1.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    assert.ok(body1.portfolio);

    // Persistencia en un ÚNICO llamado atómico a `store.appendOperations`
    assert.equal(store.getAppendCalls() - callsBeforeOpen, 1);

    // 9 aportaciones (feb..oct) + 3 dividendos VWRL + 2 custodias (Q2 y Q3; en Q1 sí operó en ING Activo -> 0 €) = 14 operaciones nuevas
    assert.equal(body1.accrual.appliedCount, 14);
    assert.equal(body1.accrual.deferredCustody, 0);
    assert.deepEqual(body1.accrual.splitWarnings, []);

    const keys = body1.operations.map((op) => op.idempotencyKey);
    assert.deepEqual(keys, [
      'initial-deposit',
      'b-vwrl',
      'b-vwce',
      'contribution:2026-02',
      'contribution:2026-03',
      'dividend:VWRL|2026-03-26T08:00:00.000Z',
      'contribution:2026-04',
      'contribution:2026-05',
      'contribution:2026-06',
      'dividend:VWRL|2026-06-25T08:00:00.000Z',
      'custody:2026-Q2',
      'contribution:2026-07',
      'contribution:2026-08',
      'contribution:2026-09',
      'dividend:VWRL|2026-09-24T08:00:00.000Z',
      'custody:2026-Q3',
      'contribution:2026-10',
    ]);

    // Todas las operaciones están en orden cronológico real y llevan su fecha real de vencimiento
    for (let i = 1; i < body1.operations.length; i++) {
      assert.ok(
        Date.parse(body1.operations[i].executedAt) >=
          Date.parse(body1.operations[i - 1].executedAt),
      );
    }

    const q2Custody = body1.operations.find((op) => op.idempotencyKey === 'custody:2026-Q2')!;
    assert.equal(q2Custody.executedAt, '2026-06-30T23:59:59.999Z');
    assert.equal(q2Custody.amount, 9.68); // 2 ETFs * 4,84 € en ING Activo sin operar en Q2

    const q3Custody = body1.operations.find((op) => op.idempotencyKey === 'custody:2026-Q3')!;
    assert.equal(q3Custody.executedAt, '2026-09-30T23:59:59.999Z');
    assert.equal(q3Custody.amount, 9.68);

    const div1 = body1.operations.find(
      (op) => op.idempotencyKey === 'dividend:VWRL|2026-03-26T08:00:00.000Z',
    )!;
    assert.equal(div1.type, 'dividend');
    if (div1.type === 'dividend') {
      assert.equal(div1.executedAt, '2026-03-26T08:00:00.000Z'); // fechado en exDate
      assert.equal(div1.amount, 10); // 20 * 0,50 €
      assert.equal(div1.withholding, 0.19);
      assert.equal(div1.netAmount, 8.1);
    }

    // Cálculo exacto al céntimo del efectivo esperado:
    // Inicial tras compras: 5000 - 2005 - 1204,20 = 1790,80 €
    // + 9 aportaciones de 200 € = +1800,00 €
    // + 3 dividendos netos: 8,10 + round(11 * 0,81 = 8,91) + round(12 * 0,81 = 9,72) = +26,73 €
    // - 2 custodias: 9,68 * 2 = -19,36 €
    const expectedCash = sbx11_ledgerMod.roundEur(1790.8 + 1800 + 8.1 + 8.91 + 9.72 - 19.36);
    assert.equal(body1.state.cash, expectedCash);

    // 4. Idempotencia estricta: abrir por segunda vez seguida no escribe nada y da el mismo saldo al céntimo
    const callsBeforeSecondOpen = store.getAppendCalls();
    const open2 = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'get' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-10-20T09:00:05.000Z' },
    );
    assert.equal(open2.status, 200);
    const body2 = open2.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    assert.equal(body2.accrual.appliedCount, 0);
    assert.equal(store.getAppendCalls(), callsBeforeSecondOpen);
    assert.equal(body2.operations.length, body1.operations.length);
    assert.equal(body2.state.cash, body1.state.cash);
    assert.equal(body2.valuation.totalValue, body1.valuation.totalValue);
    assert.equal(body2.valuation.netValue, body1.valuation.netValue);
  });

  it('cobra custodia solo hasta el efectivo disponible (limitCustodyToCash) sin dejar saldo negativo y arrastra el resto al siguiente trimestre con dividendo o aportación', async () => {
    const store = sbx11_createTestStore();
    const charts: Record<string, sbx11_YahooChartLike> = {
      'VWRL.AS': {
        meta: { currency: 'EUR', symbol: 'VWRL.AS' },
        events: { dividends: [] },
      },
    };
    const { quoteProvider, eventsProvider } = sbx11_makeProviders({
      quotes: {
        'VWRL.AS': {
          regularMarketPrice: 100,
          currency: 'EUR',
          regularMarketTime: '2026-01-10T10:05:00.000Z',
          marketState: 'REGULAR',
        },
      },
      charts,
    });

    // Alta en `ing_inactive` (4,84 €/trimestre por ETF) con 1.002 € y 0 €/mes de aportación
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: {
          action: 'create',
          brokerId: 'ing_inactive',
          initialCapital: 1002,
          monthlyContribution: 0,
          creationKey: 'sbx11-custodia-parcial',
        },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-01-10T10:00:00.000Z' },
    );

    // Compra 10 VWRL a 99,70 € = 997,00 € + comisión ING (3 + 0,997 = 4,00 €) = 1.001,00 € -> queda 1,00 € en efectivo
    const buyRes = await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'VWRL', shares: 10, idempotencyKey: 'buy-vwrl-tight' },
      },
      {
        store,
        quotes: sbx11_quotesMod.createYahooQuoteProvider(async () => ({
          regularMarketPrice: 99.7,
          currency: 'EUR',
          regularMarketTime: '2026-01-10T10:05:00.000Z',
          marketState: 'REGULAR',
        })),
        events: eventsProvider,
        now: () => '2026-01-10T10:05:00.000Z',
      },
    );
    assert.equal(buyRes.status, 200);
    assert.equal((buyRes.body as sbx11_SandboxOrderResponseBody).state.cash, 1);

    // 1. Apertura en abril (Q1 cerrado): custodia Q1 = 4,84 €, pero solo hay 1,00 € -> cobra 1,00 € y aplaza 3,84 €
    const q2Open = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-04-15T10:00:00.000Z' },
    );
    assert.equal(q2Open.status, 200);
    const q2Body = q2Open.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    assert.equal(q2Body.accrual.appliedCount, 1);
    assert.equal(q2Body.state.cash, 0);
    assert.equal(q2Body.accrual.deferredCustody, 3.84);
    assert.ok(q2Body.accrual.warnings.some((w) => w.includes('3,84 €')));
    const cQ1 = q2Body.operations.find((op) => op.idempotencyKey === 'custody:2026-Q1')!;
    assert.equal(cQ1.amount, 1);
    assert.equal(cQ1.executedAt, '2026-03-31T23:59:59.999Z');

    // 2. Apertura en julio (Q2 cerrado sin nuevos ingresos, efectivo 0,00 €): no inserta custodia de 0 € y acumula 3,84 + 4,84 = 8,68 €
    const q3Open = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-07-10T10:00:00.000Z' },
    );
    assert.equal(q3Open.status, 200);
    const q3Body = q3Open.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    assert.equal(q3Body.accrual.appliedCount, 0);
    assert.equal(q3Body.state.cash, 0);
    assert.equal(q3Body.accrual.deferredCustody, 8.68);
    assert.equal(
      q3Body.operations.find((op) => op.idempotencyKey === 'custody:2026-Q2'),
      undefined,
    );

    // 3. En septiembre entra un dividendo de 2,00 €/participación (20,00 € brutos -> 16,20 € netos).
    //    Al abrir en octubre (Q3 cerrado), liquida la custodia de Q3 (4,84 €) + la aplazada de Q1 y Q2 (8,68 €) = 13,52 €.
    charts['VWRL.AS'] = {
      meta: { currency: 'EUR', symbol: 'VWRL.AS' },
      events: {
        dividends: [{ date: '2026-09-15T08:00:00.000Z', amount: 2.0 }],
      },
    };
    const q4Open = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-10-10T10:00:00.000Z' },
    );
    assert.equal(q4Open.status, 200);
    const q4Body = q4Open.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    assert.equal(q4Body.accrual.appliedCount, 2); // dividendo sep + custodia Q3 acumulada
    assert.equal(q4Body.accrual.deferredCustody, 0);
    const cQ3 = q4Body.operations.find((op) => op.idempotencyKey === 'custody:2026-Q3')!;
    assert.equal(cQ3.amount, 13.52);
    assert.equal(cQ3.executedAt, '2026-09-30T23:59:59.999Z');
    assert.equal(q4Body.state.cash, 2.68); // 16,20 - 13,52
  });

  it('detecta splits de Yahoo sin valorar mal en silencio, omite dividendos en divisa no EUR con aviso y devenga antes de vender', async () => {
    const store = sbx11_createTestStore();
    const quotesTable: Record<string, sbx11_YahooQuoteLike> = {
      'SXR8.DE': {
        regularMarketPrice: 500,
        currency: 'EUR',
        regularMarketTime: '2026-02-01T10:00:00.000Z',
        marketState: 'REGULAR',
      },
      'VWRL.AS': {
        regularMarketPrice: 100,
        currency: 'EUR',
        regularMarketTime: '2026-02-01T10:00:00.000Z',
        marketState: 'REGULAR',
      },
    };
    const chartsTable: Record<string, sbx11_YahooChartLike> = {
      'SXR8.DE': {
        meta: { currency: 'EUR', symbol: 'SXR8.DE' },
        events: {
          // Split 4:1 el 1 de mayo de 2026 (epoch Unix en segundos, como devuelve Yahoo con validateResult:false)
          splits: [
            {
              date: Math.floor(Date.parse('2026-05-01T08:00:00.000Z') / 1000),
              numerator: 4,
              denominator: 1,
              splitRatio: '4:1',
            },
          ],
        },
      },
      // Caso defensivo: Yahoo devuelve erróneamente USD en los eventos de VWRL -> se omite con warning sin inventar FX
      'VWRL.AS': {
        meta: { currency: 'USD', symbol: 'VWRL.AS' },
        events: {
          dividends: [{ date: '2026-03-20T08:00:00.000Z', amount: 0.8 }],
        },
      },
    };
    const { quoteProvider, eventsProvider } = sbx11_makeProviders({
      quotes: quotesTable,
      charts: chartsTable,
    });

    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: {
          action: 'create',
          brokerId: 'traderepublic',
          initialCapital: 10000,
          monthlyContribution: 0,
          creationKey: 'sbx11-split-fx',
        },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-02-01T10:00:00.000Z' },
    );

    // Compra lote 1 antes del split: 10 SXR8 a 500 € (5.000 € + 1 € comisión) y 10 VWRL a 100 € (1.000 € + 1 €)
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'SXR8', shares: 10, idempotencyKey: 'b-sxr8-pre' },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-02-01T10:05:00.000Z' },
    );
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'VWRL', shares: 10, idempotencyKey: 'b-vwrl-fx' },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-02-01T10:06:00.000Z' },
    );

    // Tras el split 4:1 del 1 de mayo, el precio de SXR8 pasa a 125 €; compra lote 2 post-split de 5 participaciones el 15 de mayo
    quotesTable['SXR8.DE'] = {
      regularMarketPrice: 125,
      currency: 'EUR',
      regularMarketTime: '2026-05-15T10:00:00.000Z',
      marketState: 'REGULAR',
    };
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'SXR8', shares: 5, idempotencyKey: 'b-sxr8-post' },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-05-15T10:00:00.000Z' },
    );

    // En junio SXR8 cotiza a 130 € post-split (lote 1: 10 * 4 = 40 equiv.; lote 2: 5 equiv. -> 45 * 130 = 5.850 €)
    quotesTable['SXR8.DE'] = {
      regularMarketPrice: 130,
      currency: 'EUR',
      regularMarketTime: '2026-06-10T10:00:00.000Z',
      marketState: 'REGULAR',
    };
    const juneState = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-06-10T10:00:00.000Z' },
    );
    assert.equal(juneState.status, 200);
    const juneBody = juneState.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;

    // 1. El dividendo en USD de VWRL se omitió sin tocar el efectivo y dejando warning explícito
    assert.equal(
      juneBody.operations.some((op) => op.type === 'dividend'),
      false,
    );
    assert.ok(juneBody.accrual.warnings.some((w) => w.includes('USD') && w.includes('VWRL')));

    // 2. El split 4:1 de SXR8 está marcado en `accrual.splitWarnings`, `valuation.splitWarnings` y `accrual.warnings`
    assert.equal(juneBody.accrual.splitWarnings?.length, 1);
    assert.equal(juneBody.valuation.splitWarnings.length, 1);
    const sw = juneBody.valuation.splitWarnings[0];
    assert.equal(sw.ticker, 'SXR8');
    assert.equal(sw.recordedShares, 15);
    assert.equal(sw.adjustedShares, 45);
    assert.equal(sw.factor, 3);
    assert.equal(sw.splits[0].splitRatio, '4:1');
    assert.ok(juneBody.accrual.warnings.some((w) => w.includes('Split 4:1') && w.includes('SXR8')));

    // Valoración ajustada: 45 * 130 € (SXR8) + 10 * 100 € (VWRL) = 5.850 + 1.000 = 6.850 € (nunca 15 * 130 + 1.000 = 2.950 €)
    assert.equal(juneBody.valuation.positionsValue, 6850);

    // 3. Cuando Yahoo corrige VWRL a EUR y el usuario lanza directamente `sell` de todo VWRL,
    //    `accrueOnOpen` registra antes el dividendo fechado en `exDate` y luego cierra la posición sin error.
    chartsTable['VWRL.AS'] = {
      meta: { currency: 'EUR', symbol: 'VWRL.AS' },
      events: {
        dividends: [{ date: '2026-03-20T08:00:00.000Z', amount: 0.8 }],
      },
    };
    const sellVwrl = await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'sell', ticker: 'VWRL', sellAll: true, idempotencyKey: 's-vwrl-after-ex' },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-06-12T10:00:00.000Z' },
    );
    assert.equal(sellVwrl.status, 200);
    const sellBody = sellVwrl.body as sbx11_SandboxOrderResponseBody;
    assert.equal(sellBody.accrual.appliedCount, 1);
    const accruedDiv = sellBody.operations.find((op) => op.type === 'dividend')!;
    assert.equal(accruedDiv.executedAt, '2026-03-20T08:00:00.000Z');
    assert.equal(accruedDiv.amount, 8); // 10 * 0,80 €
  });

  it('no devenga en carteras archivadas ni en modos de campaña (predicado shouldAccruePortfolio)', () => {
    const etf = sbx11_catalogMod.getSandboxEtf('VWRL')!;
    const usdCheck = sbx11_quotesMod.validateYahooCorporateEvents(etf, {
      meta: { currency: 'GBP' },
      events: { dividends: [{ date: '2026-03-01T00:00:00.000Z', amount: 0.5 }] },
    });
    assert.equal(usdCheck.ok, false);
    if (!usdCheck.ok) {
      assert.equal(usdCheck.code, 'invalid_currency');
    }

    assert.equal(
      sbx11_accrualEngine.shouldAccruePortfolio({ mode: 'sandbox', status: 'active' }),
      true,
    );
    assert.equal(
      sbx11_accrualEngine.shouldAccruePortfolio({ mode: 'sandbox', status: 'archived' }),
      false,
    );
    assert.equal(
      sbx11_accrualEngine.shouldAccruePortfolio({ mode: 'campaign_history', status: 'active' }),
      false,
    );
    assert.equal(
      sbx11_accrualEngine.shouldAccruePortfolio({ mode: 'campaign_live', status: 'active' }),
      false,
    );
  });

  it('calcula custodia porcentual de banca tradicional con cierres históricos y arrastra custodia aplazada en un único salto pluritrimestral', async () => {
    const store = sbx11_createTestStore();
    const { quoteProvider, eventsProvider } = sbx11_makeProviders({
      quotes: {
        'VWRL.AS': {
          regularMarketPrice: 125,
          currency: 'EUR',
          regularMarketTime: '2026-07-15T10:00:00.000Z',
          marketState: 'REGULAR',
        },
      },
      charts: {
        'VWRL.AS': {
          meta: { currency: 'EUR', symbol: 'VWRL.AS' },
          // A cierre de Q1 (31 mar) VWRL cierra a 110 € -> 200 * 110 = 22.000 € + 3 € efectivo = 22.003 €
          // Custodia Q1 = round(22003 * 0,002 / 4) = 11,00 € (solo hay 3,00 € -> cobra 3,00 € y aplaza 8,00 €).
          // En junio entra dividendo de 0,50 €/part. -> 100 € brutos -> 81,00 € netos.
          // A cierre de Q2 (30 jun) VWRL cierra a 120 € -> 200 * 120 = 24.000 € + 81 € efectivo = 24.081 €
          // Custodia Q2 = round(24081 * 0,002 / 4) = 12,04 € + 8,00 € aplazados de Q1 = 20,04 €.
          quotes: [
            { date: '2026-03-31T16:30:00.000Z', close: 110 },
            { date: '2026-06-30T16:30:00.000Z', close: 120 },
          ],
          events: {
            dividends: [{ date: '2026-06-15T08:00:00.000Z', amount: 0.5 }],
          },
        },
      },
    });

    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: {
          action: 'create',
          brokerId: 'traditional_bank',
          initialCapital: 20015,
          monthlyContribution: 0,
          creationKey: 'sbx11-trad-jump',
        },
      },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-01-10T10:00:00.000Z' },
    );

    // Compra 200 VWRL a 100 € = 20.000 € + 12 € comisión = 20.012 € -> quedan 3,00 € en efectivo
    await sbx11_serviceMod.handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-ana',
        query: {},
        body: { action: 'buy', ticker: 'VWRL', shares: 200, idempotencyKey: 'b-trad-200' },
      },
      {
        store,
        quotes: sbx11_quotesMod.createYahooQuoteProvider(async () => ({
          regularMarketPrice: 100,
          currency: 'EUR',
          regularMarketTime: '2026-01-10T10:05:00.000Z',
          marketState: 'REGULAR',
        })),
        events: eventsProvider,
        now: () => '2026-01-10T10:05:00.000Z',
      },
    );

    // Un único salto directo hasta el 15 de julio (Q1 y Q2 cerrados)
    const openJuly = await sbx11_serviceMod.handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'state' } },
      { store, quotes: quoteProvider, events: eventsProvider, now: () => '2026-07-15T10:00:00.000Z' },
    );
    assert.equal(openJuly.status, 200);
    const body = openJuly.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    assert.equal(body.accrual.appliedCount, 3); // custody Q1 (3 €) + dividend jun (81 € netos) + custody Q2 (20,04 €)
    assert.equal(body.accrual.deferredCustody, 0);

    const q1 = body.operations.find((op) => op.idempotencyKey === 'custody:2026-Q1')!;
    const q2 = body.operations.find((op) => op.idempotencyKey === 'custody:2026-Q2')!;
    assert.equal(q1.amount, 3);
    assert.equal(q2.amount, 20.04);
    assert.equal(body.state.cash, 60.96); // 81,00 - 20,04
  });
});

// ─── SBX-21 · API de la máquina del tiempo ────────────────────────────────────
import { describe as sbx21_describe, it as sbx21_it } from 'node:test';
import sbx21_assert from 'node:assert/strict';
import type {
  SandboxServiceDeps as sbx21_SandboxServiceDeps,
} from '../../api/_sandbox/service.ts';
import type {
  SandboxStore as sbx21_SandboxStore,
  PortfolioRecord as sbx21_PortfolioRecord,
  UpdatePortfolioInput as sbx21_UpdatePortfolioInput,
  CreatePortfolioRpcInput as sbx21_CreatePortfolioRpcInput,
  AppendOperationsRpcInput as sbx21_AppendOperationsRpcInput,
} from '../../api/_sandbox/store.ts';
import type {
  SandboxPortfolioRow as sbx21_SandboxPortfolioRow,
  SandboxOperationRow as sbx21_SandboxOperationRow,
} from '../../api/_sandbox/mappers.ts';
import type {
  CampaignAdvanceResponseBody as sbx21_CampaignAdvanceResponseBody,
  CampaignLevelsResponseBody as sbx21_CampaignLevelsResponseBody,
  CampaignOrderResponseBody as sbx21_CampaignOrderResponseBody,
  CampaignStartResponseBody as sbx21_CampaignStartResponseBody,
  CampaignStateSnapshot as sbx21_CampaignStateSnapshot,
} from '../../src/types/sandbox.ts';

const sbx21_serviceMod = await import('../../api/_sandbox/service.ts');
const sbx21_mappersMod = await import('../../api/_sandbox/mappers.ts');
const sbx21_quotesMod = await import('../../api/_sandbox/quotes.ts');
const sbx21_timeMachineMod = await import('../../api/_campaign/timeMachine.ts');
const sbx21_levelsMod = await import('../../api/_campaign/levels.ts');
const sbx21_ledgerMod = await import('../../src/engine/sandbox/ledger.ts');

function sbx21_createMemoryStore(tokens: Record<string, string>): {
  store: sbx21_SandboxStore;
  portfolios: Map<string, sbx21_SandboxPortfolioRow>;
  operations: sbx21_SandboxOperationRow[];
} {
  let seq = 1;
  const portfolios = new Map<string, sbx21_SandboxPortfolioRow>();
  const operations: sbx21_SandboxOperationRow[] = [];

  const cashOf = (portfolioId: string): number =>
    operations
      .filter((op) => op.portfolio_id === portfolioId)
      .reduce((sum, op) => {
        const amt = Number(op.amount);
        const fee = Number(op.fee);
        if (op.type === 'deposit') return sum + amt;
        if (op.type === 'buy') return sum - (amt + fee);
        if (op.type === 'sell') return sum + amt - fee;
        if (op.type === 'fee' || op.type === 'custody') return sum - amt;
        return sum + Number(op.net_amount ?? 0);
      }, 0);

  const sharesOf = (portfolioId: string, ticker: string): number =>
    operations
      .filter((op) => op.portfolio_id === portfolioId && op.ticker === ticker)
      .reduce((sum, op) => {
        const sh = Number(op.shares ?? 0);
        return op.type === 'buy' ? sum + sh : op.type === 'sell' ? sum - sh : sum;
      }, 0);

  const store: sbx21_SandboxStore = {
    async verifyAccessToken(token) {
      const userId = tokens[token];
      return userId ? { userId } : null;
    },

    async findActivePortfolio(userId, mode) {
      const matches = [...portfolios.values()]
        .filter((p) => p.user_id === userId && p.mode === mode && p.status === 'active')
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      return matches[0] ? sbx21_mappersMod.mapPortfolioRow(matches[0]) : null;
    },

    async listPortfolios(userId, mode): Promise<sbx21_PortfolioRecord[]> {
      return [...portfolios.values()]
        .filter((p) => p.user_id === userId && p.mode === mode)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map((r) => sbx21_mappersMod.mapPortfolioRow(r));
    },

    async findPortfolioById(userId, portfolioId) {
      const row = portfolios.get(portfolioId);
      if (!row || row.user_id !== userId) return null;
      return sbx21_mappersMod.mapPortfolioRow(row);
    },

    async findPortfolioByCreationKey(userId, creationKey) {
      const row = [...portfolios.values()].find(
        (p) => p.user_id === userId && p.creation_key === creationKey,
      );
      return row ? sbx21_mappersMod.mapPortfolioRow(row) : null;
    },

    async listOperations(userId, portfolioId) {
      const rows = operations.filter((op) => op.user_id === userId && op.portfolio_id === portfolioId);
      return sbx21_mappersMod.sortOperationRows(rows).map(sbx21_mappersMod.mapOperationRow);
    },

    async createPortfolio(input: sbx21_CreatePortfolioRpcInput) {
      const existing = [...portfolios.values()].find(
        (p) => p.user_id === input.userId && p.creation_key === input.creationKey,
      );
      if (existing) {
        return { ok: true, portfolioId: existing.id, created: false };
      }
      const id = `cmp-pf-${seq++}`;
      const now = new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toISOString();
      portfolios.set(id, {
        id,
        user_id: input.userId,
        mode: input.mode,
        broker_id: input.brokerId,
        initial_capital: input.initialCapital,
        monthly_contribution: input.monthlyContribution,
        level: input.level ?? null,
        simulated_month: input.simulatedMonth ?? null,
        status: 'active',
        stars: null,
        score_summary: null,
        finished_at: null,
        creation_key: input.creationKey,
        created_at: now,
        updated_at: now,
      });
      if (input.initialCapital > 0) {
        operations.push({
          id: `cmp-op-${seq++}`,
          portfolio_id: id,
          user_id: input.userId,
          type: 'deposit',
          executed_at: input.startedAt,
          idempotency_key: 'initial-deposit',
          ticker: null,
          shares: null,
          price: null,
          amount: input.initialCapital,
          fee: 0,
          withholding: null,
          net_amount: null,
          ex_date: null,
          created_at: now,
        });
      }
      return { ok: true, portfolioId: id, created: true };
    },

    async appendOperations(input: sbx21_AppendOperationsRpcInput) {
      const pf = portfolios.get(input.portfolioId);
      if (!pf || pf.user_id !== input.userId) {
        return { ok: false, code: 'portfolio_not_found', reason: 'La cartera no existe.', idempotencyKey: null };
      }
      if (pf.status !== 'active') {
        return { ok: false, code: 'portfolio_not_active', reason: 'La cartera está cerrada.', idempotencyKey: null };
      }

      const inserted: Array<{ id: string; idempotencyKey: string }> = [];
      const duplicates: string[] = [];
      const pendingRows: sbx21_SandboxOperationRow[] = [];

      for (const op of input.operations) {
        const rpc = sbx21_mappersMod.toRpcOperationPayload(op);
        if (rpc.ticker && rpc.ticker.length > 20) {
          return {
            ok: false,
            code: 'invalid_operation',
            reason: `Ticker demasiado largo para la BD (${rpc.ticker}).`,
            idempotencyKey: rpc.idempotencyKey,
          };
        }
        const dup =
          operations.some((r) => r.portfolio_id === input.portfolioId && r.idempotency_key === rpc.idempotencyKey) ||
          pendingRows.some((r) => r.idempotency_key === rpc.idempotencyKey);
        if (dup) {
          duplicates.push(rpc.idempotencyKey);
          continue;
        }
        const rowId = `cmp-op-${seq++}`;
        const rowCreated = new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toISOString();
        pendingRows.push({
          id: rowId,
          portfolio_id: input.portfolioId,
          user_id: input.userId,
          type: rpc.type,
          executed_at: rpc.executedAt,
          idempotency_key: rpc.idempotencyKey,
          ticker: rpc.ticker ?? null,
          shares: rpc.shares ?? null,
          price: rpc.price ?? null,
          amount: rpc.amount,
          fee: rpc.fee ?? 0,
          withholding: rpc.withholding ?? null,
          net_amount: rpc.netAmount ?? null,
          ex_date: rpc.exDate ?? null,
          created_at: rowCreated,
        });
        inserted.push({ id: rowId, idempotencyKey: rpc.idempotencyKey });
      }

      operations.push(...pendingRows);
      const finalCash = Math.round(cashOf(input.portfolioId) * 100) / 100;
      if (finalCash < -1e-9) {
        for (const row of pendingRows) {
          const idx = operations.indexOf(row);
          if (idx >= 0) operations.splice(idx, 1);
        }
        return {
          ok: false,
          code: 'insufficient_cash',
          reason: 'No hay efectivo suficiente.',
          idempotencyKey: null,
        };
      }
      for (const row of pendingRows) {
        if (row.type === 'sell' && row.ticker && sharesOf(input.portfolioId, row.ticker) < -1e-9) {
          for (const r of pendingRows) {
            const idx = operations.indexOf(r);
            if (idx >= 0) operations.splice(idx, 1);
          }
          return {
            ok: false,
            code: 'insufficient_shares',
            reason: 'No tienes tantas participaciones.',
            idempotencyKey: row.idempotency_key,
          };
        }
      }

      return { ok: true, cash: finalCash, inserted, duplicates };
    },

    async updatePortfolio(input: sbx21_UpdatePortfolioInput) {
      const pf = portfolios.get(input.portfolioId);
      if (!pf || pf.user_id !== input.userId) return null;
      if (input.simulatedMonth !== undefined) pf.simulated_month = input.simulatedMonth;
      if (input.status !== undefined) pf.status = input.status;
      if (input.stars !== undefined) pf.stars = input.stars;
      if (input.scoreSummary !== undefined) pf.score_summary = input.scoreSummary;
      if (input.finishedAt !== undefined) pf.finished_at = input.finishedAt;
      pf.updated_at = new Date(Date.UTC(2026, 11, 21, 10, 0, seq++)).toISOString();
      return sbx21_mappersMod.mapPortfolioRow(pf);
    },
  };

  return { store, portfolios, operations };
}

const sbx21_noopQuotes = sbx21_quotesMod.createYahooQuoteProvider(async () => null);

async function sbx21_callApi(
  store: sbx21_SandboxStore,
  method: 'GET' | 'POST',
  token: string,
  bodyOrQuery: Record<string, unknown>,
  depsExtra: Partial<sbx21_SandboxServiceDeps> = {},
) {
  const query: Record<string, string> = {};
  if (method === 'GET') {
    for (const [k, v] of Object.entries(bodyOrQuery)) {
      if (v !== undefined && v !== null) query[k] = String(v);
    }
  }
  return sbx21_serviceMod.handleSandboxRequest(
    {
      method,
      authorizationHeader: `Bearer ${token}`,
      query,
      body: method === 'POST' ? bodyOrQuery : undefined,
    },
    {
      store,
      quotes: sbx21_noopQuotes,
      now: () => '2026-12-21T12:00:00.000Z',
      ...depsExtra,
    },
  );
}

sbx21_describe('SBX-21 · API de la máquina del tiempo', () => {
  sbx21_it('lista niveles públicos, bloquea niveles cerrados (403 level_locked) y archiva partida previa al empezar otra', async () => {
    const { store, portfolios } = sbx21_createMemoryStore({ 'tok-lucia': 'user-lucia' });

    const levelsRes = await sbx21_callApi(store, 'GET', 'tok-lucia', { action: 'campaign_levels' });
    sbx21_assert.equal(levelsRes.status, 200);
    const levelsBody = levelsRes.body as sbx21_CampaignLevelsResponseBody;
    sbx21_assert.equal(levelsBody.levels.length, 5);
    sbx21_assert.equal(levelsBody.progress[0].unlocked, true);
    sbx21_assert.equal(levelsBody.progress[1].unlocked, false);
    sbx21_assert.equal(levelsBody.activePortfolioId, null);
    sbx21_assert.equal(levelsBody.activeGame, null);
    sbx21_assert.equal(levelsBody.totalStars.earned, 0);
    for (const lvl of levelsBody.levels) {
      sbx21_assert.equal('startMonth' in lvl, false);
      sbx21_assert.equal('endMonth' in lvl, false);
      sbx21_assert.equal('reveal' in lvl, false);
    }

    // Nivel 2 bloqueado de inicio
    const lockedRes = await sbx21_callApi(store, 'POST', 'tok-lucia', {
      action: 'campaign_start',
      levelId: 'nivel_2',
      creationKey: 'start-2011-locked',
    });
    sbx21_assert.equal(lockedRes.status, 403);
    sbx21_assert.equal((lockedRes.body as { code: string }).code, 'level_locked');

    // GET prohibido en campaign_start
    const getStart = await sbx21_callApi(store, 'GET', 'tok-lucia', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      creationKey: 'start-get',
    });
    sbx21_assert.equal(getStart.status, 405);

    // Inicia Nivel 1 (ignora importes arbitrarios, impone 10.000 € + 300 €/mes)
    const start1 = await sbx21_callApi(store, 'POST', 'tok-lucia', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      brokerId: 'myinvestor',
      initialCapital: 999999,
      monthlyContribution: 0,
      creationKey: 'run-2008-1',
    });
    sbx21_assert.equal(start1.status, 201);
    const start1Body = start1.body as sbx21_CampaignStartResponseBody;
    sbx21_assert.equal(start1Body.created, true);
    sbx21_assert.equal(start1Body.portfolio.initialCapital, 10_000);
    sbx21_assert.equal(start1Body.portfolio.monthlyContribution, 300);
    sbx21_assert.equal(start1Body.simulatedMonth, 1);
    sbx21_assert.equal(start1Body.state.cash, 10_000);

    // Idempotencia con misma creationKey
    const start1Dup = await sbx21_callApi(store, 'POST', 'tok-lucia', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      creationKey: 'run-2008-1',
    });
    sbx21_assert.equal(start1Dup.status, 200);
    sbx21_assert.equal((start1Dup.body as sbx21_CampaignStartResponseBody).created, false);
    sbx21_assert.equal((start1Dup.body as sbx21_CampaignStartResponseBody).portfolio.id, start1Body.portfolio.id);

    // Iniciar otra partida exige confirmar que se archiva la anterior
    const unconfirmed = await sbx21_callApi(store, 'POST', 'tok-lucia', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      creationKey: 'run-2008-2',
    });
    sbx21_assert.equal(unconfirmed.status, 409);
    sbx21_assert.equal((unconfirmed.body as { code: string }).code, 'active_portfolio_exists');
    sbx21_assert.equal(portfolios.get(start1Body.portfolio.id)?.status, 'active');

    const start2 = await sbx21_callApi(store, 'POST', 'tok-lucia', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      creationKey: 'run-2008-2',
      confirmArchive: true,
    });
    sbx21_assert.equal(start2.status, 201);
    const start2Body = start2.body as sbx21_CampaignStartResponseBody;
    sbx21_assert.notEqual(start2Body.portfolio.id, start1Body.portfolio.id);
    sbx21_assert.equal(portfolios.get(start1Body.portfolio.id)?.status, 'archived');
    sbx21_assert.equal(portfolios.get(start2Body.portfolio.id)?.status, 'active');

    // La partida archivada tampoco revela el secreto
    const archivedState = await sbx21_callApi(store, 'GET', 'tok-lucia', {
      action: 'campaign_state',
      portfolioId: start1Body.portfolio.id,
    });
    sbx21_assert.equal(archivedState.status, 200);
    sbx21_assert.equal((archivedState.body as sbx21_CampaignStateSnapshot).result, null);

    const levelsAfter = await sbx21_callApi(store, 'GET', 'tok-lucia', { action: 'campaign_levels' });
    const levelsAfterBody = levelsAfter.body as sbx21_CampaignLevelsResponseBody;
    sbx21_assert.equal(levelsAfterBody.activePortfolioId, start2Body.portfolio.id);
    sbx21_assert.equal(levelsAfterBody.activeGame?.simulatedMonth, 1);
  });

  sbx21_it('oculta estrictamente meses futuros, fechas reales y tickers reales mientras status === active y normaliza base 100', async () => {
    const { store } = sbx21_createMemoryStore({ 'tok-eva': 'user-eva' });
    const dataset = sbx21_timeMachineMod.loadCampaignSeriesDataset();
    const levelDef = sbx21_levelsMod.getCampaignHistoryLevel('nivel_1')!;
    const idxStart = dataset.meses.indexOf(levelDef.startMonth);

    const startRes = await sbx21_callApi(store, 'POST', 'tok-eva', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      creationKey: 'hide-check-1',
    });
    const body1 = startRes.body as sbx21_CampaignStartResponseBody;

    sbx21_assert.equal(body1.simulatedMonth, 1);
    sbx21_assert.equal(body1.monthLabel, 'Mes 1');
    sbx21_assert.equal(body1.priceHistory.length, 1);
    sbx21_assert.equal(body1.valuationHistory.length, 1);
    sbx21_assert.equal(body1.result, null);
    for (const asset of body1.assets) {
      sbx21_assert.equal(asset.currentPrice, 100);
      sbx21_assert.equal(asset.previousPrice, null);
      sbx21_assert.match(asset.ticker, /^CMP_/);
    }

    // Compra en Mes 1 y avance a Mes 4 (+3 meses)
    await sbx21_callApi(store, 'POST', 'tok-eva', {
      action: 'campaign_buy',
      portfolioId: body1.portfolio.id,
      ticker: 'CMP_GLOBAL_EQUITY',
      budget: 5000,
      idempotencyKey: 'buy-m1-eq',
    });
    const advRes = await sbx21_callApi(store, 'POST', 'tok-eva', {
      action: 'campaign_advance',
      portfolioId: body1.portfolio.id,
      months: 3,
    });
    sbx21_assert.equal(advRes.status, 200);
    const body4 = advRes.body as sbx21_CampaignAdvanceResponseBody;

    sbx21_assert.equal(body4.simulatedMonth, 4);
    sbx21_assert.equal(body4.priceHistory.length, 4);
    sbx21_assert.equal(body4.valuationHistory.length, 4);
    sbx21_assert.equal(body4.result, null);

    // Verifica fórmula round4(100 * raw[m] / raw[0]) en Mes 4
    const rawGlobal0 = dataset.series.global_equity.preciosEur[idxStart]!;
    const rawGlobal3 = dataset.series.global_equity.preciosEur[idxStart + 3]!;
    const expectedM4 = sbx21_ledgerMod.roundShares((100 * rawGlobal3) / rawGlobal0);
    sbx21_assert.equal(body4.priceHistory[3].prices.CMP_GLOBAL_EQUITY, expectedM4);

    // Ningún campo JSON en active contiene meses reales (2008-03..2009-12), tickers reales ni contexto histórico
    const serialized = JSON.stringify(body4);
    for (const forbidden of ['2008-03', '2008-04', '2008-05', '2008-06', '2009-12', 'ACWI', 'SPY', 'QQQ', 'AGG', 'GLD', 'XLP', 'BIL', 'Lehman', 'Crisis financiera']) {
      sbx21_assert.equal(serialized.includes(forbidden), false, `No debe filtrar ${forbidden} estando active`);
    }
    for (const op of body4.operations) {
      sbx21_assert.ok(op.executedAt.startsWith('2000-'), `Fecha sintética esperada, recibido ${op.executedAt}`);
    }
  });

  sbx21_it('prohíbe retroceder, valida órdenes y avanza 1 y 3 meses con aportaciones de 300 € sin duplicados ni efectivo negativo en custodia', async () => {
    const { store } = sbx21_createMemoryStore({ 'tok-marc': 'user-marc' });

    // Usa ing_inactive (4,84 € de custodia trimestral por ETF en cartera si hay posición abierta)
    const startRes = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      brokerId: 'ing_inactive',
      creationKey: 'adv-custody-1',
    });
    const pfId = (startRes.body as sbx21_CampaignStartResponseBody).portfolio.id;

    // Rechaza tickers reales
    const realTickerRes = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_buy',
      portfolioId: pfId,
      ticker: 'ACWI',
      budget: 1000,
      idempotencyKey: 'bad-real-ticker',
    });
    sbx21_assert.equal(realTickerRes.status, 400);
    sbx21_assert.equal((realTickerRes.body as { code: string }).code, 'unknown_ticker');

    // Prohibido retroceder o usar pasos distintos de 1 o 3
    for (const badMonths of [-1, 0, 2, 4, -3]) {
      const badAdv = await sbx21_callApi(store, 'POST', 'tok-marc', {
        action: 'campaign_advance',
        portfolioId: pfId,
        months: badMonths,
      });
      sbx21_assert.equal(badAdv.status, 400);
      sbx21_assert.equal((badAdv.body as { code: string }).code, 'invalid_advance');
    }

    // Prohibido finalizar antes del último mes
    const earlyFinish = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_advance',
      portfolioId: pfId,
      finish: true,
    });
    sbx21_assert.equal(earlyFinish.status, 400);

    // Mes 1: invierte casi todo el efectivo (deja pocos céntimos)
    const buyM1 = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_buy',
      portfolioId: pfId,
      assetClass: 'bonds',
      budget: 10_000,
      idempotencyKey: 'm1-bonds-all',
    });
    sbx21_assert.equal(buyM1.status, 200);
    // Reintento idempotente de compra
    const buyM1Dup = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_buy',
      portfolioId: pfId,
      ticker: 'CMP_BONDS',
      budget: 10_000,
      idempotencyKey: 'm1-bonds-all',
    });
    sbx21_assert.equal(buyM1Dup.status, 200);
    sbx21_assert.equal((buyM1Dup.body as sbx21_CampaignOrderResponseBody).duplicate, true);

    // Avanza +1 mes (Mes 1 -> Mes 2, +300 €) e invierte todo el ingreso
    const adv2 = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_advance',
      portfolioId: pfId,
      months: 1,
    });
    sbx21_assert.equal((adv2.body as sbx21_CampaignAdvanceResponseBody).simulatedMonth, 2);
    await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_buy',
      portfolioId: pfId,
      assetClass: 'bonds',
      budget: 300,
      idempotencyKey: 'm2-bonds-all',
    });

    // Avanza +1 mes (Mes 2 -> Mes 3, +300 €) e invierte todo el ingreso dejando < 4,84 € de efectivo
    await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_advance',
      portfolioId: pfId,
      months: 1,
    });
    const buyM3 = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_buy',
      portfolioId: pfId,
      assetClass: 'bonds',
      budget: 298,
      idempotencyKey: 'm3-bonds-all',
    });
    const cashBeforeQ1Close = (buyM3.body as sbx21_CampaignOrderResponseBody).state.cash;
    sbx21_assert.ok(
      cashBeforeQ1Close > 0 && cashBeforeQ1Close < 4.84,
      `Efectivo esperado en (0, 4,84), obtenido ${cashBeforeQ1Close}`,
    );

    // Avanza +3 meses (Mes 3 -> Mes 6): cierra 2000-Q1 con limitCustodyToCash y añade m4, m5, m6
    const adv6 = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_advance',
      portfolioId: pfId,
      months: 3,
    });
    sbx21_assert.equal(adv6.status, 200);
    const body6 = adv6.body as sbx21_CampaignAdvanceResponseBody;
    sbx21_assert.equal(body6.simulatedMonth, 6);

    const depositKeys = body6.operations.filter((op) => op.type === 'deposit').map((op) => op.idempotencyKey);
    sbx21_assert.deepEqual(depositKeys, [
      'initial-deposit',
      'campaign-deposit:m2',
      'campaign-deposit:m3',
      'campaign-deposit:m4',
      'campaign-deposit:m5',
      'campaign-deposit:m6',
    ]);
    sbx21_assert.equal(body6.state.totalDeposited, 11_500);
    sbx21_assert.ok(body6.state.cash >= 0);

    const q1Custody = body6.operations.find((op) => op.idempotencyKey === 'custody:2000-Q1');
    sbx21_assert.ok(q1Custody, 'Debe registrar la custodia de 2000-Q1');
    sbx21_assert.equal(q1Custody.amount, cashBeforeQ1Close);
    sbx21_assert.ok(body6.deferredCustody > 0, 'El resto impagado de custodia debe quedar aplazado');

    // Al avanzar +3 meses más (Mes 6 -> Mes 9), los 900 € de m4..m6 permiten cobrar Q2 + aplazado
    const adv9 = await sbx21_callApi(store, 'POST', 'tok-marc', {
      action: 'campaign_advance',
      portfolioId: pfId,
      months: 3,
    });
    const body9 = adv9.body as sbx21_CampaignAdvanceResponseBody;
    const q2Custody = body9.operations.find((op) => op.idempotencyKey === 'custody:2000-Q2');
    sbx21_assert.ok(q2Custody);
    sbx21_assert.equal(body9.deferredCustody, 0);
  });

  sbx21_it('cierra el nivel en totalMonths, calcula estrellas, revela periodo/instrumentos/hechos, desbloquea Nivel 2 y bloquea operaciones tras finished', async () => {
    const { store } = sbx21_createMemoryStore({ 'tok-nora': 'user-nora' });

    // Partida 1 (2008): compra oro en Mes 1 y bonos después -> baja caída y supera al plan automático -> 3 estrellas
    const startRes = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      brokerId: 'myinvestor',
      creationKey: 'win-2008-3stars',
    });
    const pfId = (startRes.body as sbx21_CampaignStartResponseBody).portfolio.id;

    await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_buy',
      portfolioId: pfId,
      ticker: 'CMP_GOLD',
      budget: 10_000,
      idempotencyKey: 'buy-gold-m1',
    });

    // Avanza de 3 en 3 hasta topar con Mes 22 (totalMonths = 22)
    for (let step = 0; step < 7; step++) {
      const r = await sbx21_callApi(store, 'POST', 'tok-nora', {
        action: 'campaign_advance',
        portfolioId: pfId,
        months: 3,
      });
      sbx21_assert.equal(r.status, 200);
    }

    const at22 = await sbx21_callApi(store, 'GET', 'tok-nora', {
      action: 'campaign_state',
      portfolioId: pfId,
    });
    const body22 = at22.body as sbx21_CampaignStateSnapshot;
    sbx21_assert.equal(body22.simulatedMonth, 22);
    sbx21_assert.equal(body22.canAdvance, false);
    sbx21_assert.equal(body22.canFinish, true);
    sbx21_assert.equal(body22.result, null);

    // Vende una pequeña parte de oro en el último mes para verificar hecho objetivo de venta
    const sellM22 = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_sell',
      portfolioId: pfId,
      ticker: 'CMP_GOLD',
      shares: 10,
      idempotencyKey: 'sell-gold-m22',
    });
    sbx21_assert.equal(sellM22.status, 200);

    // Finaliza la partida en Mes 22
    const finishRes = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_advance',
      portfolioId: pfId,
      finish: true,
    });
    sbx21_assert.equal(finishRes.status, 200);
    const finBody = finishRes.body as sbx21_CampaignAdvanceResponseBody;
    sbx21_assert.equal(finBody.finished, true);
    sbx21_assert.equal(finBody.portfolio.status, 'finished');
    sbx21_assert.equal(finBody.portfolio.stars, 3);
    sbx21_assert.ok(finBody.result);
    sbx21_assert.equal(finBody.result.score.stars, 3);
    sbx21_assert.equal(finBody.result.score.criteria.completed, true);
    sbx21_assert.equal(finBody.result.score.criteria.withinDrawdownLimit, true);
    sbx21_assert.equal(finBody.result.score.criteria.beatBenchmark, true);
    sbx21_assert.equal(finBody.result.reveal.startMonth, '2008-03');
    sbx21_assert.equal(finBody.result.reveal.endMonth, '2009-12');
    sbx21_assert.equal(finBody.result.reveal.historicalTitle, 'Crisis financiera global');
    sbx21_assert.ok(finBody.result.reveal.revealedInstruments.some((i) => i.proxyTicker === 'ACWI'));
    sbx21_assert.equal(finBody.result.comparisonSeries.length, 22);
    sbx21_assert.equal(finBody.result.tradeFacts.length, 2);
    sbx21_assert.equal(finBody.result.tradeFacts[0].type, 'buy');
    sbx21_assert.equal(finBody.result.tradeFacts[0].proxyTicker, 'GLD');
    sbx21_assert.equal(finBody.result.tradeFacts[1].type, 'sell');

    // Bloqueo tras finished: no admite nuevas compras, ventas ni avances
    const buyAfterFinish = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_buy',
      portfolioId: pfId,
      ticker: 'CMP_CASH',
      budget: 100,
      idempotencyKey: 'after-finish-buy',
    });
    sbx21_assert.equal(buyAfterFinish.status, 409);
    sbx21_assert.equal((buyAfterFinish.body as { code: string }).code, 'portfolio_not_active');

    const advAfterFinish = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_advance',
      portfolioId: pfId,
      months: 1,
    });
    sbx21_assert.equal(advAfterFinish.status, 409);

    // Verifica que Nivel 2 ('nivel_2') quedó desbloqueado y Nivel 3 ('nivel_3') sigue cerrado
    const levelsRes = await sbx21_callApi(store, 'GET', 'tok-nora', { action: 'campaign_levels' });
    const levelsBody = levelsRes.body as sbx21_CampaignLevelsResponseBody;
    sbx21_assert.equal(levelsBody.bestStars['nivel_1'], 3);
    sbx21_assert.equal(levelsBody.progress[1].levelId, 'nivel_2');
    sbx21_assert.equal(levelsBody.progress[1].unlocked, true);
    sbx21_assert.equal(levelsBody.progress[2].unlocked, false);

    // Partida 2 (Nivel 2 'nivel_2'): 100% Bolsa mundial -> supera la caída límite del 15% (~18%) -> 1 estrella
    const start2 = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_start',
      levelId: 'nivel_2',
      brokerId: 'myinvestor',
      creationKey: 'run-2011-1star',
    });
    sbx21_assert.equal(start2.status, 201);
    const pf2Id = (start2.body as sbx21_CampaignStartResponseBody).portfolio.id;
    await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_buy',
      portfolioId: pf2Id,
      ticker: 'CMP_GLOBAL_EQUITY',
      budget: 10_000,
      idempotencyKey: 'eq-2011-m1',
    });
    await sbx28_advanceTo(
      store,
      'tok-nora',
      pf2Id,
      (start2.body as sbx21_CampaignStartResponseBody).totalMonths,
    );
    // En el último mes, avanzar se rechaza: solo `finish: true` cierra la partida.
    const pastEnd = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_advance',
      portfolioId: pf2Id,
      months: 1,
    });
    sbx21_assert.equal(pastEnd.status, 400);
    sbx21_assert.equal((pastEnd.body as { code: string }).code, 'invalid_advance');

    const fin2 = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_advance',
      portfolioId: pf2Id,
      finish: true,
    });
    sbx21_assert.equal(fin2.status, 200);
    const fin2Body = fin2.body as sbx21_CampaignAdvanceResponseBody;
    sbx21_assert.equal(fin2Body.finished, true);
    sbx21_assert.equal(fin2Body.result?.score.stars, 1);
    sbx21_assert.equal(fin2Body.result?.score.criteria.withinDrawdownLimit, false);

    // Partida 3 (Nivel 3 'nivel_3' ya desbloqueado): mantener 100% efectivo -> caída 0 <= 16% pero inferior al plan automático -> 2 estrellas
    const start3 = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_start',
      levelId: 'nivel_3',
      brokerId: 'myinvestor',
      creationKey: 'run-2013-2stars',
    });
    sbx21_assert.equal(start3.status, 201);
    const pf3Id = (start3.body as sbx21_CampaignStartResponseBody).portfolio.id;
    await sbx28_advanceTo(
      store,
      'tok-nora',
      pf3Id,
      (start3.body as sbx21_CampaignStartResponseBody).totalMonths,
    );
    const fin3 = await sbx21_callApi(store, 'POST', 'tok-nora', {
      action: 'campaign_advance',
      portfolioId: pf3Id,
      finish: true,
    });
    sbx21_assert.equal(fin3.status, 200);
    const fin3Body = fin3.body as sbx21_CampaignAdvanceResponseBody;
    sbx21_assert.equal(fin3Body.finished, true);
    sbx21_assert.equal(fin3Body.result?.score.stars, 2);
    sbx21_assert.equal(fin3Body.result?.score.criteria.withinDrawdownLimit, true);
    sbx21_assert.equal(fin3Body.result?.score.criteria.beatBenchmark, false);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// SBX-16 · Gráfica: tu cartera frente al plan automático
// ═════════════════════════════════════════════════════════════════════════════
import * as sbx16_assert from 'node:assert/strict';
import { describe as sbx16_describe, it as sbx16_it } from 'node:test';
import type {
  SandboxComparisonResponseBody as sbx16_SandboxComparisonResponseBody,
  SandboxOrderResponseBody as sbx16_SandboxOrderResponseBody,
  SandboxServiceDeps as sbx16_SandboxServiceDeps,
  SandboxStateResponseBody as sbx16_SandboxStateResponseBody,
} from '../../api/_sandbox/service.ts';
import type { SandboxDailyHistoryProvider as sbx16_SandboxDailyHistoryProvider } from '../../api/_sandbox/history.ts';
import type { SandboxQuoteProvider as sbx16_SandboxQuoteProvider } from '../../api/_sandbox/quotes.ts';
import type {
  AppendOperationsRpcInput as sbx16_AppendOperationsRpcInput,
  CreatePortfolioRpcInput as sbx16_CreatePortfolioRpcInput,
  PortfolioRecord as sbx16_PortfolioRecord,
  SandboxStore as sbx16_SandboxStore,
} from '../../api/_sandbox/store.ts';
import type {
  IsoDateTime as sbx16_IsoDateTime,
  LedgerOperation as sbx16_LedgerOperation,
  PortfolioMode as sbx16_PortfolioMode,
} from '../../src/types/sandbox.ts';

const { handleSandboxRequest: sbx16_handleSandboxRequest } = await import('../../api/_sandbox/service.ts');
const { sortOperationsChronologically: sbx16_sortOps } = await import('../../src/engine/sandbox/accrual.ts');
const { roundEur: sbx16_roundEur } = await import('../../src/engine/sandbox/ledger.ts');

function sbx16_createMemoryStore(tokens: Record<string, string>): sbx16_SandboxStore {
  const portfolios = new Map<string, sbx16_PortfolioRecord>();
  const opsByPortfolio = new Map<string, sbx16_LedgerOperation[]>();
  let seq = 1;

  return {
    async verifyAccessToken(token: string) {
      const userId = tokens[token];
      return userId ? { userId } : null;
    },
    async findActivePortfolio(userId: string, mode: sbx16_PortfolioMode) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === userId && rec.portfolio.mode === mode && rec.portfolio.status === 'active') {
          return rec;
        }
      }
      return null;
    },
    async listPortfolios(userId: string, mode: sbx16_PortfolioMode) {
      return [...portfolios.values()].filter(
        (rec) => rec.portfolio.userId === userId && rec.portfolio.mode === mode,
      );
    },
    async findPortfolioById(userId: string, portfolioId: string) {
      const rec = portfolios.get(portfolioId);
      return rec && rec.portfolio.userId === userId ? rec : null;
    },
    async findPortfolioByCreationKey(userId: string, creationKey: string) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === userId && rec.creationKey === creationKey) return rec;
      }
      return null;
    },
    async listOperations(userId: string, portfolioId: string) {
      const rec = portfolios.get(portfolioId);
      if (!rec || rec.portfolio.userId !== userId) return [];
      return sbx16_sortOps(opsByPortfolio.get(portfolioId) ?? []);
    },
    async createPortfolio(input: sbx16_CreatePortfolioRpcInput) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === input.userId && rec.creationKey === input.creationKey) {
          return { ok: true as const, portfolioId: rec.portfolio.id, created: false };
        }
      }
      const portfolioId = `sbx16-pf-${seq++}`;
      portfolios.set(portfolioId, {
        creationKey: input.creationKey,
        portfolio: {
          id: portfolioId,
          userId: input.userId,
          mode: input.mode,
          brokerId: input.brokerId,
          initialCapital: input.initialCapital,
          monthlyContribution: input.monthlyContribution,
          level: input.level ?? null,
          simulatedMonth: input.simulatedMonth ?? null,
          status: 'active',
          createdAt: input.startedAt,
        },
      });
      opsByPortfolio.set(portfolioId, [
        {
          id: `sbx16-op-${seq++}`,
          portfolioId,
          executedAt: input.startedAt,
          idempotencyKey: 'initial-deposit',
          type: 'deposit',
          amount: input.initialCapital,
        },
      ]);
      return { ok: true as const, portfolioId, created: true };
    },
    async appendOperations(input: sbx16_AppendOperationsRpcInput) {
      const rec = portfolios.get(input.portfolioId);
      if (!rec || rec.portfolio.userId !== input.userId) {
        return { ok: false as const, code: 'portfolio_not_found', reason: 'Cartera no encontrada.' };
      }
      const list = opsByPortfolio.get(input.portfolioId) ?? [];
      const inserted: Array<{ id: string; idempotencyKey: string }> = [];
      const duplicates: string[] = [];
      for (const op of input.operations) {
        if (list.some((existing) => existing.idempotencyKey === op.idempotencyKey)) {
          duplicates.push(op.idempotencyKey);
          continue;
        }
        const id = `sbx16-op-${seq++}`;
        list.push({ ...op, id, portfolioId: input.portfolioId } as sbx16_LedgerOperation);
        inserted.push({ id, idempotencyKey: op.idempotencyKey });
      }
      opsByPortfolio.set(input.portfolioId, list);
      return { ok: true as const, cash: 0, inserted, duplicates };
    },
  };
}

function sbx16_createMockQuotes(pricesByTicker: Record<string, number>): sbx16_SandboxQuoteProvider {
  return {
    async getQuote(ticker: string, nowIso: sbx16_IsoDateTime = '2026-01-05T10:00:00.000Z') {
      const clean = ticker.trim().toUpperCase();
      const price = pricesByTicker[clean];
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
        return {
          ok: false as const,
          code: 'price_unavailable' as const,
          status: 502 as const,
          reason: `Sin cotización para ${clean}`,
        };
      }
      return {
        ok: true as const,
        quote: {
          ticker: clean,
          yahooSymbol: `${clean}.DE`,
          price,
          currency: 'EUR' as const,
          priceAsOf: nowIso,
          marketState: 'CLOSED',
          isMarketOpen: false,
          exchange: 'Xetra',
        },
      };
    },
  };
}

function sbx16_createMockHistory(
  seriesByTicker: Record<string, Array<{ date: string; price: number }>>,
): sbx16_SandboxDailyHistoryProvider {
  return {
    async getDailyCloses(ticker: string) {
      const clean = ticker.trim().toUpperCase();
      const closes = seriesByTicker[clean];
      if (!closes) {
        return {
          ok: false as const,
          code: 'history_unavailable' as const,
          reason: `Sin histórico diario para ${clean}`,
        };
      }
      return {
        ok: true as const,
        ticker: clean,
        yahooSymbol: `${clean}.DE`,
        currency: 'EUR' as const,
        closes,
      };
    },
  };
}

sbx16_describe('SBX-16 · Gráfica: tu cartera frente al plan automático', () => {
  sbx16_it('exige autenticación Bearer y devuelve 404 si el usuario no tiene cartera activa', async () => {
    const store = sbx16_createMemoryStore({ 'tok-ana': 'user-ana' });
    const deps: sbx16_SandboxServiceDeps = {
      store,
      quotes: sbx16_createMockQuotes({ VWCE: 120 }),
      history: sbx16_createMockHistory({ VWCE: [] }),
      now: () => '2026-12-22T10:00:00.000Z',
    };

    const unauth = await sbx16_handleSandboxRequest(
      { method: 'GET', query: { action: 'comparison' } },
      deps,
    );
    sbx16_assert.equal(unauth.status, 401);
    sbx16_assert.equal(unauth.body.ok, false);

    const noPortfolio = await sbx16_handleSandboxRequest(
      { method: 'GET', authorizationHeader: 'Bearer tok-ana', query: { action: 'comparison' } },
      deps,
    );
    sbx16_assert.equal(noPortfolio.status, 404);
    sbx16_assert.equal(noPortfolio.body.ok, false);

    const badMethod = await sbx16_handleSandboxRequest(
      { method: 'DELETE', authorizationHeader: 'Bearer tok-ana', query: { action: 'comparison' } },
      deps,
    );
    sbx16_assert.equal(badMethod.status, 405);
  });

  sbx16_it('equivale exactamente a 0,00 € cuando el usuario replica pasivamente VWCE en las mismas fechas de ingreso', async () => {
    const store = sbx16_createMemoryStore({ 'tok-pau': 'user-pau' });
    let clock = '2026-01-05T10:00:00.000Z';
    const livePrices: Record<string, number> = { VWCE: 120 };
    const vwceHistory = [
      { date: '2026-01-02T16:30:00.000Z', price: 119.5 },
      { date: '2026-01-05T16:30:00.000Z', price: 120 },
      { date: '2026-01-12T16:30:00.000Z', price: 122.4 },
      { date: '2026-01-19T16:30:00.000Z', price: 118.8 },
      { date: '2026-02-02T16:30:00.000Z', price: 123.5 },
      { date: '2026-02-05T16:30:00.000Z', price: 125 },
      { date: '2026-02-10T16:30:00.000Z', price: 127.6 },
    ];

    const makeDeps = (): sbx16_SandboxServiceDeps => ({
      store,
      quotes: sbx16_createMockQuotes(livePrices),
      history: sbx16_createMockHistory({ VWCE: vwceHistory }),
      now: () => clock,
    });

    // 1. Alta de cartera en MyInvestor con 1.000 € iniciales + 300 €/mes el 5 de enero
    const created = await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-pau',
        query: {},
        body: {
          action: 'create',
          brokerId: 'myinvestor',
          initialCapital: 1000,
          monthlyContribution: 300,
          creationKey: 'sbx16-eq-1',
        },
      },
      makeDeps(),
    );
    sbx16_assert.equal(created.status, 201);

    // 2. Compra pasiva inicial en VWCE usando todo el efectivo (1.000 €) a 120,00 €
    clock = '2026-01-05T10:05:00.000Z';
    const buy1 = await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-pau',
        query: {},
        body: {
          action: 'buy',
          ticker: 'VWCE',
          budget: 1000,
          idempotencyKey: 'sbx16-buy-1',
        },
      },
      makeDeps(),
    );
    sbx16_assert.equal(buy1.status, 200);
    const cashAfterBuy1 = (buy1.body as sbx16_SandboxOrderResponseBody).state.cash;

    // 3. Llega el 5 de febrero: el devengo abona 300 € y el usuario invierte todo el efectivo disponible en VWCE a 125,00 €
    clock = '2026-02-05T10:00:00.000Z';
    livePrices.VWCE = 125;
    const febState = await sbx16_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-pau',
        query: { action: 'state' },
      },
      makeDeps(),
    );
    sbx16_assert.equal(febState.status, 200);
    const cashFeb = (febState.body as sbx16_SandboxStateResponseBody & { state: { cash: number } }).state.cash;
    sbx16_assert.equal(cashFeb, sbx16_roundEur(300 + cashAfterBuy1));

    clock = '2026-02-05T10:05:00.000Z';
    const buy2 = await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-pau',
        query: {},
        body: {
          action: 'buy',
          ticker: 'VWCE',
          budget: cashFeb,
          idempotencyKey: 'sbx16-buy-2',
        },
      },
      makeDeps(),
    );
    sbx16_assert.equal(buy2.status, 200);

    // 4. Consulta de la serie comparada el 10 de febrero
    clock = '2026-02-10T18:00:00.000Z';
    livePrices.VWCE = 127.6;
    const cmpRes = await sbx16_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-pau',
        query: { action: 'comparison' },
      },
      makeDeps(),
    );
    sbx16_assert.equal(cmpRes.status, 200);
    const cmpBody = cmpRes.body as sbx16_SandboxComparisonResponseBody;
    sbx16_assert.equal(cmpBody.ok, true);
    sbx16_assert.equal(cmpBody.points.length, 37); // 5 ene .. 10 feb inclusive
    sbx16_assert.equal(cmpBody.points[0].date, '2026-01-05');
    sbx16_assert.equal(cmpBody.points[cmpBody.points.length - 1].date, '2026-02-10');

    for (const pt of cmpBody.points) {
      sbx16_assert.equal(pt.portfolioValue, pt.benchmarkValue);
    }
    sbx16_assert.equal(cmpBody.summary.totalDeposited, 1300);
    sbx16_assert.equal(cmpBody.summary.differenceEur, 0);
    sbx16_assert.equal(cmpBody.summary.differencePct, 0);
    sbx16_assert.equal(cmpBody.summary.hasMissingPrices, false);
    sbx16_assert.ok(Math.abs(cmpBody.summary.portfolioTwr - cmpBody.summary.benchmarkTwr) < 1e-9);
    sbx16_assert.ok(
      Math.abs(cmpBody.summary.portfolioMaxDrawdown - cmpBody.summary.benchmarkMaxDrawdown) < 1e-9,
    );
  });

  sbx16_it('reconstruye la serie diaria multi-ETF con TWR, caída máxima y alias action=history', async () => {
    const store = sbx16_createMemoryStore({ 'tok-lucia': 'user-lucia' });
    let clock = '2026-01-05T09:00:00.000Z';
    const livePrices: Record<string, number> = { SXR8: 500, SGLD: 200, VWCE: 120 };
    const historyData = {
      VWCE: [
        { date: '2026-01-05T16:30:00.000Z', price: 120 },
        { date: '2026-01-15T16:30:00.000Z', price: 118 },
        { date: '2026-02-05T16:30:00.000Z', price: 122 },
        { date: '2026-02-10T16:30:00.000Z', price: 124 },
      ],
      SXR8: [
        { date: '2026-01-05T16:30:00.000Z', price: 500 },
        { date: '2026-01-15T16:30:00.000Z', price: 450 }, // -10 % caída intermedia
        { date: '2026-01-20T16:30:00.000Z', price: 480 },
        { date: '2026-02-05T16:30:00.000Z', price: 515 },
        { date: '2026-02-10T16:30:00.000Z', price: 530 },
      ],
      SGLD: [
        { date: '2026-02-06T16:30:00.000Z', price: 200 },
        { date: '2026-02-10T16:30:00.000Z', price: 210 },
      ],
    };

    const makeDeps = (): sbx16_SandboxServiceDeps => ({
      store,
      quotes: sbx16_createMockQuotes(livePrices),
      history: sbx16_createMockHistory(historyData),
      now: () => clock,
    });

    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-lucia',
        query: {},
        body: {
          action: 'create',
          brokerId: 'traderepublic',
          initialCapital: 2000,
          monthlyContribution: 500,
          creationKey: 'sbx16-multi-1',
        },
      },
      makeDeps(),
    );

    clock = '2026-01-05T09:10:00.000Z';
    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-lucia',
        query: {},
        body: { action: 'buy', ticker: 'SXR8', budget: 1900, idempotencyKey: 'sbx16-m-b1' },
      },
      makeDeps(),
    );

    // Venta parcial de 1 participación de SXR8 el 20 de enero
    clock = '2026-01-20T12:00:00.000Z';
    livePrices.SXR8 = 480;
    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-lucia',
        query: {},
        body: { action: 'sell', ticker: 'SXR8', shares: 1, idempotencyKey: 'sbx16-m-s1' },
      },
      makeDeps(),
    );

    // Compra de SGLD el 6 de febrero tras devengarse los 500 € del 5 de febrero
    clock = '2026-02-06T11:00:00.000Z';
    livePrices.SGLD = 200;
    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-lucia',
        query: {},
        body: { action: 'buy', ticker: 'SGLD', budget: 600, idempotencyKey: 'sbx16-m-b2' },
      },
      makeDeps(),
    );

    clock = '2026-02-10T18:00:00.000Z';
    const res = await sbx16_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-lucia',
        query: { action: 'history' },
      },
      makeDeps(),
    );
    sbx16_assert.equal(res.status, 200);
    const body = res.body as sbx16_SandboxComparisonResponseBody;

    sbx16_assert.equal(body.points.length, 37);
    const feb4 = body.points.find((p) => p.date === '2026-02-04');
    const feb5 = body.points.find((p) => p.date === '2026-02-05');
    sbx16_assert.equal(feb4?.totalDeposited, 2000);
    sbx16_assert.equal(feb5?.totalDeposited, 2500);
    sbx16_assert.equal(body.summary.totalDeposited, 2500);
    sbx16_assert.equal(
      body.summary.differenceEur,
      sbx16_roundEur(body.summary.portfolioValue - body.summary.benchmarkValue),
    );
    sbx16_assert.ok(body.summary.portfolioMaxDrawdown > 0.08);
    sbx16_assert.equal(body.summary.hasMissingPrices, false);
  });

  sbx16_it('maneja con elegancia una cartera recién creada hoy (1 punto) y señaliza precios faltantes sin fallar', async () => {
    const store = sbx16_createMemoryStore({ 'tok-new': 'user-new', 'tok-miss': 'user-miss' });
    const nowToday = '2026-12-22T11:00:00.000Z';

    // Caso A: cartera creada hoy, sin compras todavía e histórico diario vacío (usa quote en vivo para VWCE)
    const depsToday: sbx16_SandboxServiceDeps = {
      store,
      quotes: sbx16_createMockQuotes({ VWCE: 130 }),
      history: sbx16_createMockHistory({ VWCE: [] }),
      now: () => nowToday,
    };

    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-new',
        query: {},
        body: {
          action: 'create',
          brokerId: 'myinvestor',
          initialCapital: 10000,
          monthlyContribution: 300,
          creationKey: 'sbx16-today-1',
        },
      },
      depsToday,
    );

    const todayCmp = await sbx16_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-new',
        query: { action: 'comparison' },
      },
      depsToday,
    );
    sbx16_assert.equal(todayCmp.status, 200);
    const todayBody = todayCmp.body as sbx16_SandboxComparisonResponseBody;
    sbx16_assert.equal(todayBody.points.length, 1);
    sbx16_assert.equal(todayBody.points[0].date, '2026-12-22');
    sbx16_assert.equal(todayBody.points[0].portfolioValue, 10000);
    sbx16_assert.equal(todayBody.points[0].totalDeposited, 10000);
    sbx16_assert.ok(todayBody.points[0].benchmarkValue < 10000); // comisión de compra en MyInvestor
    sbx16_assert.equal(todayBody.summary.portfolioTwr, 0);
    sbx16_assert.equal(todayBody.summary.portfolioMaxDrawdown, 0);
    sbx16_assert.equal(todayBody.summary.hasMissingPrices, false);

    // Caso B: posición abierta cuyo histórico diario y cotización final fallan -> valora a coste y marca hasMissingPrices
    let missClock = '2026-12-20T10:00:00.000Z';
    const depsBuy: sbx16_SandboxServiceDeps = {
      store,
      quotes: sbx16_createMockQuotes({ SXR8: 500, VWCE: 130 }),
      history: sbx16_createMockHistory({ VWCE: [{ date: '2026-12-20T16:30:00.000Z', price: 130 }] }),
      now: () => missClock,
    };

    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-miss',
        query: {},
        body: {
          action: 'create',
          brokerId: 'traderepublic',
          initialCapital: 1000,
          monthlyContribution: 0,
          creationKey: 'sbx16-miss-1',
        },
      },
      depsBuy,
    );

    await sbx16_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-miss',
        query: {},
        body: { action: 'buy', ticker: 'SXR8', budget: 900, idempotencyKey: 'sbx16-miss-buy' },
      },
      depsBuy,
    );

    missClock = '2026-12-22T10:00:00.000Z';
    const missCmp = await sbx16_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-miss',
        query: { action: 'comparison' },
      },
      {
        store,
        quotes: sbx16_createMockQuotes({ VWCE: 132 }), // SXR8 sin quote
        history: sbx16_createMockHistory({
          VWCE: [
            { date: '2026-12-20T16:30:00.000Z', price: 130 },
            { date: '2026-12-22T16:30:00.000Z', price: 132 },
          ],
          // SXR8 ausente en histórico
        }),
        now: () => missClock,
      },
    );
    sbx16_assert.equal(missCmp.status, 200);
    const missBody = missCmp.body as sbx16_SandboxComparisonResponseBody;
    sbx16_assert.equal(missBody.points.length, 3);
    sbx16_assert.equal(missBody.summary.hasMissingPrices, true);
  });
});

// ─── SBX-17 · Reiniciar la cartera del sandbox (archivar sin borrar) ─────────
import { describe as sbx17_describe, it as sbx17_it } from 'node:test';
import sbx17_assert from 'node:assert/strict';
import type {
  SandboxResetResponseBody as sbx17_SandboxResetResponseBody,
  SandboxServiceDeps as sbx17_SandboxServiceDeps,
  SandboxStateResponseBody as sbx17_SandboxStateResponseBody,
} from '../../api/_sandbox/service.ts';
import type {
  PortfolioRecord as sbx17_PortfolioRecord,
  SandboxStore as sbx17_SandboxStore,
} from '../../api/_sandbox/store.ts';
import type { SandboxQuoteProvider as sbx17_SandboxQuoteProvider } from '../../api/_sandbox/quotes.ts';
import type { LedgerOperation as sbx17_LedgerOperation } from '../../src/types/sandbox.ts';

const { handleSandboxRequest: sbx17_handleSandboxRequest } = await import(
  '../../api/_sandbox/service.ts'
);
const { deriveLedgerState: sbx17_deriveLedgerState } = await import(
  '../../src/engine/sandbox/ledger.ts'
);

function sbx17_createMemoryStore(tokens: Record<string, string>) {
  const portfolios = new Map<string, sbx17_PortfolioRecord>();
  const operations = new Map<string, sbx17_LedgerOperation[]>();
  let portfolioSeq = 1;
  let opSeq = 1;

  const store: sbx17_SandboxStore = {
    async verifyAccessToken(token) {
      const userId = tokens[token];
      return userId ? { userId } : null;
    },
    async findActivePortfolio(userId, mode) {
      for (const record of portfolios.values()) {
        if (
          record.portfolio.userId === userId &&
          record.portfolio.mode === mode &&
          record.portfolio.status === 'active'
        ) {
          return record;
        }
      }
      return null;
    },
    async listPortfolios(userId, mode) {
      return Array.from(portfolios.values()).filter(
        (r) => r.portfolio.userId === userId && r.portfolio.mode === mode,
      );
    },
    async findPortfolioById(userId, portfolioId) {
      const rec = portfolios.get(portfolioId);
      return rec && rec.portfolio.userId === userId ? rec : null;
    },
    async findPortfolioByCreationKey(userId, creationKey) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === userId && rec.creationKey === creationKey) {
          return rec;
        }
      }
      return null;
    },
    async listOperations(userId, portfolioId) {
      const rec = portfolios.get(portfolioId);
      if (!rec || rec.portfolio.userId !== userId) return [];
      return [...(operations.get(portfolioId) ?? [])];
    },
    async createPortfolio(input) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === input.userId && rec.creationKey === input.creationKey) {
          return { ok: true, portfolioId: rec.portfolio.id, created: false };
        }
      }
      const id = `sbx17-pf-${portfolioSeq++}`;
      const record: sbx17_PortfolioRecord = {
        creationKey: input.creationKey,
        portfolio: {
          id,
          userId: input.userId,
          mode: input.mode,
          brokerId: input.brokerId,
          initialCapital: input.initialCapital,
          monthlyContribution: input.monthlyContribution,
          level: input.level ?? null,
          simulatedMonth: input.simulatedMonth ?? null,
          status: 'active',
          createdAt: input.startedAt,
        },
      };
      portfolios.set(id, record);
      operations.set(id, [
        {
          id: `sbx17-op-${opSeq++}`,
          portfolioId: id,
          type: 'deposit',
          executedAt: input.startedAt,
          idempotencyKey: 'initial-deposit',
          amount: input.initialCapital,
        },
      ]);
      return { ok: true, portfolioId: id, created: true };
    },
    async appendOperations(input) {
      const rec = portfolios.get(input.portfolioId);
      if (!rec || rec.portfolio.userId !== input.userId) {
        return { ok: false, code: 'portfolio_not_found', reason: 'Cartera no encontrada.', idempotencyKey: null };
      }
      if (rec.portfolio.status !== 'active') {
        return { ok: false, code: 'portfolio_not_active', reason: 'Cartera archivada.', idempotencyKey: null };
      }
      const list = operations.get(input.portfolioId) ?? [];
      const inserted: Array<{ id: string; idempotencyKey: string }> = [];
      const duplicates: string[] = [];
      for (const rawOp of input.operations) {
        if (list.some((existing) => existing.idempotencyKey === rawOp.idempotencyKey)) {
          duplicates.push(rawOp.idempotencyKey);
          continue;
        }
        const persisted = { ...rawOp, id: `sbx17-op-${opSeq++}`, portfolioId: input.portfolioId };
        list.push(persisted);
        inserted.push({ id: persisted.id, idempotencyKey: persisted.idempotencyKey });
      }
      operations.set(input.portfolioId, list);
      const derived = sbx17_deriveLedgerState(list);
      return {
        ok: true,
        cash: derived.ok ? derived.state.cash : 0,
        inserted,
        duplicates,
      };
    },
    async updatePortfolio(input) {
      const rec = portfolios.get(input.portfolioId);
      if (!rec || rec.portfolio.userId !== input.userId) return null;
      const updated: sbx17_PortfolioRecord = {
        ...rec,
        portfolio: {
          ...rec.portfolio,
          ...(input.simulatedMonth !== undefined ? { simulatedMonth: input.simulatedMonth } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.stars !== undefined ? { stars: input.stars } : {}),
          ...(input.scoreSummary !== undefined ? { scoreSummary: input.scoreSummary } : {}),
          ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
        },
      };
      portfolios.set(input.portfolioId, updated);
      return updated;
    },
  };

  return { store, portfolios, operations };
}

function sbx17_createMockQuotes(prices: Record<string, number>): sbx17_SandboxQuoteProvider {
  return {
    async getQuote(ticker, nowIso) {
      const price = prices[ticker];
      if (!price) {
        return { ok: false, status: 502, code: 'price_unavailable', reason: `Sin precio para ${ticker}` };
      }
      return {
        ok: true,
        quote: {
          ticker,
          yahooSymbol: `${ticker}.DE`,
          price,
          currency: 'EUR',
          priceAsOf: nowIso,
          marketState: 'REGULAR',
          isMarketOpen: true,
          exchange: 'GER',
        },
      };
    },
  };
}

sbx17_describe('SBX-17 · Reiniciar la cartera del sandbox (action=reset)', () => {
  sbx17_it('exige autenticación Bearer y método POST', async () => {
    const { store } = sbx17_createMemoryStore({ 'tok-u1': 'user-1' });
    const deps: sbx17_SandboxServiceDeps = {
      store,
      quotes: sbx17_createMockQuotes({ VWCE: 120 }),
      now: () => '2026-12-22T10:00:00.000Z',
    };

    const unauth = await sbx17_handleSandboxRequest(
      { method: 'POST', query: {}, body: { action: 'reset' } },
      deps,
    );
    sbx17_assert.equal(unauth.status, 401);

    const badToken = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer token-invalido',
        query: {},
        body: { action: 'reset' },
      },
      deps,
    );
    sbx17_assert.equal(badToken.status, 401);

    const getNotAllowed = await sbx17_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-u1',
        query: { action: 'reset' },
      },
      deps,
    );
    sbx17_assert.equal(getNotAllowed.status, 405);
  });

  sbx17_it('archiva la cartera sin borrar filas ni operaciones, state pasa a null y permite crear una nueva', async () => {
    const { store, portfolios, operations } = sbx17_createMemoryStore({
      'tok-u1': 'user-1',
      'tok-u2': 'user-2',
    });
    const deps: sbx17_SandboxServiceDeps = {
      store,
      quotes: sbx17_createMockQuotes({ VWCE: 100 }),
      now: () => '2026-12-22T10:00:00.000Z',
    };

    // 1. Crea cartera inicial y registra una compra
    const created1 = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: {
          action: 'create',
          brokerId: 'myinvestor',
          initialCapital: 5000,
          monthlyContribution: 200,
          creationKey: 'sbx17-k1',
        },
      },
      deps,
    );
    sbx17_assert.equal(created1.status, 201);
    const firstId = (created1.body as { portfolio: { id: string } }).portfolio.id;

    const buyRes = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'buy', ticker: 'VWCE', budget: 1000, idempotencyKey: 'sbx17-buy-1' },
      },
      deps,
    );
    sbx17_assert.equal(buyRes.status, 200);
    sbx17_assert.equal((operations.get(firstId) ?? []).length, 2);

    // 2. Otro usuario no puede archivarla
    const foreignReset = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u2',
        query: {},
        body: { action: 'reset', portfolioId: firstId },
      },
      deps,
    );
    sbx17_assert.equal(foreignReset.status, 404);

    // 3. El dueño reinicia la cartera: pasa a 'archived' y conserva sandbox_portfolios y sandbox_operations
    const resetRes = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'reset', portfolioId: firstId },
      },
      deps,
    );
    sbx17_assert.equal(resetRes.status, 200);
    const resetBody = resetRes.body as sbx17_SandboxResetResponseBody;
    sbx17_assert.equal(resetBody.ok, true);
    sbx17_assert.equal(resetBody.archivedPortfolioId, firstId);
    sbx17_assert.equal(resetBody.portfolio, null);
    sbx17_assert.deepEqual(resetBody.operations, []);
    sbx17_assert.equal(resetBody.state, null);

    const archivedRecord = portfolios.get(firstId);
    sbx17_assert.ok(archivedRecord, 'La fila en sandbox_portfolios debe seguir existiendo');
    sbx17_assert.equal(archivedRecord.portfolio.status, 'archived');
    sbx17_assert.equal(
      (operations.get(firstId) ?? []).length,
      2,
      'Las operaciones en sandbox_operations deben conservarse intactas',
    );

    // 4. Reintento idempotente (con portfolioId y sin portfolioId)
    const retryWithId = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'reset', portfolioId: firstId },
      },
      deps,
    );
    sbx17_assert.equal(retryWithId.status, 200);
    sbx17_assert.equal(
      (retryWithId.body as sbx17_SandboxResetResponseBody).archivedPortfolioId,
      firstId,
    );

    const retryWithoutId = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'reset' },
      },
      deps,
    );
    sbx17_assert.equal(retryWithoutId.status, 200);
    sbx17_assert.equal(
      (retryWithoutId.body as sbx17_SandboxResetResponseBody).archivedPortfolioId,
      null,
    );

    // 5. Tras archivar, state devuelve portfolio: null
    const stateAfter = await sbx17_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-u1',
        query: { action: 'state' },
      },
      deps,
    );
    sbx17_assert.equal(stateAfter.status, 200);
    sbx17_assert.equal((stateAfter.body as sbx17_SandboxStateResponseBody).portfolio, null);

    // 6. Permite dar de alta una nueva cartera activa sin 409 active_portfolio_exists
    const created2 = await sbx17_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: {
          action: 'create',
          brokerId: 'traderepublic',
          initialCapital: 12000,
          monthlyContribution: 400,
          creationKey: 'sbx17-k2',
        },
      },
      deps,
    );
    sbx17_assert.equal(created2.status, 201);
    const secondId = (created2.body as { portfolio: { id: string } }).portfolio.id;
    sbx17_assert.notEqual(secondId, firstId);
    sbx17_assert.equal(portfolios.get(firstId)?.portfolio.status, 'archived');
    sbx17_assert.equal(portfolios.get(secondId)?.portfolio.status, 'active');
  });
});

// ─── SBX-25 · Retos en vivo: definición y evaluación ──────────────────────────
const {
  describe: sbx25_describe,
  it: sbx25_it,
} = await import('node:test');
const { default: sbx25_assert } = await import('node:assert/strict');
const {
  CAMPAIGN_LIVE_CHALLENGES: sbx25_CAMPAIGN_LIVE_CHALLENGES,
  getCampaignLiveChallenge: sbx25_getCampaignLiveChallenge,
  listPublicCampaignLiveChallenges: sbx25_listPublicCampaignLiveChallenges,
} = await import('../../api/_campaign/levels.ts');
const { computeLiveChallengeEndsAt: sbx25_computeLiveChallengeEndsAt } = await import(
  '../../api/_campaign/liveChallenges.ts'
);
const { handleSandboxRequest: sbx25_handleSandboxRequest } = await import(
  '../../api/_sandbox/service.ts'
);
const {
  scoreCampaignPortfolio: sbx25_scoreCampaignPortfolio,
  getHeldAssetClasses: sbx25_getHeldAssetClasses,
} = await import('../../src/engine/sandbox/scoring.ts');
const { appendOperation: sbx25_appendOperation } = await import(
  '../../src/engine/sandbox/ledger.ts'
);
import type { SandboxServiceDeps as sbx25_SandboxServiceDeps } from '../../api/_sandbox/service.ts';
import type {
  CreatePortfolioRpcInput as sbx25_CreatePortfolioRpcInput,
  PortfolioRecord as sbx25_PortfolioRecord,
  SandboxStore as sbx25_SandboxStore,
  UpdatePortfolioInput as sbx25_UpdatePortfolioInput,
} from '../../api/_sandbox/store.ts';
import type { SandboxDailyHistoryProvider as sbx25_HistoryProvider } from '../../api/_sandbox/history.ts';
import type {
  SandboxCorporateEventsProvider as sbx25_EventsProvider,
  SandboxQuoteProvider as sbx25_QuoteProvider,
} from '../../api/_sandbox/quotes.ts';
import type {
  LedgerOperation as sbx25_LedgerOperation,
  LiveChallengeAbandonResponseBody as sbx25_LiveAbandonBody,
  LiveChallengeOrderResponseBody as sbx25_LiveOrderBody,
  LiveChallengeStartResponseBody as sbx25_LiveStartBody,
  LiveChallengeStateResponseBody as sbx25_LiveStateBody,
  LiveChallengesResponseBody as sbx25_LiveChallengesBody,
} from '../../src/types/sandbox.ts';

function sbx25_createLiveHarness(options: {
  initialNowIso: string;
  pricesByTicker: Record<string, number>;
  dailyClosesByTicker: Record<string, Array<{ date: string; price: number }>>;
  dividendsByTicker?: Record<string, Array<{ ticker: string; exDate: string; amountPerShare: number }>>;
}) {
  let currentNowIso = options.initialNowIso;
  const portfolios = new Map<string, sbx25_PortfolioRecord>();
  const operationsByPortfolio = new Map<string, sbx25_LedgerOperation[]>();
  let portfolioSeq = 0;
  let opSeq = 0;

  const store: sbx25_SandboxStore = {
    async verifyAccessToken(token) {
      if (token === 'tok-u1') return { userId: 'u1' };
      if (token === 'tok-u2') return { userId: 'u2' };
      return null;
    },
    async findActivePortfolio(userId, mode) {
      const matches = [...portfolios.values()]
        .filter((r) => r.portfolio.userId === userId && r.portfolio.mode === mode && r.portfolio.status === 'active')
        .sort((a, b) => b.portfolio.createdAt.localeCompare(a.portfolio.createdAt));
      return matches[0] ?? null;
    },
    async listPortfolios(userId, mode) {
      return [...portfolios.values()]
        .filter((r) => r.portfolio.userId === userId && r.portfolio.mode === mode)
        .sort((a, b) => b.portfolio.createdAt.localeCompare(a.portfolio.createdAt));
    },
    async findPortfolioById(userId, portfolioId) {
      const rec = portfolios.get(portfolioId);
      return rec && rec.portfolio.userId === userId ? rec : null;
    },
    async findPortfolioByCreationKey(userId, creationKey) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === userId && rec.creationKey === creationKey) return rec;
      }
      return null;
    },
    async listOperations(userId, portfolioId) {
      const rec = portfolios.get(portfolioId);
      if (!rec || rec.portfolio.userId !== userId) return [];
      return [...(operationsByPortfolio.get(portfolioId) ?? [])];
    },
    async createPortfolio(input: sbx25_CreatePortfolioRpcInput) {
      for (const rec of portfolios.values()) {
        if (rec.portfolio.userId === input.userId && rec.creationKey === input.creationKey) {
          return { ok: true, portfolioId: rec.portfolio.id, created: false };
        }
      }
      const id = `sbx25-p-${++portfolioSeq}`;
      const record: sbx25_PortfolioRecord = {
        creationKey: input.creationKey,
        portfolio: {
          id,
          userId: input.userId,
          mode: input.mode,
          brokerId: input.brokerId,
          initialCapital: input.initialCapital,
          monthlyContribution: input.monthlyContribution,
          level: input.level ?? null,
          simulatedMonth: input.simulatedMonth ?? null,
          status: 'active',
          createdAt: input.startedAt,
        },
      };
      portfolios.set(id, record);
      const ops: sbx25_LedgerOperation[] = [];
      if (input.initialCapital > 0) {
        ops.push({
          id: `sbx25-op-${++opSeq}`,
          portfolioId: id,
          executedAt: input.startedAt,
          idempotencyKey: 'initial-deposit',
          type: 'deposit',
          amount: input.initialCapital,
        });
      }
      operationsByPortfolio.set(id, ops);
      return { ok: true, portfolioId: id, created: true };
    },
    async appendOperations(input) {
      const rec = portfolios.get(input.portfolioId);
      if (!rec || rec.portfolio.userId !== input.userId) {
        return { ok: false, code: 'portfolio_not_found', reason: 'Cartera no encontrada.', idempotencyKey: null };
      }
      if (rec.portfolio.status !== 'active') {
        return { ok: false, code: 'portfolio_not_active', reason: 'La cartera no está activa.', idempotencyKey: null };
      }
      const current = [...(operationsByPortfolio.get(input.portfolioId) ?? [])];
      const existingKeys = new Set(current.map((op) => op.idempotencyKey));
      const inserted: Array<{ id: string; idempotencyKey: string }> = [];
      const duplicates: string[] = [];

      for (const candidate of input.operations) {
        if (existingKeys.has(candidate.idempotencyKey)) {
          duplicates.push(candidate.idempotencyKey);
          continue;
        }
        const op: sbx25_LedgerOperation = {
          ...candidate,
          id: `sbx25-op-${++opSeq}`,
          portfolioId: input.portfolioId,
        };
        const check = sbx25_appendOperation(current, op);
        if (!check.ok) {
          return {
            ok: false,
            code: check.code,
            reason: check.reason,
            idempotencyKey: candidate.idempotencyKey,
          };
        }
        current.push(op);
        existingKeys.add(op.idempotencyKey);
        inserted.push({ id: op.id, idempotencyKey: op.idempotencyKey });
      }
      operationsByPortfolio.set(input.portfolioId, current);
      return { ok: true, cash: 0, inserted, duplicates };
    },
    async updatePortfolio(input: sbx25_UpdatePortfolioInput) {
      const rec = portfolios.get(input.portfolioId);
      if (!rec || rec.portfolio.userId !== input.userId) return null;
      const updated: sbx25_PortfolioRecord = {
        ...rec,
        portfolio: {
          ...rec.portfolio,
          ...(input.simulatedMonth !== undefined ? { simulatedMonth: input.simulatedMonth } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.stars !== undefined ? { stars: input.stars } : {}),
          ...(input.scoreSummary !== undefined ? { scoreSummary: input.scoreSummary } : {}),
          ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
        },
      };
      portfolios.set(input.portfolioId, updated);
      return updated;
    },
  };

  const quotes: sbx25_QuoteProvider = {
    async getQuote(ticker, nowIso) {
      const price = options.pricesByTicker[ticker];
      if (!price) {
        return {
          ok: false,
          code: 'price_unavailable',
          status: 502,
          reason: `Sin cotización para ${ticker}.`,
        };
      }
      return {
        ok: true,
        quote: {
          ticker,
          yahooSymbol: `${ticker}.DE`,
          price,
          currency: 'EUR',
          priceAsOf: nowIso ?? currentNowIso,
          marketState: 'REGULAR',
          isMarketOpen: true,
          exchange: 'XETRA',
        },
      };
    },
  };

  const history: sbx25_HistoryProvider = {
    async getDailyCloses(ticker) {
      // Devuelve INTENCIONALMENTE todas las barras (incluidas las posteriores a `endsAt`)
      // para verificar que el servidor filtra estrictamente `<= endsAt`.
      const closes = options.dailyClosesByTicker[ticker] ?? [];
      return {
        ok: true,
        ticker,
        yahooSymbol: `${ticker}.DE`,
        currency: 'EUR',
        closes: closes.map((c) => ({ ...c })),
      };
    },
  };

  const events: sbx25_EventsProvider = {
    async getCorporateEvents(ticker) {
      const closes = options.dailyClosesByTicker[ticker] ?? [];
      const dividends = options.dividendsByTicker?.[ticker] ?? [];
      return {
        ok: true,
        events: {
          ticker,
          yahooSymbol: `${ticker}.DE`,
          currency: 'EUR',
          dividends: dividends.map((d) => ({ ...d })),
          splits: [],
          closes: closes.map((c) => ({ ...c })),
        },
      };
    },
  };

  const deps: sbx25_SandboxServiceDeps = {
    store,
    quotes,
    events,
    history,
    now: () => currentNowIso,
  };

  return {
    deps,
    portfolios,
    setNow: (iso: string) => {
      currentNowIso = iso;
    },
    setQuotePrice: (ticker: string, price: number) => {
      options.pricesByTicker[ticker] = price;
    },
  };
}

sbx25_describe('SBX-25 · Retos en vivo: definición y evaluación', () => {
  sbx25_it('define los 3 retos (2 semanas con 3 clases, 1 mes y 3 meses) con capital obligatorio de 10.000 €', () => {
    sbx25_assert.equal(sbx25_CAMPAIGN_LIVE_CHALLENGES.length, 3);
    sbx25_assert.deepEqual(
      sbx25_CAMPAIGN_LIVE_CHALLENGES.map((c) => c.id),
      ['live_2w', 'live_1m', 'live_3m'],
    );

    const w2 = sbx25_getCampaignLiveChallenge('live_2w')!;
    const m1 = sbx25_getCampaignLiveChallenge('live_1m')!;
    const m3 = sbx25_getCampaignLiveChallenge('live_3m')!;

    sbx25_assert.equal(w2.durationDays, 14);
    sbx25_assert.equal(w2.minAssetClasses, 3);
    sbx25_assert.equal(m1.durationDays, 30);
    sbx25_assert.equal(m1.minAssetClasses, undefined);
    sbx25_assert.equal(m3.durationDays, 90);
    sbx25_assert.equal(m3.minAssetClasses, undefined);

    for (const c of sbx25_CAMPAIGN_LIVE_CHALLENGES) {
      sbx25_assert.equal(c.kind, 'live');
      sbx25_assert.equal(c.initialCapital, 10_000);
      sbx25_assert.equal(c.monthlyContribution, 0);
      sbx25_assert.equal(c.durationMonths, null);
      sbx25_assert.ok(c.maxDrawdownLimit > 0 && c.maxDrawdownLimit < 0.2);
      sbx25_assert.equal(c.availableAssets.length, 7);
    }

    const publicList = sbx25_listPublicCampaignLiveChallenges();
    sbx25_assert.equal(publicList.length, 3);
    sbx25_assert.equal(publicList[0].minAssetClasses, 3);
  });

  sbx25_it('exige 3 clases de activo distintas al cierre en live_2w para puntuar (0 estrellas si incumple, 1..3 si cumple)', () => {
    const t0 = '2026-01-05T10:00:00.000Z';
    const tEnd = '2026-01-19T10:00:00.000Z';
    const valuations = [
      { date: t0, value: 10_000 },
      { date: tEnd, value: 10_200 },
    ];

    // Solo 2 ETFs de la misma clase (`global_equity`: VWCE + IWDA) -> 1 clase < 3
    const sameClassOps: sbx25_LedgerOperation[] = [
      { id: 'd1', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'initial-deposit', type: 'deposit', amount: 10_000 },
      { id: 'b1', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'b1', type: 'buy', ticker: 'VWCE', shares: 40, price: 100, amount: 4000, fee: 0 },
      { id: 'b2', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'b2', type: 'buy', ticker: 'IWDA', shares: 40, price: 100, amount: 4000, fee: 0 },
    ];
    sbx25_assert.deepEqual(sbx25_getHeldAssetClasses(sameClassOps), ['global_equity']);
    const failSameClass = sbx25_scoreCampaignPortfolio({
      completed: true,
      operations: sameClassOps,
      valuations,
      benchmarkFinalValue: 10_100,
      maxDrawdownLimit: 0.05,
      minAssetClasses: 3,
    });
    sbx25_assert.equal(failSameClass.stars, 0);
    sbx25_assert.equal(failSameClass.criteria.completed, true);
    sbx25_assert.equal(failSameClass.criteria.diversificationMet, false);
    sbx25_assert.equal(failSameClass.diversification?.actualAssetClasses, 1);
    sbx25_assert.equal(failSameClass.diversification?.met, false);

    // 3 clases distintas (`VWCE` global_equity, `AGGH` bonds, `SGLD` gold) -> 3 estrellas
    const threeClassOps: sbx25_LedgerOperation[] = [
      { id: 'd1', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'initial-deposit', type: 'deposit', amount: 10_000 },
      { id: 'b1', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'b1', type: 'buy', ticker: 'VWCE', shares: 30, price: 100, amount: 3000, fee: 0 },
      { id: 'b2', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'b2', type: 'buy', ticker: 'AGGH', shares: 30, price: 100, amount: 3000, fee: 0 },
      { id: 'b3', portfolioId: 'p1', executedAt: t0, idempotencyKey: 'b3', type: 'buy', ticker: 'SGLD', shares: 30, price: 100, amount: 3000, fee: 0 },
    ];
    const passThreeClasses = sbx25_scoreCampaignPortfolio({
      completed: true,
      operations: threeClassOps,
      valuations,
      benchmarkFinalValue: 10_100,
      maxDrawdownLimit: 0.05,
      minAssetClasses: 3,
    });
    sbx25_assert.equal(passThreeClasses.stars, 3);
    sbx25_assert.equal(passThreeClasses.criteria.diversificationMet, true);
    sbx25_assert.equal(passThreeClasses.diversification?.actualAssetClasses, 3);
    sbx25_assert.equal(passThreeClasses.diversification?.met, true);
  });

  sbx25_it('permite un solo reto activo por tipo a la vez, pero varios tipos distintos simultáneamente', async () => {
    const startIso = '2026-03-01T10:00:00.000Z';
    const harness = sbx25_createLiveHarness({
      initialNowIso: startIso,
      pricesByTicker: { VWCE: 100 },
      dailyClosesByTicker: { VWCE: [{ date: '2026-03-01T00:00:00.000Z', price: 100 }] },
    });

    // Inicia live_2w
    const start2w = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_2w', brokerId: 'myinvestor', creationKey: 'k-2w-1' },
      },
      harness.deps,
    );
    sbx25_assert.equal(start2w.status, 201);
    const body2w = start2w.body as sbx25_LiveStartBody;
    sbx25_assert.equal(body2w.portfolio.initialCapital, 10_000);
    sbx25_assert.equal(body2w.portfolio.monthlyContribution, 0);
    sbx25_assert.equal(body2w.daysRemaining, 14);
    sbx25_assert.equal(body2w.endsAt, sbx25_computeLiveChallengeEndsAt(startIso, 14));

    // Reintento idempotente con la misma creationKey devuelve la misma cartera
    const retry2w = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_2w', brokerId: 'myinvestor', creationKey: 'k-2w-1' },
      },
      harness.deps,
    );
    sbx25_assert.equal(retry2w.status, 200);
    sbx25_assert.equal((retry2w.body as sbx25_LiveStartBody).created, false);
    sbx25_assert.equal((retry2w.body as sbx25_LiveStartBody).portfolio.id, body2w.portfolio.id);

    // Otro intento con distinta creationKey para live_2w -> 409 active_challenge_exists
    const dup2w = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_2w', creationKey: 'k-2w-2' },
      },
      harness.deps,
    );
    sbx25_assert.equal(dup2w.status, 409);
    sbx25_assert.equal((dup2w.body as { code: string }).code, 'active_challenge_exists');

    // Puede iniciar live_1m y live_3m a la vez
    const start1m = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_1m', creationKey: 'k-1m-1' },
      },
      harness.deps,
    );
    const start3m = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_3m', creationKey: 'k-3m-1' },
      },
      harness.deps,
    );
    sbx25_assert.equal(start1m.status, 201);
    sbx25_assert.equal(start3m.status, 201);

    const listRes = await sbx25_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-u1',
        query: { action: 'live_challenges' },
      },
      harness.deps,
    );
    sbx25_assert.equal(listRes.status, 200);
    const listBody = listRes.body as sbx25_LiveChallengesBody;
    sbx25_assert.equal(listBody.activeChallenges.length, 3);
    sbx25_assert.deepEqual(
      listBody.activeChallenges.map((a) => [a.challengeId, a.daysRemaining]),
      [
        ['live_2w', 14],
        ['live_1m', 30],
        ['live_3m', 90],
      ],
    );

    // Abandonar live_2w permite iniciar uno nuevo del mismo tipo
    const abandonRes = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_abandon', portfolioId: body2w.portfolio.id },
      },
      harness.deps,
    );
    sbx25_assert.equal(abandonRes.status, 200);
    sbx25_assert.equal((abandonRes.body as sbx25_LiveAbandonBody).portfolio.status, 'archived');

    const restart2w = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_2w', creationKey: 'k-2w-2' },
      },
      harness.deps,
    );
    sbx25_assert.equal(restart2w.status, 201);
    sbx25_assert.notEqual((restart2w.body as sbx25_LiveStartBody).portfolio.id, body2w.portfolio.id);
  });

  sbx25_it('rechaza live_buy y live_sell tras endsAt con 409 challenge_finished y evalúa congelado en endsAt aunque se abra 20 días después con ±50 %', async () => {
    const t0 = '2026-01-05T10:00:00.000Z';
    const endsAt = sbx25_computeLiveChallengeEndsAt(t0, 14); // 2026-01-19T10:00:00.000Z

    const dayIso = (offsetDays: number) =>
      new Date(Date.parse('2026-01-05T00:00:00.000Z') + offsetDays * 86_400_000).toISOString();

    // Hasta día 14 (`endsAt`): VWCE sube a 110, AGGH y SGLD se quedan en 100.
    // Días 15..34 (DESPUÉS de `endsAt`): VWCE cae a 55 (-50 %), AGGH y SGLD suben a 150 (+50 %)!
    const vwceCloses: Array<{ date: string; price: number }> = [];
    const agghCloses: Array<{ date: string; price: number }> = [];
    const sgldCloses: Array<{ date: string; price: number }> = [];

    for (let d = 0; d <= 34; d++) {
      if (d <= 14) {
        vwceCloses.push({ date: dayIso(d), price: d === 14 ? 110 : 100 + Math.round((d * 10) / 14) });
        agghCloses.push({ date: dayIso(d), price: 100 });
        sgldCloses.push({ date: dayIso(d), price: 100 });
      } else {
        vwceCloses.push({ date: dayIso(d), price: 55 });
        agghCloses.push({ date: dayIso(d), price: 150 });
        sgldCloses.push({ date: dayIso(d), price: 150 });
      }
    }

    const harness = sbx25_createLiveHarness({
      initialNowIso: t0,
      pricesByTicker: { VWCE: 100, AGGH: 100, SGLD: 100 },
      dailyClosesByTicker: {
        VWCE: vwceCloses,
        AGGH: agghCloses,
        SGLD: sgldCloses,
      },
    });

    const startRes = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_2w', brokerId: 'myinvestor', creationKey: 'k-frozen-1' },
      },
      harness.deps,
    );
    sbx25_assert.equal(startRes.status, 201);
    const portfolioId = (startRes.body as sbx25_LiveStartBody).portfolio.id;

    // Compra 3 clases de activo distintas el día 0
    for (const [idx, ticker] of ['VWCE', 'AGGH', 'SGLD'].entries()) {
      const buyRes = await sbx25_handleSandboxRequest(
        {
          method: 'POST',
          authorizationHeader: 'Bearer tok-u1',
          query: {},
          body: {
            action: 'live_buy',
            portfolioId,
            ticker,
            budget: 3000,
            idempotencyKey: `sbx25-b-${idx}`,
          },
        },
        harness.deps,
      );
      sbx25_assert.equal(buyRes.status, 200);
      const buyBody = buyRes.body as sbx25_LiveOrderBody;
      sbx25_assert.equal(buyBody.diversification.heldCount, idx + 1);
      sbx25_assert.equal(buyBody.diversification.met, idx + 1 >= 3);
    }

    // Avanzamos 20 días DESPUÉS de `endsAt` y cambiamos también las cotizaciones en vivo (+50 % / -50 %)
    const twentyDaysLateIso = new Date(Date.parse(endsAt) + 20 * 86_400_000).toISOString();
    harness.setNow(twentyDaysLateIso);
    harness.setQuotePrice('VWCE', 55);
    harness.setQuotePrice('AGGH', 150);
    harness.setQuotePrice('SGLD', 150);

    // 1. Consulta `live_state` 20 días tarde -> evalúa y cierra congelado en `endsAt`
    const closedStateRes = await sbx25_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-u1',
        query: { action: 'live_state', portfolioId },
      },
      harness.deps,
    );
    sbx25_assert.equal(closedStateRes.status, 200);
    const closedBody = closedStateRes.body as sbx25_LiveStateBody;
    sbx25_assert.equal(closedBody.justFinished, true);
    sbx25_assert.equal(closedBody.portfolio.status, 'finished');
    sbx25_assert.equal(closedBody.portfolio.finishedAt, endsAt);
    sbx25_assert.equal(closedBody.canTrade, false);
    sbx25_assert.equal(closedBody.daysRemaining, 0);
    sbx25_assert.ok(closedBody.result !== null);

    // La serie diaria termina exactamente en 2026-01-19 (15 días: 2026-01-05..2026-01-19), jamás días posteriores
    const series = closedBody.result!.comparisonSeries;
    sbx25_assert.equal(series.length, 15);
    sbx25_assert.equal(series[0].date, '2026-01-05');
    sbx25_assert.equal(series[series.length - 1].date, '2026-01-19');

    // Al cierre del día 14: VWCE = 110 (+10 %), AGGH = 100 (0 %), SGLD = 100 (0 %).
    // El usuario (~10.289 €) queda POR DEBAJO del benchmark VWCE (~10.986 €) -> 2 estrellas (NO 3 por el +50 % posterior!).
    sbx25_assert.ok(
      closedBody.result!.userMetrics.finalValue < 10_400,
      `Valor final debe ignorar el +50 % posterior a endsAt (recibido: ${closedBody.result!.userMetrics.finalValue})`,
    );
    sbx25_assert.ok(
      closedBody.result!.benchmarkMetrics.finalValue > 10_900,
      `Benchmark VWCE debe conservar el +10 % hasta endsAt e ignorar el -50 % posterior (recibido: ${closedBody.result!.benchmarkMetrics.finalValue})`,
    );
    sbx25_assert.equal(closedBody.result!.score.stars, 2);
    sbx25_assert.equal(closedBody.result!.score.criteria.diversificationMet, true);
    sbx25_assert.equal(closedBody.result!.score.criteria.withinDrawdownLimit, true);
    sbx25_assert.equal(closedBody.result!.score.criteria.beatBenchmark, false);

    // 2. Segunda lectura de `live_state` devuelve exactamente el mismo resultado sin reevaluar
    const reloadRes = await sbx25_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-u1',
        query: { action: 'live_state', portfolioId },
      },
      harness.deps,
    );
    sbx25_assert.equal(reloadRes.status, 200);
    const reloadBody = reloadRes.body as sbx25_LiveStateBody;
    sbx25_assert.equal(reloadBody.justFinished, false);
    sbx25_assert.equal(reloadBody.result!.userMetrics.finalValue, closedBody.result!.userMetrics.finalValue);

    // 3. Cualquier intento de live_buy o live_sell tras endsAt se rechaza con 409 challenge_finished
    const lateBuy = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: {
          action: 'live_buy',
          portfolioId,
          ticker: 'VWCE',
          budget: 500,
          idempotencyKey: 'late-buy-1',
        },
      },
      harness.deps,
    );
    sbx25_assert.equal(lateBuy.status, 409);
    sbx25_assert.equal((lateBuy.body as { code: string }).code, 'challenge_finished');

    const lateSell = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: {
          action: 'live_sell',
          portfolioId,
          ticker: 'VWCE',
          sellAll: true,
          idempotencyKey: 'late-sell-1',
        },
      },
      harness.deps,
    );
    sbx25_assert.equal(lateSell.status, 409);
    sbx25_assert.equal((lateSell.body as { code: string }).code, 'challenge_finished');
  });

  sbx25_it('cierra automáticamente un reto vencido si recibe live_buy tardío y acota dividendos a exDate <= endsAt', async () => {
    const t0 = '2026-02-01T10:00:00.000Z';
    const endsAt = sbx25_computeLiveChallengeEndsAt(t0, 30); // 2026-03-03T10:00:00.000Z
    const dayIso = (offsetDays: number) =>
      new Date(Date.parse('2026-02-01T00:00:00.000Z') + offsetDays * 86_400_000).toISOString();

    const vwrlCloses: Array<{ date: string; price: number }> = [];
    const vwceCloses: Array<{ date: string; price: number }> = [];
    for (let d = 0; d <= 45; d++) {
      // Hasta día 30 (`endsAt`): VWRL = 100, VWCE = 100. Después del día 30: VWRL cae un 50 % a 50.
      vwrlCloses.push({ date: dayIso(d), price: d <= 30 ? 100 : 50 });
      vwceCloses.push({ date: dayIso(d), price: 100 });
    }

    const harness = sbx25_createLiveHarness({
      initialNowIso: t0,
      pricesByTicker: { VWRL: 100, VWCE: 100 },
      dailyClosesByTicker: { VWRL: vwrlCloses, VWCE: vwceCloses },
      dividendsByTicker: {
        VWRL: [
          { ticker: 'VWRL', exDate: '2026-02-20T00:00:00.000Z', amountPerShare: 2.0 }, // <= endsAt -> SÍ cobra
          { ticker: 'VWRL', exDate: '2026-03-10T00:00:00.000Z', amountPerShare: 5.0 }, // > endsAt -> NO cobra
        ],
      },
    });

    const startRes = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_start', challengeId: 'live_1m', brokerId: 'myinvestor', creationKey: 'k-1m-div' },
      },
      harness.deps,
    );
    const portfolioId = (startRes.body as sbx25_LiveStartBody).portfolio.id;

    // Compra 90 participaciones de VWRL en t0
    const buyRes = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_buy', portfolioId, ticker: 'VWRL', shares: 90, idempotencyKey: 'b-vwrl' },
      },
      harness.deps,
    );
    sbx25_assert.equal(buyRes.status, 200);

    // Saltamos a 15 días DESPUÉS de `endsAt` con precio desplomado a 50 €
    harness.setNow(new Date(Date.parse(endsAt) + 15 * 86_400_000).toISOString());
    harness.setQuotePrice('VWRL', 50);

    // Un live_buy tardío cierra el reto congelado en endsAt y rechaza la orden con 409 challenge_finished
    const lateOrder = await sbx25_handleSandboxRequest(
      {
        method: 'POST',
        authorizationHeader: 'Bearer tok-u1',
        query: {},
        body: { action: 'live_buy', portfolioId, ticker: 'VWCE', shares: 1, idempotencyKey: 'late-vwce' },
      },
      harness.deps,
    );
    sbx25_assert.equal(lateOrder.status, 409);
    sbx25_assert.equal((lateOrder.body as { code: string }).code, 'challenge_finished');

    const closedState = await sbx25_handleSandboxRequest(
      {
        method: 'GET',
        authorizationHeader: 'Bearer tok-u1',
        query: { action: 'live_state', portfolioId },
      },
      harness.deps,
    );
    sbx25_assert.equal(closedState.status, 200);
    const body = closedState.body as sbx25_LiveStateBody;
    sbx25_assert.equal(body.portfolio.status, 'finished');
    sbx25_assert.equal(body.portfolio.finishedAt, endsAt);

    // Solo cobró el dividendo de 2026-02-20 (90 × 2 = 180 € bruto, 145,80 € neto)
    const dividends = body.operations.filter((op) => op.type === 'dividend');
    sbx25_assert.equal(dividends.length, 1);
    sbx25_assert.equal(dividends[0].exDate, '2026-02-20T00:00:00.000Z');

    // Gracias al dividendo cobrado <= endsAt y a ignorar la caída de -50 % posterior a endsAt, supera a VWCE -> 3 estrellas
    sbx25_assert.equal(body.result!.score.stars, 3);
    sbx25_assert.ok(body.result!.userMetrics.finalValue > 10_100);
  });
});

// ─── SBX-29 · Guardrail de cumplimiento legal, educativo y visual ──────────────

/**
 * Expresiones que ninguna pantalla puede usar. `allowed` es la lista blanca: frases exactas que
 * enuncian una regla del juego o niegan la promesa. Una frase nueva se añade tras revisarla a mano.
 */
const sbx29_PROHIBITED: Array<{ label: string; regex: RegExp; allowed?: string[] }> = [
  { label: 'trading real', regex: /trading real/i },
  { label: 'te conviene', regex: /te conviene/i },
  { label: 'debes', regex: /\bdebes\b/i, allowed: ['debes mantener al menos 3 clases de activo'] },
  { label: 'deberías', regex: /deber[ií]as/i },
  { label: 'debiste', regex: /\bdebiste\b/i },
  { label: 'mejor opción', regex: /mejor opci[oó]n/i },
  { label: 'mejor que', regex: /\bmejor que\b/i },
  { label: 'acierto', regex: /\bacierto\b/i },
  {
    label: 'garantiza',
    regex: /\bgarantiza(?:n|mos|d[oa]s?)?\b/i,
    allowed: ['no garantizan resultados futuros', 'no está garantizado'],
  },
  { label: 'asesoramiento personalizado', regex: /asesoramiento personalizado/i },
  { label: 'emoji pictográfico', regex: /\p{Extended_Pictographic}/u },
];

/** Etiquetas de las expresiones prohibidas que contiene un texto, aunque estén partidas en dos líneas. */
function sbx29_findProhibited(text: string): string[] {
  const flat = text.replace(/\s+/g, ' ');
  return sbx29_PROHIBITED.filter(({ regex, allowed = [] }) =>
    regex.test(allowed.reduce((rest, phrase) => rest.replaceAll(phrase, ' '), flat)),
  ).map(({ label }) => label);
}

describe('SBX-29 · Cumplimiento legal, educativo y visual', () => {
  it('el escaneo detecta consejos y promesas, y admite las reglas del juego', () => {
    const forbidden: Array<[string, string]> = [
      ['Te conviene esperar a que baje', 'te conviene'],
      ['<p>\n          Con esta cartera te\n          conviene esperar\n        </p>', 'te conviene'],
      ['Debes comprar más bonos', 'debes'],
      ['Debes mantener al menos 3 clases de activo y debes vender el oro', 'debes'],
      ['Deberías vender ya', 'deberías'],
      ['VWCE es mejor que IWDA', 'mejor que'],
      ['Garantiza un 7 % anual', 'garantiza'],
      ['Con rentabilidad garantizada', 'garantiza'],
    ];
    for (const [text, label] of forbidden) {
      assert.ok(sbx29_findProhibited(text).includes(label), `Debería detectar «${label}» en: ${text}`);
    }
    for (const text of [
      'Al cierre debes mantener al menos 3 clases de activo distintas en cartera',
      'Las rentabilidades pasadas no garantizan resultados futuros.',
      'Su precio apenas fluctúa, aunque no está garantizado.',
    ]) {
      assert.deepEqual(sbx29_findProhibited(text), [], text);
    }
  });

  it('no contiene expresiones prohibidas ni emojis en ninguna pantalla, la campaña ni el catálogo', async () => {
    const sbx29_fs = await import('node:fs');
    const sbx29_path = await import('node:path');
    const sbx29_url = await import('node:url');
    const { default: sbx29_assert } = await import('node:assert/strict');

    const sbx29_root = sbx29_path.resolve(
      sbx29_path.dirname(sbx29_url.fileURLToPath(import.meta.url)),
      '../..',
    );

    const sbx29_collectFiles = (sbx29_target: string): string[] => {
      const sbx29_abs = sbx29_path.join(sbx29_root, sbx29_target);
      const sbx29_stat = sbx29_fs.statSync(sbx29_abs);
      if (!sbx29_stat.isDirectory()) return [sbx29_abs];
      return sbx29_fs.readdirSync(sbx29_abs).flatMap((sbx29_entry) => {
        const sbx29_rel = sbx29_path.join(sbx29_target, sbx29_entry);
        return sbx29_collectFiles(sbx29_rel);
      });
    };

    const sbx29_files = [
      'src/features',
      'api/_campaign',
      'src/data/sandboxCatalog.ts',
      'src/shared/ui/organisms/SandboxOrderTicket.tsx',
      'src/app/ETFSimulator.tsx',
    ]
      .flatMap(sbx29_collectFiles)
      .filter((sbx29_file) => /\.(ts|tsx)$/.test(sbx29_file));

    sbx29_assert.ok(sbx29_files.length > 0);

    for (const sbx29_file of sbx29_files) {
      sbx29_assert.deepEqual(
        sbx29_findProhibited(sbx29_fs.readFileSync(sbx29_file, 'utf8')),
        [],
        `Expresión prohibida en ${sbx29_path.relative(sbx29_root, sbx29_file)}`,
      );
    }

    const sbx29_createForm = sbx29_fs.readFileSync(
      sbx29_path.join(sbx29_root, 'src/features/sandbox/components/SandboxCreateForm.tsx'),
      'utf8',
    );
    sbx29_assert.equal(
      /broker\.badge/.test(sbx29_createForm),
      false,
      'SandboxCreateForm no debe renderizar broker.badge ("Recomendado")',
    );
  });

  it('incluye los avisos legales clave en Sandbox, Campaña, pie general y nota fiscal', async () => {
    const sbx29_fs = await import('node:fs');
    const sbx29_path = await import('node:path');
    const sbx29_url = await import('node:url');
    const { default: sbx29_assert } = await import('node:assert/strict');

    const sbx29_root = sbx29_path.resolve(
      sbx29_path.dirname(sbx29_url.fileURLToPath(import.meta.url)),
      '../..',
    );

    const sbx29_requiredNoticeFiles = [
      'src/features/sandbox/components/SandboxView.tsx',
      'src/features/sandbox/components/SandboxGuestInvite.tsx',
      'src/features/campana/components/CampanaView.tsx',
      'src/features/campana/components/CampanaGuestInvite.tsx',
      'src/app/ETFSimulator.tsx',
    ];

    const sbx29_requiredFragments = [
      /dinero ficticio/i,
      /sin ejecución de órdenes reales/i,
      /fuente pública no oficial \(Yahoo Finance\)/i,
      /último cierre/i,
      /estimación fiscal simplificada/i,
      /no sustituye asesoramiento fiscal/i,
      /CNMV \/ MiFID/i,
    ];

    for (const sbx29_relPath of sbx29_requiredNoticeFiles) {
      const sbx29_content = sbx29_fs.readFileSync(sbx29_path.join(sbx29_root, sbx29_relPath), 'utf8');
      for (const sbx29_fragment of sbx29_requiredFragments) {
        sbx29_assert.ok(
          sbx29_fragment.test(sbx29_content),
          `Falta el aviso legal requerido (${sbx29_fragment}) en ${sbx29_relPath}`,
        );
      }
    }

    const sbx29_taxesSource = sbx29_fs.readFileSync(
      sbx29_path.join(sbx29_root, 'src/engine/sandbox/taxes.ts'),
      'utf8',
    );
    sbx29_assert.match(sbx29_taxesSource, /cálculo simplificado/i);
    sbx29_assert.match(sbx29_taxesSource, /asesoramiento fiscal/i);
    sbx29_assert.match(sbx29_taxesSource, /CNMV \/ MiFID/i);

    for (const sbx29_taxConsumer of [
      'src/features/sandbox/components/SandboxPortfolioPanel.tsx',
      'src/features/campana/components/CampanaPlayPanel.tsx',
      'src/features/campana/components/CampanaResultPanel.tsx',
      'src/features/campana/components/CampanaLivePanel.tsx',
    ]) {
      const sbx29_content = sbx29_fs.readFileSync(sbx29_path.join(sbx29_root, sbx29_taxConsumer), 'utf8');
      sbx29_assert.match(
        sbx29_content,
        /taxNote/,
        `${sbx29_taxConsumer} debe mostrar la nota fiscal taxNote`,
      );
    }
  });
});





// ─── SBX-28 · Revisión de trampas y seguridad ─────────────────────────────────
// Intenta romper el sandbox, la máquina del tiempo y los retos en vivo: precio falso, peticiones
// simultáneas, cartera ajena, meses futuros y operar en partidas o retos terminados.
// Los almacenes en memoria se envuelven para emular las garantías de Supabase que el servicio da por
// hechas: `updatePortfolio` condicional (`expectedStatus` / `expectedSimulatedMonth`) y los índices
// únicos parciales de cartera activa (`sandbox_one_active_per_user_idx`, `sandbox_one_active_live_per_level_idx`).

const { CAMPAIGN_HISTORY_LEVEL_IDS: sbx28_HISTORY_IDS } = await import('../../src/types/sandbox.ts');
const { CAMPAIGN_HISTORY_LEVELS: sbx28_HISTORY_LEVELS } = await import('../../api/_campaign/levels.ts');
const { MAX_LEDGER_EUR: sbx28_MAX_LEDGER_EUR } = await import('../../src/engine/sandbox/ledger.ts');
const { quoteBrokerBuy: sbx28_quoteBrokerBuy } = await import('../../src/engine/sandbox/orders.ts');

type Sbx28Body = { ok: boolean; code?: string; [key: string]: unknown };
type Sbx28Res = { status: number; body: unknown };

/** Barrera: retiene las N primeras llamadas a `updatePortfolio` hasta que llegan todas (fuerza la carrera). */
function sbx28_createBarrier() {
  let pending: Array<() => void> = [];
  let expected = 0;
  return {
    arm(n: number) {
      expected = n;
      pending = [];
    },
    async wait() {
      if (expected <= 0) return;
      await new Promise<void>((resolve) => {
        pending.push(resolve);
        if (pending.length >= expected) {
          expected = 0;
          const all = pending;
          pending = [];
          for (const r of all) r();
        }
      });
    },
  };
}

/** Envuelve el almacén de SBX-21 con las garantías atómicas de Supabase (CAS + índices únicos). */
function sbx28_createCampaignStore(tokens: Record<string, string>) {
  const mem = sbx21_createMemoryStore(tokens);
  const base = mem.store;
  const barrier = sbx28_createBarrier();
  const store: sbx21_SandboxStore = {
    ...base,
    async createPortfolio(input) {
      const sameKey = [...mem.portfolios.values()].some(
        (p) => p.user_id === input.userId && p.creation_key === input.creationKey,
      );
      if (!sameKey) {
        const clash = [...mem.portfolios.values()].some(
          (p) =>
            p.user_id === input.userId &&
            p.status === 'active' &&
            p.mode === input.mode &&
            (input.mode !== 'campaign_live' || p.level === (input.level ?? null)),
        );
        if (clash) {
          return {
            ok: false,
            code: input.mode === 'campaign_live' ? 'active_challenge_exists' : 'active_portfolio_exists',
            reason: 'Índice único parcial de cartera activa.',
          };
        }
      }
      return base.createPortfolio(input);
    },
    async updatePortfolio(input) {
      await barrier.wait();
      const pf = mem.portfolios.get(input.portfolioId);
      if (!pf || pf.user_id !== input.userId) return null;
      if (input.expectedStatus !== undefined && pf.status !== input.expectedStatus) return null;
      if (input.expectedSimulatedMonth !== undefined && pf.simulated_month !== input.expectedSimulatedMonth) {
        return null;
      }
      return base.updatePortfolio(input);
    },
  };
  return { ...mem, store, barrier };
}

/** Harness de SBX-25 (sandbox y retos en vivo) con las mismas garantías atómicas. */
function sbx28_createLiveHarness(options: Parameters<typeof sbx25_createLiveHarness>[0]) {
  const harness = sbx25_createLiveHarness(options);
  const base = harness.deps.store!;
  const store: sbx25_SandboxStore = {
    ...base,
    async createPortfolio(input) {
      const recs = [...harness.portfolios.values()];
      const sameKey = recs.some((r) => r.portfolio.userId === input.userId && r.creationKey === input.creationKey);
      if (!sameKey) {
        const clash = recs.some(
          (r) =>
            r.portfolio.userId === input.userId &&
            r.portfolio.status === 'active' &&
            r.portfolio.mode === input.mode &&
            (input.mode !== 'campaign_live' || r.portfolio.level === (input.level ?? null)),
        );
        if (clash) {
          return {
            ok: false,
            code: input.mode === 'campaign_live' ? 'active_challenge_exists' : 'active_portfolio_exists',
            reason: 'Índice único parcial de cartera activa.',
          };
        }
      }
      return base.createPortfolio(input);
    },
    async updatePortfolio(input) {
      const rec = harness.portfolios.get(input.portfolioId);
      if (!rec || rec.portfolio.userId !== input.userId) return null;
      if (input.expectedStatus !== undefined && rec.portfolio.status !== input.expectedStatus) return null;
      if (
        input.expectedSimulatedMonth !== undefined &&
        (rec.portfolio.simulatedMonth ?? null) !== input.expectedSimulatedMonth
      ) {
        return null;
      }
      return base.updatePortfolio(input);
    },
  };
  return { ...harness, deps: { ...harness.deps, store } };
}

async function sbx28_post(
  deps: sbx25_SandboxServiceDeps,
  token: string,
  body: Record<string, unknown>,
): Promise<Sbx28Res> {
  return sbx25_handleSandboxRequest(
    { method: 'POST', authorizationHeader: `Bearer ${token}`, query: {}, body },
    deps,
  );
}

const sbx28_code = (res: Sbx28Res): string | undefined => (res.body as Sbx28Body).code;

/** Fechas reales `YYYY-MM` de 2006 en adelante (las sintéticas de campaña empiezan en 2000-01). */
const SBX28_REAL_MONTH_RE = /"20(0[6-9]|[12]\d)-\d\d/;
const SBX28_REAL_TICKERS = ['ACWI', 'SPY', 'QQQ', 'AGG', 'GLD', 'XLP', 'BIL'];

async function sbx28_startCampaign(store: sbx21_SandboxStore, token: string, key: string) {
  const res = await sbx21_callApi(store, 'POST', token, {
    action: 'campaign_start',
    levelId: 'nivel_1',
    creationKey: key,
  });
  sbx21_assert.equal(res.status, 201);
  return (res.body as sbx21_CampaignStartResponseBody).portfolio.id;
}

async function sbx28_advanceTo(store: sbx21_SandboxStore, token: string, portfolioId: string, month: number) {
  for (;;) {
    const st = await sbx21_callApi(store, 'GET', token, { action: 'campaign_state', portfolioId });
    const snap = st.body as sbx21_CampaignStateSnapshot;
    if (snap.simulatedMonth >= month) return snap;
    const step = month - snap.simulatedMonth >= 3 ? 3 : 1;
    const adv = await sbx21_callApi(store, 'POST', token, { action: 'campaign_advance', portfolioId, months: step });
    sbx21_assert.equal(adv.status, 200);
  }
}

describe('SBX-28 · Revisión de trampas y seguridad', () => {
  describe('Precio falso', () => {
    it('sandbox: ignora price, amount, fee, executedAt y userId enviados por el cliente', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: {},
      });
      const created = await sbx28_post(h.deps, 'tok-u1', {
        action: 'create',
        brokerId: 'myinvestor',
        initialCapital: 10_000,
        monthlyContribution: 0,
        creationKey: 'sbx28-fake-1',
        userId: 'u2',
      });
      assert.equal(created.status, 201);
      const portfolio = (created.body as { portfolio: { id: string; userId: string } }).portfolio;
      assert.equal(portfolio.userId, 'u1');

      const res = await sbx28_post(h.deps, 'tok-u1', {
        action: 'buy',
        ticker: 'VWCE',
        shares: 50,
        price: 0.01,
        amount: 0.5,
        fee: 0,
        executedAt: '2000-01-01T00:00:00.000Z',
        userId: 'u2',
        idempotencyKey: 'sbx28-fake-buy',
      });
      assert.equal(res.status, 200);
      const op = (res.body as { operation: BuyOperation }).operation;
      assert.equal(op.price, 100);
      assert.equal(op.amount, 5000);
      assert.equal(op.executedAt, '2026-03-02T10:00:00.000Z');
      assert.ok((res.body as { state: LedgerState }).state.cash <= 5000);
    });

    it('sandbox: el motor rechaza importes y precios fuera de rango aunque llegaran de un proveedor corrupto', () => {
      const state = derive([deposit(10_000)]);
      const huge = sbx28_quoteBrokerBuy(state, { brokerId: 'myinvestor', ticker: 'VWCE', price: 1e12, shares: 1 });
      assert.equal(huge.ok, false);
      const overflow = sbx28_quoteBrokerBuy(state, {
        brokerId: 'myinvestor',
        ticker: 'VWCE',
        price: 100,
        budget: sbx28_MAX_LEDGER_EUR * 10,
      });
      assert.equal(overflow.ok, false);
    });

    it('máquina del tiempo: el precio sale de la serie del servidor en simulatedMonth, no de price ni month del cliente', async () => {
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-cmp-price');
      const snap = await sbx28_advanceTo(store, 'tok-a', pid, 4);
      const asset = snap.assets.find((a) => a.ticker === 'CMP_GLOBAL_EQUITY')!;

      const res = await sbx21_callApi(store, 'POST', 'tok-a', {
        action: 'campaign_buy',
        portfolioId: pid,
        ticker: 'CMP_GLOBAL_EQUITY',
        shares: 10,
        price: 1,
        month: 1,
        simulatedMonth: 22,
        fee: 0,
        idempotencyKey: 'sbx28-cmp-buy',
      });
      assert.equal(res.status, 200);
      const body = res.body as sbx21_CampaignOrderResponseBody;
      assert.equal(body.operation.type, 'buy');
      assert.equal((body.operation as BuyOperation).price, asset.currentPrice);
      assert.equal(body.simulatedMonth, 4);
    });

    it('retos en vivo: el precio es la cotización del servidor aunque el cliente envíe otro', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
      });
      const start = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_start',
        challengeId: 'live_1m',
        creationKey: 'sbx28-live-price',
      });
      const pid = (start.body as sbx25_LiveStartBody).portfolio.id;
      const res = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_buy',
        portfolioId: pid,
        ticker: 'VWCE',
        shares: 10,
        price: 1,
        idempotencyKey: 'sbx28-live-buy',
      });
      assert.equal(res.status, 200);
      assert.equal(((res.body as sbx25_LiveOrderBody).operation as BuyOperation).price, 100);
    });
  });

  describe('Peticiones simultáneas', () => {
    it('sandbox: dos compras simultáneas con la misma idempotencyKey generan una sola operación', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: {},
      });
      await sbx28_post(h.deps, 'tok-u1', {
        action: 'create',
        brokerId: 'myinvestor',
        initialCapital: 10_000,
        monthlyContribution: 0,
        creationKey: 'sbx28-c1',
      });
      const order = { action: 'buy', ticker: 'VWCE', shares: 10, idempotencyKey: 'sbx28-same-key' };
      const [a, b] = await Promise.all([sbx28_post(h.deps, 'tok-u1', order), sbx28_post(h.deps, 'tok-u1', order)]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      const state = await sbx28_post(h.deps, 'tok-u1', { action: 'state' });
      const buys = (state.body as { operations: LedgerOperation[] }).operations.filter((op) => op.type === 'buy');
      assert.equal(buys.length, 1);
    });

    it('sandbox: dos compras simultáneas que juntas superan el efectivo dejan pasar solo una', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: {},
      });
      await sbx28_post(h.deps, 'tok-u1', {
        action: 'create',
        brokerId: 'myinvestor',
        initialCapital: 10_000,
        monthlyContribution: 0,
        creationKey: 'sbx28-c2',
      });
      const results = await Promise.all([
        sbx28_post(h.deps, 'tok-u1', { action: 'buy', ticker: 'VWCE', budget: 7000, idempotencyKey: 'sbx28-k1' }),
        sbx28_post(h.deps, 'tok-u1', { action: 'buy', ticker: 'VWCE', budget: 7000, idempotencyKey: 'sbx28-k2' }),
      ]);
      const ok = results.filter((r) => r.status === 200);
      const rejected = results.filter((r) => r.status !== 200);
      assert.equal(ok.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(sbx28_code(rejected[0]), 'insufficient_cash');
      const state = await sbx28_post(h.deps, 'tok-u1', { action: 'state' });
      assert.ok((state.body as { state: LedgerState }).state.cash >= 0);
    });

    it('sandbox: dos altas simultáneas con distinta creationKey dejan una sola cartera activa (409 active_portfolio_exists)', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: {},
      });
      const body = (key: string) => ({
        action: 'create',
        brokerId: 'myinvestor',
        initialCapital: 10_000,
        monthlyContribution: 0,
        creationKey: key,
      });
      const results = await Promise.all([
        sbx28_post(h.deps, 'tok-u1', body('sbx28-race-a')),
        sbx28_post(h.deps, 'tok-u1', body('sbx28-race-b')),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
      assert.equal(sbx28_code(results.find((r) => r.status === 409)!), 'active_portfolio_exists');
      const active = [...h.portfolios.values()].filter(
        (r) => r.portfolio.userId === 'u1' && r.portfolio.mode === 'sandbox' && r.portfolio.status === 'active',
      );
      assert.equal(active.length, 1);
    });

    it('máquina del tiempo: dos campaign_advance simultáneos avanzan una sola vez y no duplican ingresos', async () => {
      const { store, barrier, operations } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-adv-race');
      barrier.arm(2);
      const results = await Promise.all([
        sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, months: 3 }),
        sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, months: 1 }),
      ]);
      const ok = results.filter((r) => r.status === 200);
      assert.equal(ok.length, 1);
      const loser = results.find((r) => r.status !== 200)!;
      assert.equal(loser.status, 409);
      assert.equal(sbx28_code(loser), 'invalid_advance');

      const st = await sbx21_callApi(store, 'GET', 'tok-a', { action: 'campaign_state', portfolioId: pid });
      const snap = st.body as sbx21_CampaignStateSnapshot;
      const winnerMonth = (ok[0].body as sbx21_CampaignStateSnapshot).simulatedMonth;
      assert.equal(snap.simulatedMonth, winnerMonth);
      const deposits = operations.filter(
        (op) => op.portfolio_id === pid && op.idempotency_key.startsWith('campaign-deposit:'),
      );
      assert.equal(deposits.length, winnerMonth - 1);
      assert.equal(new Set(deposits.map((d) => d.idempotency_key)).size, deposits.length);
    });

    it('máquina del tiempo: dos finish simultáneos cierran la partida una sola vez', async () => {
      const { store, barrier } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-finish-race');
      const total = sbx28_HISTORY_LEVELS[0].durationMonths;
      await sbx28_advanceTo(store, 'tok-a', pid, total);
      barrier.arm(2);
      const results = await Promise.all([
        sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, finish: true }),
        sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, finish: true }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal(sbx28_code(results.find((r) => r.status === 409)!), 'portfolio_not_active');
    });

    it('máquina del tiempo: una orden que coincide con un avance de mes no se ejecuta con el precio del mes ya pasado', async () => {
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-buy-vs-advance');
      const [buy, adv] = await Promise.all([
        sbx21_callApi(store, 'POST', 'tok-a', {
          action: 'campaign_buy',
          portfolioId: pid,
          ticker: 'CMP_GLOBAL_EQUITY',
          shares: 5,
          idempotencyKey: 'sbx28-bva',
        }),
        sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, months: 1 }),
      ]);
      assert.equal(adv.status, 200);
      if (buy.status === 200) {
        // Si la orden se registró antes del avance, queda fechada dentro del Mes 1.
        const op = (buy.body as sbx21_CampaignOrderResponseBody).operation;
        assert.ok(Date.parse(op.executedAt) < Date.parse('2000-02-01T00:00:00.000Z'));
      } else {
        assert.equal(buy.status, 409);
        assert.equal(sbx28_code(buy), 'invalid_advance');
      }
    });

    it('retos en vivo: dos live_start simultáneos del mismo reto con distinta creationKey crean uno solo', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
      });
      const results = await Promise.all([
        sbx28_post(h.deps, 'tok-u1', { action: 'live_start', challengeId: 'live_1m', creationKey: 'sbx28-ls-a' }),
        sbx28_post(h.deps, 'tok-u1', { action: 'live_start', challengeId: 'live_1m', creationKey: 'sbx28-ls-b' }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
      assert.equal(sbx28_code(results.find((r) => r.status === 409)!), 'active_challenge_exists');
    });
  });

  describe('Cartera ajena', () => {
    it('sandbox: otro usuario no puede leer, operar, comparar ni reiniciar una cartera que no es suya', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
      });
      const created = await sbx28_post(h.deps, 'tok-u1', {
        action: 'create',
        brokerId: 'myinvestor',
        initialCapital: 10_000,
        monthlyContribution: 0,
        creationKey: 'sbx28-own',
      });
      const pid = (created.body as { portfolio: { id: string } }).portfolio.id;

      for (const body of [
        { action: 'state', portfolioId: pid },
        { action: 'comparison', portfolioId: pid },
        { action: 'buy', portfolioId: pid, ticker: 'VWCE', shares: 1, idempotencyKey: 'sbx28-steal-buy' },
        { action: 'sell', portfolioId: pid, ticker: 'VWCE', sellAll: true, idempotencyKey: 'sbx28-steal-sell' },
        { action: 'reset', portfolioId: pid },
      ]) {
        const res = await sbx28_post(h.deps, 'tok-u2', { ...body, userId: 'u1' });
        assert.equal(res.status, 404, `${body.action} debería responder 404`);
        assert.equal(sbx28_code(res), 'portfolio_not_found');
      }
      assert.equal(h.portfolios.get(pid)!.portfolio.status, 'active');
      const own = await sbx28_post(h.deps, 'tok-u1', { action: 'state' });
      assert.equal((own.body as { operations: LedgerOperation[] }).operations.length, 1);

      // El identificador de un reto en vivo propio tampoco sirve para operar en el sandbox.
      const live = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_start',
        challengeId: 'live_1m',
        creationKey: 'sbx28-mode',
      });
      const livePid = (live.body as sbx25_LiveStartBody).portfolio.id;
      const crossMode = await sbx28_post(h.deps, 'tok-u1', {
        action: 'buy',
        portfolioId: livePid,
        ticker: 'VWCE',
        shares: 1,
        idempotencyKey: 'sbx28-cross',
      });
      assert.equal(crossMode.status, 404);
    });

    it('máquina del tiempo: otro usuario no puede ver, operar ni avanzar una partida ajena', async () => {
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a', 'tok-b': 'user-b' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-cmp-own');
      for (const body of [
        { action: 'campaign_state', portfolioId: pid },
        { action: 'campaign_buy', portfolioId: pid, ticker: 'CMP_GLOBAL_EQUITY', shares: 1, idempotencyKey: 'x1' },
        { action: 'campaign_advance', portfolioId: pid, months: 1 },
      ]) {
        const res = await sbx21_callApi(store, 'POST', 'tok-b', body);
        assert.equal(res.status, 404, `${body.action} debería responder 404`);
      }
      const st = await sbx21_callApi(store, 'GET', 'tok-a', { action: 'campaign_state', portfolioId: pid });
      assert.equal((st.body as sbx21_CampaignStateSnapshot).simulatedMonth, 1);
    });

    it('retos en vivo: otro usuario no puede ver, operar ni abandonar un reto ajeno', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
      });
      const start = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_start',
        challengeId: 'live_1m',
        creationKey: 'sbx28-lv',
      });
      const pid = (start.body as sbx25_LiveStartBody).portfolio.id;
      for (const body of [
        { action: 'live_state', portfolioId: pid },
        { action: 'live_buy', portfolioId: pid, ticker: 'VWCE', shares: 1, idempotencyKey: 'sbx28-lv-b' },
        { action: 'live_abandon', portfolioId: pid },
      ]) {
        const res = await sbx28_post(h.deps, 'tok-u2', body);
        assert.equal(res.status, 404, `${body.action} debería responder 404`);
      }
      assert.equal(h.portfolios.get(pid)!.portfolio.status, 'active');
    });
  });

  describe('Meses futuros', () => {
    it('los identificadores de nivel son opacos y no revelan el periodo histórico', async () => {
      for (const id of sbx28_HISTORY_IDS) {
        assert.match(id, /^nivel_\d$/);
      }
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const levels = await sbx21_callApi(store, 'GET', 'tok-a', { action: 'campaign_levels' });
      const text = JSON.stringify(levels.body);
      assert.doesNotMatch(text, SBX28_REAL_MONTH_RE);
      assert.doesNotMatch(text, /"(2008|2011|2013-2017|2020|2022)"/);
      for (const level of sbx28_HISTORY_LEVELS) {
        assert.equal(text.includes(level.reveal.historicalTitle), false);
      }
    });

    it('campaign_state solo devuelve precios hasta simulatedMonth, sin fechas ni tickers reales', async () => {
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-future');
      const snap = await sbx28_advanceTo(store, 'tok-a', pid, 7);
      assert.equal(snap.priceHistory.length, 7);
      assert.ok(snap.priceHistory.every((p) => p.month <= 7));
      assert.ok(snap.valuationHistory.length <= 7);
      // `portfolio.createdAt` es la fecha real de alta de la partida, no del periodo histórico.
      const text = JSON.stringify({ ...snap, portfolio: { ...snap.portfolio, createdAt: null } });
      assert.doesNotMatch(text, SBX28_REAL_MONTH_RE);
      for (const t of SBX28_REAL_TICKERS) {
        assert.equal(text.includes(`"${t}"`), false, `no debe aparecer el ticker real ${t}`);
      }
      assert.equal(snap.result, null);
    });

    it('campaign_advance rechaza saltos distintos de 1 o 3 meses y finalizar antes de tiempo', async () => {
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-jump');
      for (const months of [0, -1, 2, 12, 22, 2.5, '3']) {
        const res = await sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, months });
        assert.equal(res.status, 400, `months=${String(months)} debería rechazarse`);
      }
      for (const body of [{ finish: true }, { months: 3, finish: true }, { simulatedMonth: 22, months: 1, finish: true }]) {
        const res = await sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, ...body });
        assert.equal(res.status, 400);
        assert.equal(sbx28_code(res), 'invalid_advance');
      }
      const st = await sbx21_callApi(store, 'GET', 'tok-a', { action: 'campaign_state', portfolioId: pid });
      assert.equal((st.body as sbx21_CampaignStateSnapshot).simulatedMonth, 1);
    });
  });

  describe('Partida o reto terminado', () => {
    it('máquina del tiempo: tras finalizar no admite compras, ventas ni avances', async () => {
      const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
      const pid = await sbx28_startCampaign(store, 'tok-a', 'sbx28-closed');
      const total = sbx28_HISTORY_LEVELS[0].durationMonths;
      await sbx28_advanceTo(store, 'tok-a', pid, total);
      const fin = await sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId: pid, finish: true });
      assert.equal(fin.status, 200);
      for (const body of [
        { action: 'campaign_buy', portfolioId: pid, ticker: 'CMP_GOLD', shares: 1, idempotencyKey: 'late-1' },
        { action: 'campaign_sell', portfolioId: pid, ticker: 'CMP_GOLD', sellAll: true, idempotencyKey: 'late-2' },
        { action: 'campaign_advance', portfolioId: pid, months: 1 },
        { action: 'campaign_advance', portfolioId: pid, finish: true },
      ]) {
        const res = await sbx21_callApi(store, 'POST', 'tok-a', body);
        assert.equal(res.status, 409, `${body.action} debería responder 409`);
        assert.equal(sbx28_code(res), 'portfolio_not_active');
      }
    });

    it('retos en vivo: tras endsAt no se puede abandonar para borrar un mal resultado y queda finalizado', async () => {
      const t0 = '2026-03-02T10:00:00.000Z';
      const h = sbx28_createLiveHarness({
        initialNowIso: t0,
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: {
          VWCE: Array.from({ length: 40 }, (_, d) => ({
            date: new Date(Date.parse('2026-03-02T00:00:00.000Z') + d * 86_400_000).toISOString(),
            price: d < 10 ? 100 : 60,
          })),
        },
      });
      const start = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_start',
        challengeId: 'live_2w',
        creationKey: 'sbx28-abandon',
      });
      const pid = (start.body as sbx25_LiveStartBody).portfolio.id;
      await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_buy',
        portfolioId: pid,
        ticker: 'VWCE',
        budget: 9000,
        idempotencyKey: 'sbx28-ab-b',
      });

      h.setNow('2026-03-20T10:00:00.000Z');
      const abandon = await sbx28_post(h.deps, 'tok-u1', { action: 'live_abandon', portfolioId: pid });
      assert.equal(abandon.status, 409);
      assert.equal(sbx28_code(abandon), 'challenge_finished');
      assert.equal(h.portfolios.get(pid)!.portfolio.status, 'finished');

      const late = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_sell',
        portfolioId: pid,
        ticker: 'VWCE',
        sellAll: true,
        idempotencyKey: 'sbx28-ab-s',
      });
      assert.equal(late.status, 409);
      assert.equal(sbx28_code(late), 'challenge_finished');
    });

    it('retos en vivo: un reto abandonado (archivado) no admite órdenes', async () => {
      const h = sbx28_createLiveHarness({
        initialNowIso: '2026-03-02T10:00:00.000Z',
        pricesByTicker: { VWCE: 100 },
        dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
      });
      const start = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_start',
        challengeId: 'live_3m',
        creationKey: 'sbx28-arch',
      });
      const pid = (start.body as sbx25_LiveStartBody).portfolio.id;
      const ab = await sbx28_post(h.deps, 'tok-u1', { action: 'live_abandon', portfolioId: pid });
      assert.equal(ab.status, 200);
      const res = await sbx28_post(h.deps, 'tok-u1', {
        action: 'live_buy',
        portfolioId: pid,
        ticker: 'VWCE',
        shares: 1,
        idempotencyKey: 'sbx28-arch-b',
      });
      assert.equal(res.status, 409);
    });
  });
});

describe('límite de tamaño del cuerpo de /api/sandbox', () => {
  it('rechaza con 413 un cuerpo ya procesado cuyo Content-Length supera 64 KB', async () => {
    const { readRequestJsonBody } = await import('../../api/sandbox.ts');
    const res = await readRequestJsonBody({
      headers: { 'content-length': String(70 * 1024) },
      body: { action: 'state' },
    } as never);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 413);
  });

  it('acepta un cuerpo pequeño', async () => {
    const { readRequestJsonBody } = await import('../../api/sandbox.ts');
    const res = await readRequestJsonBody({
      headers: { 'content-length': '20' },
      body: { action: 'state' },
    } as never);
    assert.equal(res.ok, true);
  });
});

// ─── Correcciones del QA de diciembre de 2026 ────────────────────────────────

const { isSameManualOrder: qa_isSameManualOrder } = await import('../../src/engine/sandbox/orders.ts');

/** Permite apagar y encender el histórico y los eventos corporativos del proveedor. */
function qa_withProviderSwitch(deps: sbx25_SandboxServiceDeps) {
  const down = { history: false, events: false };
  const { history, events } = deps;
  const wrapped: sbx25_SandboxServiceDeps = {
    ...deps,
    history: {
      async getDailyCloses(ticker, window) {
        if (down.history) {
          return { ok: false, code: 'history_unavailable', reason: `Sin histórico de ${ticker}.` };
        }
        return history!.getDailyCloses(ticker, window);
      },
    },
    events: {
      async getCorporateEvents(ticker, window) {
        if (down.events) {
          return { ok: false, code: 'events_unavailable', reason: `Sin eventos de ${ticker}.` };
        }
        return events!.getCorporateEvents(ticker, window);
      },
    },
  };
  return { deps: wrapped, down };
}

/** Hace fallar la próxima escritura del libro, con rechazo o con excepción, y deja pasar las demás. */
function qa_withFailingAppend(store: sbx21_SandboxStore) {
  const next: { failure: 'reject' | 'throw' | null } = { failure: null };
  const wrapped: sbx21_SandboxStore = {
    ...store,
    async appendOperations(input) {
      const { failure } = next;
      next.failure = null;
      if (failure === 'throw') throw new Error('Base de datos caída.');
      if (failure === 'reject') {
        return { ok: false, code: 'invalid_operation', reason: 'Base de datos caída.', idempotencyKey: null };
      }
      return store.appendOperations(input);
    },
  };
  return { store: wrapped, next };
}

describe('QA de diciembre de 2026 · Reto en vivo sin precios al cerrar', () => {
  const START = '2026-03-02T10:00:00.000Z';
  const AFTER_END = '2026-04-03T10:00:00.000Z';

  // VWRL cae un 30 % a mitad del reto y se recupera: con precios hay 1 estrella (rompe el límite de
  // caída); valorado a coste, sin precios, parecería que nunca cayó.
  const closes = (ticker: string) => [
    { date: '2026-03-02T00:00:00.000Z', price: 100 },
    { date: '2026-03-10T00:00:00.000Z', price: ticker === 'VWRL' ? 70 : 98 },
    { date: '2026-03-20T00:00:00.000Z', price: 101 },
    { date: '2026-03-31T00:00:00.000Z', price: 102 },
  ];

  async function startWithPosition() {
    const h = sbx28_createLiveHarness({
      initialNowIso: START,
      pricesByTicker: { VWRL: 100, VWCE: 100 },
      dailyClosesByTicker: { VWRL: closes('VWRL'), VWCE: closes('VWCE') },
      dividendsByTicker: {
        VWRL: [{ ticker: 'VWRL', exDate: '2026-03-16T00:00:00.000Z', amountPerShare: 0.5 }],
      },
    });
    const { deps, down } = qa_withProviderSwitch(h.deps);
    const start = await sbx28_post(deps, 'tok-u1', {
      action: 'live_start',
      challengeId: 'live_1m',
      creationKey: 'qa-live',
    });
    const portfolioId = (start.body as sbx25_LiveStartBody).portfolio.id;
    const buy = await sbx28_post(deps, 'tok-u1', {
      action: 'live_buy',
      portfolioId,
      ticker: 'VWRL',
      budget: 9_000,
      idempotencyKey: 'qa-live-buy',
    });
    assert.equal(buy.status, 200);
    h.setNow(AFTER_END);
    const open = () => sbx28_post(deps, 'tok-u1', { action: 'live_state', portfolioId });
    return { h, deps, down, portfolioId, open };
  }

  function assertPending(res: Sbx28Res, h: Awaited<ReturnType<typeof startWithPosition>>['h'], id: string) {
    assert.equal(res.status, 200);
    const body = res.body as sbx25_LiveStateBody;
    assert.equal(body.portfolio.status, 'active');
    assert.equal(body.hasEnded, true);
    assert.equal(body.canTrade, false);
    assert.equal(body.justFinished, false);
    assert.equal(body.result, null);
    const saved = h.portfolios.get(id)!.portfolio;
    assert.equal(saved.status, 'active');
    assert.equal(saved.stars ?? null, null);
    assert.equal(saved.scoreSummary ?? null, null);
  }

  it('sin histórico no fija estrellas; cuando vuelve, puntúa igual que si no hubiera fallado', async () => {
    const control = await startWithPosition();
    const controlBody = (await control.open()).body as sbx25_LiveStateBody;
    assert.equal(controlBody.portfolio.status, 'finished');
    assert.equal(controlBody.result!.score.stars, 1);

    const { h, down, portfolioId, open } = await startWithPosition();
    down.history = true;
    assertPending(await open(), h, portfolioId);
    assertPending(await open(), h, portfolioId);

    down.history = false;
    const recovered = await open();
    const body = recovered.body as sbx25_LiveStateBody;
    assert.equal(body.justFinished, true);
    assert.equal(body.portfolio.status, 'finished');
    assert.equal(body.result!.hasMissingPrices, false);
    assert.deepEqual(body.result!.score, controlBody.result!.score);
    assert.deepEqual(body.result!.userMetrics, controlBody.result!.userMetrics);
    assert.equal(h.portfolios.get(portfolioId)!.portfolio.stars, 1);
  });

  it('una respuesta correcta pero sin cierres también deja la evaluación pendiente', async () => {
    const { h, deps, portfolioId } = await startWithPosition();
    const emptyHistory: sbx25_SandboxServiceDeps = {
      ...deps,
      history: {
        async getDailyCloses(ticker) {
          return { ok: true, ticker, yahooSymbol: `${ticker}.DE`, currency: 'EUR', closes: [] };
        },
      },
    };
    assertPending(
      await sbx28_post(emptyHistory, 'tok-u1', { action: 'live_state', portfolioId }),
      h,
      portfolioId,
    );
  });

  it('sin eventos corporativos no registra un devengo a medias y el dividendo entra una vez al reintentar', async () => {
    const { h, down, portfolioId, open } = await startWithPosition();
    down.events = true;
    const pending = await open();
    assertPending(pending, h, portfolioId);
    const pendingOps = (pending.body as sbx25_LiveStateBody).operations;
    assert.deepEqual(pendingOps.map((op) => op.type), ['deposit', 'buy']);

    down.events = false;
    await open();
    const finalOps = ((await open()).body as sbx25_LiveStateBody).operations;
    assert.equal(finalOps.filter((op) => op.type === 'dividend').length, 1);
  });

  it('con la evaluación pendiente rechaza órdenes, y se puede abandonar para empezar otro igual', async () => {
    const { h, deps, down, portfolioId } = await startWithPosition();
    down.history = true;
    const late = await sbx28_post(deps, 'tok-u1', {
      action: 'live_sell',
      portfolioId,
      ticker: 'VWRL',
      sellAll: true,
      idempotencyKey: 'qa-live-late',
    });
    assert.equal(late.status, 409);
    assert.equal(sbx28_code(late), 'challenge_finished');
    assert.match((late.body as { reason: string }).reason, /pendiente/);

    const abandoned = await sbx28_post(deps, 'tok-u1', { action: 'live_abandon', portfolioId });
    assert.equal(abandoned.status, 200);
    assert.equal(h.portfolios.get(portfolioId)!.portfolio.status, 'archived');
    const again = await sbx28_post(deps, 'tok-u1', {
      action: 'live_start',
      challengeId: 'live_1m',
      creationKey: 'qa-live-2',
    });
    assert.equal(again.status, 201);
  });

  it('con precios disponibles, un reto vencido no se puede abandonar: se cierra y puntúa', async () => {
    const { h, deps, portfolioId } = await startWithPosition();
    const res = await sbx28_post(deps, 'tok-u1', { action: 'live_abandon', portfolioId });
    assert.equal(res.status, 409);
    assert.equal(sbx28_code(res), 'challenge_finished');
    assert.equal(h.portfolios.get(portfolioId)!.portfolio.status, 'finished');
  });
});

describe('QA de diciembre de 2026 · Avance de campaña con fallo al escribir', () => {
  async function startGame(brokerId: string) {
    const base = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
    const { store, next } = qa_withFailingAppend(base.store);
    const call = (method: 'GET' | 'POST', params: Record<string, unknown>) =>
      sbx21_callApi(store, method, 'tok-a', params);
    const start = await call('POST', {
      action: 'campaign_start',
      levelId: 'nivel_1',
      brokerId,
      creationKey: 'qa-cmp',
    });
    const portfolioId = (start.body as sbx21_CampaignStartResponseBody).portfolio.id;
    const read = async () =>
      (await call('GET', { action: 'campaign_state', portfolioId })).body as sbx21_CampaignStateSnapshot;
    return { ...base, call, next, portfolioId, read };
  }

  for (const failure of ['reject', 'throw'] as const) {
    it(`la siguiente lectura completa aportaciones y custodia una sola vez (${failure})`, async () => {
      const play = async (fail: boolean) => {
        const game = await startGame('traditional_bank');
        await game.call('POST', {
          action: 'campaign_buy',
          portfolioId: game.portfolioId,
          ticker: 'CMP_GLOBAL_EQUITY',
          budget: 5_000,
          idempotencyKey: 'qa-cmp-buy',
        });
        if (fail) game.next.failure = failure;
        const advance = await game.call('POST', {
          action: 'campaign_advance',
          portfolioId: game.portfolioId,
          months: 3,
        });
        return { game, advance };
      };

      const control = await play(false);
      assert.equal(control.advance.status, 200);
      const expected = await control.game.read();

      const broken = await play(true);
      assert.ok(broken.advance.status >= 400);
      const saved = broken.game.portfolios.get(broken.game.portfolioId)!;
      assert.equal(saved.simulated_month, 4, 'el mes ya quedó reservado');
      assert.equal(broken.game.operations.filter((op) => op.type === 'deposit').length, 1);

      const repaired = await broken.game.read();
      assert.equal(repaired.simulatedMonth, 4);
      assert.equal(repaired.state.cash, expected.state.cash);
      assert.equal(repaired.state.totalDeposited, 10_900);
      assert.deepEqual(
        repaired.operations.map((op) => op.idempotencyKey),
        expected.operations.map((op) => op.idempotencyKey),
      );
      assert.ok(repaired.operations.some((op) => op.idempotencyKey === 'custody:2000-Q1'));

      const again = await broken.game.read();
      assert.equal(again.operations.length, repaired.operations.length);
    });
  }

  it('una orden enviada sin leer antes ya cuenta con la aportación del mes', async () => {
    const game = await startGame('myinvestor');
    const order = (budget: number, key: string) =>
      game.call('POST', {
        action: 'campaign_buy',
        portfolioId: game.portfolioId,
        ticker: 'CMP_GLOBAL_EQUITY',
        budget,
        idempotencyKey: key,
      });
    assert.equal((await order(10_000, 'qa-all-in')).status, 200);
    game.next.failure = 'reject';
    await game.call('POST', { action: 'campaign_advance', portfolioId: game.portfolioId, months: 1 });

    const res = await order(250, 'qa-after-failure');
    assert.equal(res.status, 200);
    const { state } = res.body as sbx21_CampaignOrderResponseBody;
    assert.equal(state.totalDeposited, 10_300);
  });
});

describe('QA de diciembre de 2026 · Misma clave, distinta orden', () => {
  const countOrders = (operations: LedgerOperation[]) =>
    operations.filter((op) => op.type === 'buy' || op.type === 'sell').length;

  function assertRetry(res: Sbx28Res) {
    assert.equal(res.status, 200);
    assert.equal((res.body as { duplicate: boolean }).duplicate, true);
  }

  function assertConflict(res: Sbx28Res) {
    assert.equal(res.status, 409);
    assert.equal(sbx28_code(res), 'duplicate');
  }

  it('compara la cantidad pedida aunque el libro solo guarde participaciones', () => {
    const initialDeposit = deposit(10_000);
    const recordedBuy = buy('VWCE', 9.9876, 100, 1.2);
    const recordedSell = sell('VWCE', 9.9876, 110, 1.32);
    const operations: LedgerOperation[] = [initialDeposit, recordedBuy, recordedSell];
    const context = { brokerId: 'myinvestor', operations };
    const same = (recorded: LedgerOperation, request: Parameters<typeof qa_isSameManualOrder>[1]) =>
      qa_isSameManualOrder(recorded, request, context);

    const requoted = sbx28_quoteBrokerBuy(derive([deposit(10_000)]), {
      brokerId: 'myinvestor',
      ticker: 'VWCE',
      price: 100,
      budget: 1_000,
    });
    assert.ok(requoted.ok);
    const byBudget = buy('VWCE', requoted.quote.shares, 100, requoted.quote.fee);

    assert.equal(same(byBudget, { side: 'buy', ticker: 'VWCE', budget: 1_000 }), true);
    assert.equal(same(byBudget, { side: 'buy', ticker: 'VWCE', budget: 1_001 }), false);
    assert.equal(same(recordedBuy, { side: 'buy', ticker: 'VWCE', shares: 9.9876 }), true);
    assert.equal(same(recordedBuy, { side: 'buy', ticker: 'VWCE', shares: 9.9875 }), false);
    assert.equal(same(recordedBuy, { side: 'buy', ticker: 'IWDA', shares: 9.9876 }), false);
    assert.equal(same(recordedBuy, { side: 'sell', ticker: 'VWCE', shares: 9.9876 }), false);
    assert.equal(same(recordedSell, { side: 'sell', ticker: 'VWCE' }), true);
    assert.equal(same(initialDeposit, { side: 'buy', ticker: 'VWCE', shares: 1 }), false);
  });

  it('sandbox: el reintento devuelve la orden original aunque cambie el precio; otra cantidad da 409', async () => {
    const h = sbx28_createLiveHarness({
      initialNowIso: '2026-03-02T10:00:00.000Z',
      pricesByTicker: { VWCE: 100 },
      dailyClosesByTicker: {},
    });
    await sbx28_post(h.deps, 'tok-u1', {
      action: 'create',
      brokerId: 'myinvestor',
      initialCapital: 10_000,
      monthlyContribution: 0,
      creationKey: 'qa-idem',
    });
    const send = (body: Record<string, unknown>) => sbx28_post(h.deps, 'tok-u1', { ticker: 'VWCE', ...body });
    const orders = async () =>
      countOrders(((await send({ action: 'state' })).body as { operations: LedgerOperation[] }).operations);

    const first = await send({ action: 'buy', budget: 1_000, idempotencyKey: 'qa-b' });
    assert.equal(first.status, 200);
    h.setQuotePrice('VWCE', 120);
    assertRetry(await send({ action: 'buy', budget: 1_000, idempotencyKey: 'qa-b' }));
    assertConflict(await send({ action: 'buy', budget: 2_000, idempotencyKey: 'qa-b' }));
    assertConflict(await send({ action: 'buy', shares: 1, idempotencyKey: 'qa-b' }));
    assert.equal(await orders(), 1);

    assert.equal((await send({ action: 'sell', shares: 2, idempotencyKey: 'qa-s' })).status, 200);
    assertRetry(await send({ action: 'sell', shares: 2, idempotencyKey: 'qa-s' }));
    assertConflict(await send({ action: 'sell', sellAll: true, idempotencyKey: 'qa-s' }));

    assert.equal((await send({ action: 'sell', sellAll: true, idempotencyKey: 'qa-all' })).status, 200);
    assertRetry(await send({ action: 'sell', sellAll: true, idempotencyKey: 'qa-all' }));
    assertConflict(await send({ action: 'sell', shares: 1, idempotencyKey: 'qa-all' }));
    assert.equal(await orders(), 3);
  });

  it('sandbox: dos órdenes simultáneas con la misma clave y distinto importe dejan una y rechazan la otra', async () => {
    const h = sbx28_createLiveHarness({
      initialNowIso: '2026-03-02T10:00:00.000Z',
      pricesByTicker: { VWCE: 100 },
      dailyClosesByTicker: {},
    });
    await sbx28_post(h.deps, 'tok-u1', {
      action: 'create',
      brokerId: 'myinvestor',
      initialCapital: 10_000,
      monthlyContribution: 0,
      creationKey: 'qa-idem-race',
    });
    const order = (budget: number) =>
      sbx28_post(h.deps, 'tok-u1', { action: 'buy', ticker: 'VWCE', budget, idempotencyKey: 'qa-race' });
    const results = await Promise.all([order(1_000), order(2_000)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const state = await sbx28_post(h.deps, 'tok-u1', { action: 'state' });
    assert.equal(countOrders((state.body as { operations: LedgerOperation[] }).operations), 1);
  });

  it('campaña: el reintento sirve aunque la partida haya avanzado; otra cantidad da 409', async () => {
    const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
    const portfolioId = await sbx28_startCampaign(store, 'tok-a', 'qa-idem-cmp');
    const order = (extra: Record<string, unknown>) =>
      sbx21_callApi(store, 'POST', 'tok-a', {
        action: 'campaign_buy',
        portfolioId,
        ticker: 'CMP_GLOBAL_EQUITY',
        idempotencyKey: 'qa-c',
        ...extra,
      });
    assert.equal((await order({ budget: 1_000 })).status, 200);
    await sbx28_advanceTo(store, 'tok-a', portfolioId, 2);
    assertRetry(await order({ budget: 1_000 }));
    assertConflict(await order({ budget: 1_500 }));
    const state = await sbx21_callApi(store, 'GET', 'tok-a', { action: 'campaign_state', portfolioId });
    assert.equal(countOrders((state.body as sbx21_CampaignStateSnapshot).operations), 1);
  });

  it('retos en vivo: misma clave y otra cantidad da 409 sin operar', async () => {
    const h = sbx28_createLiveHarness({
      initialNowIso: '2026-03-02T10:00:00.000Z',
      pricesByTicker: { VWCE: 100 },
      dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
    });
    const start = await sbx28_post(h.deps, 'tok-u1', {
      action: 'live_start',
      challengeId: 'live_1m',
      creationKey: 'qa-idem-live',
    });
    const portfolioId = (start.body as sbx25_LiveStartBody).portfolio.id;
    const order = (extra: Record<string, unknown>) =>
      sbx28_post(h.deps, 'tok-u1', {
        action: 'live_buy',
        portfolioId,
        ticker: 'VWCE',
        idempotencyKey: 'qa-l',
        ...extra,
      });
    assert.equal((await order({ shares: 10 })).status, 200);
    assertRetry(await order({ shares: 10 }));
    assertConflict(await order({ shares: 11 }));
    const state = await sbx28_post(h.deps, 'tok-u1', { action: 'live_state', portfolioId });
    assert.equal(countOrders((state.body as sbx25_LiveStateBody).operations), 1);
  });
});

describe('QA de diciembre de 2026 · Reglas de campaña en el servidor', () => {
  it('rechaza avanzar 3 meses cuando quedan 2 y no mueve la partida', async () => {
    const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
    const portfolioId = await sbx28_startCampaign(store, 'tok-a', 'qa-adv');
    const { totalMonths } = await sbx28_advanceTo(store, 'tok-a', portfolioId, 1);
    await sbx28_advanceTo(store, 'tok-a', portfolioId, totalMonths - 2);
    const advance = (months: number) =>
      sbx21_callApi(store, 'POST', 'tok-a', { action: 'campaign_advance', portfolioId, months });

    const rejected = await advance(3);
    assert.equal(rejected.status, 400);
    assert.equal(sbx28_code(rejected), 'invalid_advance');
    const state = await sbx21_callApi(store, 'GET', 'tok-a', { action: 'campaign_state', portfolioId });
    assert.equal((state.body as sbx21_CampaignStateSnapshot).simulatedMonth, totalMonths - 2);

    assert.equal((await advance(1)).status, 200);
    assert.equal((await advance(1)).status, 200);
  });

  it('solo confirmArchive: true archiva la partida en curso', async () => {
    const { store, portfolios } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
    const portfolioId = await sbx28_startCampaign(store, 'tok-a', 'qa-arch-1');
    const startOther = (confirmArchive: unknown) =>
      sbx21_callApi(store, 'POST', 'tok-a', {
        action: 'campaign_start',
        levelId: 'nivel_1',
        creationKey: 'qa-arch-2',
        confirmArchive,
      });
    for (const value of [undefined, false, 'true', 1]) {
      const res = await startOther(value);
      assert.equal(res.status, 409);
      assert.equal(sbx28_code(res), 'active_portfolio_exists');
      assert.equal(portfolios.get(portfolioId)!.status, 'active');
    }
    assert.equal((await startOther(true)).status, 201);
    assert.equal(portfolios.get(portfolioId)!.status, 'archived');
  });

  it('una creationKey ya usada con otro bróker da 409 en la campaña y en los retos en vivo', async () => {
    const { store } = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
    const startLevel = (brokerId: string) =>
      sbx21_callApi(store, 'POST', 'tok-a', {
        action: 'campaign_start',
        levelId: 'nivel_1',
        brokerId,
        creationKey: 'qa-broker',
      });
    const h = sbx28_createLiveHarness({
      initialNowIso: '2026-03-02T10:00:00.000Z',
      pricesByTicker: { VWCE: 100 },
      dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
    });
    const startChallenge = (brokerId: string) =>
      sbx28_post(h.deps, 'tok-u1', {
        action: 'live_start',
        challengeId: 'live_1m',
        brokerId,
        creationKey: 'qa-broker',
      });

    for (const start of [startLevel, startChallenge]) {
      assert.equal((await start('myinvestor')).status, 201);
      const same = await start('myinvestor');
      assert.equal(same.status, 200);
      assert.equal((same.body as { created: boolean }).created, false);
      const other = await start('traderepublic');
      assert.equal(other.status, 409);
      assert.equal(sbx28_code(other), 'duplicate');
    }
  });
});

describe('QA de diciembre de 2026 · Dividendo publicado después de vender', () => {
  const EX = '2026-06-10T07:00:00.000Z';

  it('el libro lo admite solo si se tenían participaciones antes de la fecha ex', () => {
    const base = [at(deposit(5000), '2026-05-01T09:00:00.000Z')];
    const late: DividendOperation = { ...dividend('VWRL', 5), executedAt: EX, exDate: EX };
    const roundTrip = (buyAt: string, sellAt: string): LedgerOperation[] => [
      ...base,
      at(buy('VWRL', 10, 100), buyAt),
      at(sell('VWRL', 10, 100), sellAt),
    ];

    const soldAfterEx = roundTrip('2026-05-02T09:00:00.000Z', '2026-06-11T09:00:00.000Z');
    const paid = appendOperation(soldAfterEx, late);
    assert.ok(paid.ok);
    if (paid.ok) {
      assert.deepEqual(paid.state.positions, []);
      assert.equal(paid.state.totalDividendsNet, 4.05);
    }
    assert.equal(derive([...soldAfterEx, late]).totalDividendsNet, 4.05);

    const withoutRight = [
      base,
      roundTrip('2026-05-02T09:00:00.000Z', '2026-06-09T09:00:00.000Z'),
      roundTrip('2026-06-10T09:00:00.000Z', '2026-06-11T09:00:00.000Z'),
    ];
    for (const ops of withoutRight) expectReject(appendOperation(ops, late), 'insufficient_shares');
  });

  it('se abona una vez al abrir; ni reabrir ni recomprar lo vuelven a cobrar', async () => {
    const store = sbx11_createTestStore();
    const vwrl = { meta: { currency: 'EUR', symbol: 'VWRL.AS' }, events: { dividends: [] } };
    const charts: Record<string, sbx11_YahooChartLike> = { 'VWRL.AS': vwrl };
    const { quoteProvider, eventsProvider } = sbx11_makeProviders({
      quotes: {
        'VWRL.AS': {
          regularMarketPrice: 100,
          currency: 'EUR',
          regularMarketTime: '2026-05-05T10:00:00.000Z',
          marketState: 'REGULAR',
        },
      },
      charts,
    });
    const call = async (now: string, body: Record<string, unknown> | null) => {
      const res = await sbx11_serviceMod.handleSandboxRequest(
        {
          method: body ? 'POST' : 'GET',
          authorizationHeader: 'Bearer tok-ana',
          query: body ? {} : { action: 'state' },
          ...(body ? { body } : {}),
        },
        { store, quotes: quoteProvider, events: eventsProvider, now: () => now },
      );
      assert.ok(res.status === 200 || res.status === 201, JSON.stringify(res.body));
      return res.body as Extract<sbx11_SandboxStateResponseBody, { portfolio: object }>;
    };

    await call('2026-05-04T10:00:00.000Z', {
      action: 'create',
      brokerId: 'myinvestor',
      initialCapital: 5000,
      monthlyContribution: 0,
      creationKey: 'qa-div-tarde',
    });
    await call('2026-05-05T10:00:00.000Z', { action: 'buy', ticker: 'VWRL', shares: 10, idempotencyKey: 'qa-div-b1' });
    // La fecha ex fue el día 10, pero el proveedor todavía no la ha publicado cuando vende todo el 11.
    const sold = await call('2026-06-11T10:00:00.000Z', { action: 'sell', ticker: 'VWRL', idempotencyKey: 'qa-div-s1' });
    assert.deepEqual(sold.state.positions, []);
    assert.equal(sold.state.totalDividendsNet, 0);

    charts['VWRL.AS'] = { ...vwrl, events: { dividends: [{ date: EX, amount: 0.5 }] } };
    const opened = await call('2026-06-12T10:00:00.000Z', null);
    assert.equal(opened.accrual.appliedCount, 1);
    assert.deepEqual(opened.accrual.warnings, []);
    assert.equal(opened.state.cash, roundEur(sold.state.cash + 4.05));
    const credited = opened.operations.filter((op): op is DividendOperation => op.type === 'dividend');
    assert.equal(credited.length, 1);
    assert.equal(credited[0].amount, 5);
    assert.equal(credited[0].netAmount, 4.05);
    assert.equal(credited[0].executedAt, EX);

    const reopened = await call('2026-06-13T10:00:00.000Z', null);
    assert.equal(reopened.accrual.appliedCount, 0);
    assert.equal(reopened.state.cash, opened.state.cash);

    await call('2026-06-15T10:00:00.000Z', { action: 'buy', ticker: 'VWRL', shares: 5, idempotencyKey: 'qa-div-b2' });
    const rebought = await call('2026-06-16T10:00:00.000Z', null);
    assert.equal(rebought.accrual.appliedCount, 0);
    assert.equal(rebought.state.totalDividendsNet, 4.05);
  });
});

// ─── Avisos de la máquina del tiempo: el nombre de la clase, nunca su código ─

describe('Avisos de la máquina del tiempo · nombre de la clase de activo', () => {
  const HELD = 10;
  const ASKED = 12.5;

  /** Partida en el mes 1 con sus instrumentos tal como los recibe la pantalla (código y nombre). */
  async function startGame(key: string) {
    const mem = sbx28_createCampaignStore({ 'tok-a': 'user-a' });
    const portfolioId = await sbx28_startCampaign(mem.store, 'tok-a', key);
    const read = () => sbx28_advanceTo(mem.store, 'tok-a', portfolioId, 1);
    let orders = 0;
    const order = (action: 'campaign_buy' | 'campaign_sell', extra: Record<string, unknown>) =>
      sbx21_callApi(mem.store, 'POST', 'tok-a', {
        action,
        portfolioId,
        idempotencyKey: `${key}-${++orders}`,
        ...extra,
      });
    return { ...mem, portfolioId, read, order };
  }

  const reasonOf = (res: { body: unknown }): string => (res.body as { reason: string }).reason;

  it('vender de más o sin tener nada cita el nombre de la pantalla, en el servidor y en la vista previa', async () => {
    const game = await startGame('avisos-venta');
    const { assets, portfolio } = await game.read();
    assert.equal(assets.length, Object.keys(CAMPAIGN_ASSET_LABELS).length);

    for (const { ticker, label, currentPrice } of assets) {
      const assertSellRejected = async (expected: string) => {
        const res = await game.order('campaign_sell', { ticker, shares: ASKED });
        assert.equal(res.status, 422);
        assert.equal(sbx28_code(res), 'insufficient_shares');
        assert.equal(reasonOf(res), expected);

        const preview = quoteBrokerSell(
          (await game.read()).state,
          { brokerId: portfolio.brokerId, ticker, price: currentPrice, shares: ASKED },
          { tickerLabel: scoring.getCampaignTickerLabel },
        );
        expectReject(preview, 'insufficient_shares');
        if (!preview.ok) assert.equal(preview.reason, expected);
      };

      await assertSellRejected(`No tienes participaciones de ${label} para vender.`);
      assert.equal((await game.order('campaign_buy', { ticker, shares: HELD })).status, 200);
      await assertSellRejected(`Solo tienes 10 participaciones de ${label} y quieres vender 12,5.`);
    }
  });

  it('el panel de la partida pide todos sus presupuestos con los nombres de la campaña', async () => {
    const source = await fsPromises.readFile(
      pathMod.resolve(testDir, '../../src/features/campana/components/CampanaPlayPanel.tsx'),
      'utf8',
    );
    const calls = source.split(/= quoteBroker(?:Buy|Sell)\(/).slice(1);
    assert.equal(calls.length, 3);
    for (const call of calls) {
      assert.match(call.slice(0, call.indexOf(');')), /tickerLabel: getCampaignTickerLabel/);
    }
  });

  it('un instrumento desconocido se rechaza sin repetir el código recibido', async () => {
    const game = await startGame('avisos-instrumento');
    for (const extra of [{ ticker: 'CMP_OTRO' }, { assetClass: 'CMP_GOLD' }]) {
      for (const action of ['campaign_buy', 'campaign_sell'] as const) {
        const res = await game.order(action, { ...extra, shares: 1 });
        assert.equal(res.status, 400);
        assert.equal(sbx28_code(res), 'unknown_ticker');
        assert.doesNotMatch(JSON.stringify(res.body), /CMP_/);
      }
    }
  });

  it('el aviso de un libro inconsistente tampoco enseña el código', async () => {
    const game = await startGame('avisos-libro');
    const row = game.operations[0];
    const openArchived = async (ticker: string) => {
      const broken = {
        ...row,
        id: `rota-${ticker}`,
        idempotency_key: `rota-${ticker}`,
        type: 'sell' as const,
        ticker,
        shares: 1,
        price: 100,
        amount: 100,
      };
      game.portfolios.get(game.portfolioId)!.status = 'archived';
      game.operations.splice(1, Infinity, broken);
      return sbx21_callApi(game.store, 'GET', 'tok-a', {
        action: 'campaign_state',
        portfolioId: game.portfolioId,
      });
    };

    const known = await openArchived('CMP_GOLD');
    assert.equal(known.status, 500);
    assert.equal(sbx28_code(known), 'corrupted_ledger');
    assert.match(reasonOf(known), /No tienes participaciones de Oro para vender\.$/);

    const unknown = await openArchived('CMP_OTRO');
    assert.equal(sbx28_code(unknown), 'corrupted_ledger');
    assert.doesNotMatch(reasonOf(unknown), /CMP_/);
  });

  it('el sandbox y los retos en vivo siguen citando el ticker real', async () => {
    const h = sbx28_createLiveHarness({
      initialNowIso: '2026-03-02T10:00:00.000Z',
      pricesByTicker: { VWCE: 100 },
      dailyClosesByTicker: { VWCE: [{ date: '2026-03-02T00:00:00.000Z', price: 100 }] },
    });
    const sandbox = await sbx28_post(h.deps, 'tok-u1', {
      action: 'create',
      brokerId: 'myinvestor',
      initialCapital: 10_000,
      monthlyContribution: 0,
      creationKey: 'avisos-sandbox',
    });
    const live = await sbx28_post(h.deps, 'tok-u1', {
      action: 'live_start',
      challengeId: 'live_1m',
      creationKey: 'avisos-reto',
    });

    for (const [prefix, started] of [
      ['', sandbox],
      ['live_', live],
    ] as const) {
      const portfolioId = (started.body as { portfolio: { id: string } }).portfolio.id;
      const order = (side: 'buy' | 'sell', shares: number, key: string) =>
        sbx28_post(h.deps, 'tok-u1', {
          action: `${prefix}${side}`,
          portfolioId,
          ticker: 'VWCE',
          shares,
          idempotencyKey: `avisos-${prefix}${key}`,
        });

      const empty = await order('sell', ASKED, 's1');
      assert.equal(reasonOf(empty), 'No tienes participaciones de VWCE para vender.');
      assert.equal((await order('buy', HELD, 'b1')).status, 200);
      const tooMany = await order('sell', ASKED, 's2');
      assert.equal(sbx28_code(tooMany), 'insufficient_shares');
      assert.equal(reasonOf(tooMany), 'Solo tienes 10 participaciones de VWCE y quieres vender 12,5.');
    }
  });
});
