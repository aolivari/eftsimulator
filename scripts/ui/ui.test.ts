// Tests de las reglas que deciden lo que enseña la interfaz: importes escritos a mano y cambio de cuenta.
// No montan componentes ni necesitan DOM; el aspecto y los clics se comprueban en el navegador.
// Ejecutar con: npm run test:ui
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INITIAL_CAPITAL_LIMITS,
  MONTHLY_CONTRIBUTION_LIMITS,
} from '../../src/features/sandbox/constants/createLimits.ts';
import { parseOrderAmount } from '../../src/shared/utils/parseNumberInput.ts';
import { accountScopeKey, createRequestGuard } from '../../src/shared/utils/accountScope.ts';
import type { RequestGuard } from '../../src/shared/utils/accountScope.ts';
import { parseNumberInput } from '../../src/shared/utils/parseNumberInput.ts';

const readSource = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('Alta del sandbox: importes escritos a mano (B5)', () => {
  const capital = (raw: string) => parseNumberInput(raw, INITIAL_CAPITAL_LIMITS);
  const monthly = (raw: string) => parseNumberInput(raw, MONTHLY_CONTRIBUTION_LIMITS);

  it('rechaza un capital de 0, vacío, negativo, con letras o por encima de 100 millones', () => {
    const cases: Array<[string, string]> = [
      ['0', 'below_min'],
      ['0,00', 'below_min'],
      ['0,004', 'below_min'],
      ['', 'below_min'],
      ['   ', 'below_min'],
      ['-5', 'below_min'],
      ['-1.000', 'below_min'],
      ['200000000', 'above_max'],
      ['100.000.000,01', 'above_max'],
      ['abc', 'not_a_number'],
      ['12abc', 'not_a_number'],
      ['1e5', 'not_a_number'],
      ['10 000', 'not_a_number'],
      ['1.2.3', 'not_a_number'],
      ['1,000,000', 'not_a_number'],
    ];
    for (const [raw, issue] of cases) {
      assert.deepEqual(capital(raw), { ok: false, issue }, `«${raw}»`);
    }
  });

  it('admite un capital válido, también con puntos de miles o decimales con coma', () => {
    const cases: Array<[string, number]> = [
      ['10000', 10_000],
      ['10.000', 10_000],
      [' 10.000 ', 10_000],
      ['1.234,56', 1234.56],
      ['1234,56', 1234.56],
      ['1234.56', 1234.56],
      ['0,01', 0.01],
      ['100.000.000', 100_000_000],
    ];
    for (const [raw, value] of cases) {
      assert.deepEqual(capital(raw), { ok: true, value }, `«${raw}»`);
    }
  });

  it('la aportación mensual admite 0 o vacío, pero no negativos, letras ni más de 100 millones', () => {
    assert.deepEqual(monthly('0'), { ok: true, value: 0 });
    assert.deepEqual(monthly(''), { ok: true, value: 0 });
    assert.deepEqual(monthly('300'), { ok: true, value: 300 });
    assert.deepEqual(monthly('-1'), { ok: false, issue: 'below_min' });
    assert.deepEqual(monthly('200000000'), { ok: false, issue: 'above_max' });
    assert.deepEqual(monthly('300 €'), { ok: false, issue: 'not_a_number' });
  });

  it('el formulario aplica esos límites y rechaza en lugar de ajustar en silencio', () => {
    const form = readSource('src/features/sandbox/components/SandboxCreateForm.tsx');
    const inputs = form.split('<BufferedNumberInput').slice(1).map((part) => part.split('/>')[0]);
    assert.equal(inputs.length, 2);
    for (const input of inputs) assert.match(input, /invalidMode="reject"/);
    assert.match(inputs[0], /\{\.\.\.INITIAL_CAPITAL_LIMITS\}/);
    assert.match(inputs[1], /\{\.\.\.MONTHLY_CONTRIBUTION_LIMITS\}/);
  });
});

