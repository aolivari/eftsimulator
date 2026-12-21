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
      const level2008 = getCampaignHistoryLevel('2008');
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
        '2008': { global_equity: 0.6, bonds: 0.4 },
        '2011': { global_equity: 0.6, bonds: 0.4 },
        '2013-2017': { global_equity: 1 },
        '2020': { global_equity: 1 },
        '2022': { global_equity: 0.5, gold: 0.25, cash: 0.25 },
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
          ['2008', true, 0, false],
          ['2011', false, 0, false],
          ['2013-2017', false, 0, false],
          ['2020', false, 0, false],
          ['2022', false, 0, false],
        ],
      );
      assert.equal(isCampaignLevelUnlocked('2008', {}), true);
      assert.equal(isCampaignLevelUnlocked('2011', {}), false);
      assert.equal(isCampaignLevelUnlocked('inexistente', {}), false);
      assert.equal(nextUnlockedCampaignLevel({}), '2008');
      assert.deepEqual(totalCampaignStars({}), { earned: 0, maxPossible: 15 });
    });

    it('0 estrellas (partida a medias) no desbloquea el siguiente nivel; 1 estrella o más sí', () => {
      assert.equal(isCampaignLevelUnlocked('2011', { '2008': 0 }), false);
      assert.equal(isCampaignLevelUnlocked('2011', { '2008': 1 }), true);
      assert.equal(isCampaignLevelUnlocked('2013-2017', { '2008': 1 }), false);

      const partial = { '2008': 2 as const, '2011': 1 as const, '2013-2017': 3 as const };
      assert.equal(isCampaignLevelUnlocked('2020', partial), true);
      assert.equal(isCampaignLevelUnlocked('2022', partial), false);
      assert.equal(nextUnlockedCampaignLevel(partial), '2020');
      assert.deepEqual(totalCampaignStars(partial), { earned: 6, maxPossible: 15 });

      const allDone = { ...partial, '2020': 1 as const, '2022': 2 as const };
      assert.equal(isCampaignLevelUnlocked('2022', allDone), true);
      assert.equal(nextUnlockedCampaignLevel(allDone), null);
      assert.deepEqual(totalCampaignStars(allDone), { earned: 9, maxPossible: 15 });
    });

    it('no permite saltos en la cadena si un nivel previo no tiene estrellas', () => {
      const broken = { '2008': 0 as const, '2011': 3 as const };
      const progress = buildCampaignProgress(broken);
      assert.equal(progress[0].unlocked, true);
      assert.equal(progress[1].unlocked, false);
      assert.equal(progress[2].unlocked, false);
    });

    it('bestStarsByLevel conserva el mejor resultado aunque se repita un nivel con peor puntuación', () => {
      const best = bestStarsByLevel([
        { levelId: '2008', stars: 1 },
        { levelId: '2008', stars: 3 },
        { levelId: '2008', stars: 0 },
        { levelId: '2011', stars: 2 },
      ]);
      assert.deepEqual(best, { '2008': 3, '2011': 2 });
      assert.equal(isCampaignLevelUnlocked('2013-2017', best), true);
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
