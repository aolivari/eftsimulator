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