describe('Cambio de cuenta sin recargar', () => {
  it('cada cuenta, y la sesión cerrada, tienen su propia clave de montaje', () => {
    const keys = [accountScopeKey('user-a'), accountScopeKey(null), accountScopeKey('user-b')];
    assert.equal(new Set(keys).size, 3);
    assert.equal(accountScopeKey(undefined), accountScopeKey(null));
    // Al renovar el token cambia el objeto de sesión, no la cuenta: la vista no se reinicia.
    assert.equal(accountScopeKey('user-a'), keys[0]);
  });

  it('Sandbox y Campaña montan sus datos con la clave de la cuenta', () => {
    for (const path of [
      'src/features/sandbox/components/SandboxView.tsx',
      'src/features/campana/components/CampanaView.tsx',
    ]) {
      assert.match(readSource(path), /key=\{accountScopeKey\(auth\.user\?\.id\)\}/, path);
    }
  });

  it('el formulario de acceso se desmonta al cerrarse, con el email y la contraseña escritos', () => {
    const source = readSource('src/features/cuentas/components/AuthModal.tsx');
    assert.match(source, /return isOpen \? <AuthForm /);
  });

  it('una respuesta que llega tarde no pisa lo que ya se ve', async () => {
    const shown: string[] = [];
    const load = async (guard: RequestGuard, response: Promise<string>) => {
      const isCurrent = guard.start();
      const data = await response;
      if (isCurrent()) shown.push(data);
    };
    const later = <T,>(value: T, ms: number) =>
      new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

    // La vista de A se desmonta (y cancela) con su petición a medias; la de B estrena guarda.
    const guardA = createRequestGuard();
    const pendingA = load(guardA, later('cartera de A', 15));
    guardA.cancel();
    const guardB = createRequestGuard();
    await Promise.all([pendingA, load(guardB, later('cartera de B', 1))]);
    assert.deepEqual(shown, ['cartera de B']);

    // Dentro de la misma cuenta, solo cuenta la última petición.
    await Promise.all([
      load(guardB, later('respuesta vieja', 15)),
      load(guardB, later('respuesta nueva', 1)),
    ]);
    assert.deepEqual(shown, ['cartera de B', 'respuesta nueva']);
  });
});

describe('Fichas de órdenes: cantidad escrita a mano', () => {
  const check = (cases: Array<[string, number | null]>) => {
    for (const [raw, amount] of cases) assert.equal(parseOrderAmount(raw), amount, `«${raw}»`);
  };

  it('en un importe, el punto separa miles y la coma, decimales', () => {
    check([
      ['1.000', 1000],
      ['1.234,56', 1234.56],
      ['1.000.000,5', 1_000_000.5],
      ['1000', 1000],
      ['1234,56', 1234.56],
      ['1234.56', 1234.56],
    ]);
  });

  it('en participaciones, 1.250 también son 1250 y no se pierde ningún decimal', () => {
    check([
      ['1.250', 1250],
      ['1.250,1234', 1250.1234],
      ['1,25', 1.25],
      ['1.25', 1.25],
      ['2,5000', 2.5],
      ['2.5000', 2.5],
      ['0,0001', 0.0001],
      // Con un 0 delante no puede ser de miles.
      ['0.125', 0.125],
      // No se redondea: el quinto decimal lo rechaza el libro, con su motivo.
      ['1,23456', 1.23456],
    ]);
  });

  it('los espacios interiores se siguen admitiendo', () => {
    check([['1 000', 1000], [' 1 234,56 ', 1234.56], ['1\u00a0000', 1000]]);
  });

  it('vacío, cero, negativo o lo que no es un número no preparan ninguna orden', () => {
    for (const raw of ['', '   ', '0', '0,00', '-5', '-1.000', 'abc', '1.000 €', '1e5', '1.2.3', '1,000,000', '1.', '-']) {
      assert.equal(parseOrderAmount(raw), null, `«${raw}»`);
    }
  });

  it('lo que escriben los botones de la ficha se lee tal cual', () => {
    for (const preset of [300, 500, 1_000, 2_500, 5_000]) assert.equal(parseOrderAmount(String(preset)), preset);
    // «Toda la posición» usa coma decimal y no pone puntos de miles.
    for (const held of [0.0001, 1.125, 7.5412, 12, 1250, 1234.5678]) {
      assert.equal(parseOrderAmount(String(held).replace('.', ',')), held);
    }
  });

  it('las tres fichas leen igual lo que se ve (compra y venta) y lo que se envía', () => {
    for (const path of [
      'src/features/sandbox/components/SandboxMarketPanel.tsx',
      'src/features/campana/components/CampanaPlayPanel.tsx',
      'src/features/campana/components/CampanaLivePanel.tsx',
    ]) {
      const source = readSource(path);
      assert.equal(source.split('parseOrderAmount(').length - 1, 3, path);
      assert.doesNotMatch(source, /replace\(',', '\.'\)|parseFloat\(|Number\(raw/, path);
    }
  });
});
