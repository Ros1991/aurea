import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FinBill, FinCategory, FinSettings, GoalMove } from '../../../shared/finance';
import type { Db } from '../../db';
import {
  createCalc,
  type CalcBillMonth,
  type CalcEntry,
  type CalcGoal,
  type CalcInstallment,
  type FinanceData,
} from '../calc';
import { addGoalMove, createGoal, deleteGoal, deleteGoalMove, listGoalMoves, updateGoal } from '../goals';
import { buildSummary } from '../routes';
import { ensureSetup, setSalaryForecast, updateSettings } from '../store';
import { addUser, testDb } from './helpers';

// Metas e reserva, o relatório por categoria e a visão dos próximos meses.

const SETTINGS: FinSettings = {
  startDate: '2027-01-01',
  openingBalance: 500000,
  openingSet: true,
  setupDone: true,
  closingDay: 10,
  dueDay: 20,
  salaryDay: 10,
  everydayEstimate: null,
};

const category = (id: string, kind: FinCategory['kind'], system: FinCategory['system'] = null): FinCategory => ({
  id,
  name: id,
  kind,
  system,
  archived: false,
  position: 0,
});

const CATEGORIES = [category('salario', 'receita', 'salario'), category('comida', 'despesa'), category('casa', 'despesa')];

let nextId = 0;

function entry(partial: Partial<CalcEntry> & Pick<CalcEntry, 'source' | 'date' | 'amount'>): CalcEntry {
  return {
    id: `e${nextId++}`,
    postedOn: partial.source === 'conta' ? partial.date : null,
    invoiceMonth: null,
    matchKey: '',
    categoryId: null,
    installmentId: null,
    parcel: null,
    billMonthId: null,
    invoicePaid: null,
    ...partial,
  };
}

/** Salário de R$ 5.000 todo mês, para os números das metas aparecerem sozinhos. */
function data(partial: Partial<FinanceData> = {}): FinanceData {
  return {
    settings: SETTINGS,
    categories: CATEGORIES,
    entries: [],
    installments: [],
    bills: [],
    billMonths: [],
    invoices: [],
    salaries: new Map([['2027-01', 500000]]),
    cardKnownUntil: null,
    ...partial,
  };
}

const bill = (id: string, amount: number, partial: Partial<FinBill> = {}): FinBill => ({
  id,
  name: id,
  kind: 'fixa',
  amount,
  dueDay: 5,
  dueMonth: null,
  firstMonth: '2027-01',
  lastMonth: null,
  payWith: 'conta',
  pattern: '',
  categoryId: null,
  active: true,
  ...partial,
});

const billMonth = (billId: string, month: string): CalcBillMonth => ({
  id: `${billId}-${month}`,
  billId,
  month,
  dueDate: `${month}-05`,
  amount: null,
  paidManual: false,
  skipped: false,
  taskDone: false,
});

const goal = (id: string, partial: Partial<CalcGoal> = {}): CalcGoal => ({
  id,
  kind: 'meta',
  name: id,
  target: 300000,
  months: null,
  targetMonth: null,
  monthly: 50000,
  archived: false,
  ...partial,
});

const move = (goalId: string, date: string, amount: number, opening = false): GoalMove => ({
  id: `m${nextId++}`,
  goalId,
  date,
  amount,
  note: '',
  opening,
});

test('guardar por mês sai do livre; no mês que passou vale o que foi guardado de verdade', () => {
  const calc = createCalc(
    data({
      goals: [goal('viagem', { targetMonth: '2027-08' })],
      goalMoves: [move('viagem', '2027-02-10', 40000)],
    }),
    '2027-03-15',
  );

  // Março (mês atual): o plano de R$ 500 já está separado, mesmo antes de guardar.
  const march = calc.monthSummary('2027-03');
  assert.equal(march.saving, 50000);
  assert.equal(march.budget, 450000);
  assert.equal(march.free, 450000);
  // O resultado do mês não muda: guardar não é gasto.
  assert.equal(march.result, 500000);

  // Fevereiro já passou: conta o que ela guardou (R$ 400), não o plano.
  assert.equal(calc.monthSummary('2027-02').saving, 40000);
  assert.equal(calc.monthSummary('2027-01').saving, 0);

  const [view] = calc.goalsView().goals;
  assert.equal(view.saved, 40000);
  assert.equal(view.missing, 260000);
  assert.equal(view.percent, 13);
  assert.equal(view.savedThisMonth, 0);
  // Faltam R$ 2.600 e seis meses (março a agosto): R$ 433,34 por mês.
  assert.equal(view.suggested, 43334);
  // Guardando R$ 500 por mês, chega em agosto.
  assert.equal(view.reachMonth, '2027-08');
  assert.equal(view.done, false);
});

test('guardar mais do que o plano pesa o que foi guardado; retirar devolve ao livre', () => {
  const goals = [goal('viagem')];
  const above = createCalc(data({ goals, goalMoves: [move('viagem', '2027-03-05', 70000)] }), '2027-03-15');
  assert.equal(above.monthSummary('2027-03').saving, 70000);
  assert.equal(above.monthSummary('2027-03').free, 430000);
  assert.equal(above.goalsView().goals[0].savedThisMonth, 70000);

  const withdrawn = createCalc(
    data({ goals, goalMoves: [move('viagem', '2027-03-05', 70000), move('viagem', '2027-03-10', -20000)] }),
    '2027-03-15',
  );
  assert.equal(withdrawn.monthSummary('2027-03').saving, 50000);
  assert.equal(withdrawn.goalsView().goals[0].saved, 50000);

  // Guardou menos que o plano: o plano inteiro continua separado até o fim do mês.
  const below = createCalc(data({ goals, goalMoves: [move('viagem', '2027-03-05', 20000)] }), '2027-03-15');
  assert.equal(below.monthSummary('2027-03').saving, 50000);
});

test('o plano mensal para quando a meta é alcançada', () => {
  const calc = createCalc(
    data({
      goals: [goal('notebook', { target: 100000 })],
      // O que já estava guardado quando a meta foi criada não conta como depósito do mês.
      goalMoves: [move('notebook', '2027-03-01', 80000, true)],
    }),
    '2027-03-15',
  );
  // Faltam R$ 200: é só isso que sai do livre em março, e nada depois.
  assert.deepEqual(
    calc.outlook(3).map((m) => [m.month, m.saving, m.budget]),
    [
      ['2027-03', 20000, 480000],
      ['2027-04', 0, 500000],
      ['2027-05', 0, 500000],
    ],
  );
  const [view] = calc.goalsView().goals;
  assert.equal(view.savedThisMonth, 0);
  assert.equal(view.reachMonth, '2027-03');

  const done = createCalc(
    data({ goals: [goal('notebook', { target: 100000 })], goalMoves: [move('notebook', '2027-02-01', 100000)] }),
    '2027-03-15',
  );
  assert.equal(done.monthSummary('2027-03').saving, 0);
  assert.equal(done.goalsView().goals[0].done, true);
  assert.equal(done.goalsView().goals[0].percent, 100);
});

test('meta arquivada não separa nada; sem metas o livre não muda', () => {
  const archived = createCalc(data({ goals: [goal('antiga', { archived: true })] }), '2027-03-15');
  assert.equal(archived.monthSummary('2027-03').saving, 0);
  assert.equal(archived.goalsView().totalSaved, 0);
  assert.equal(createCalc(data(), '2027-03-15').monthSummary('2027-03').budget, 500000);
});

test('reserva medida em meses: o alvo acompanha o custo de um mês', () => {
  const calc = createCalc(
    data({
      bills: [bill('condominio', 100000)],
      billMonths: ['2027-01', '2027-02', '2027-03', '2027-04'].map((m) => billMonth('condominio', m)),
      entries: [
        entry({ source: 'cartao', date: '2027-01-12', amount: -200000 }),
        entry({ source: 'cartao', date: '2027-02-12', amount: -300000 }),
        entry({ source: 'conta', date: '2027-03-12', amount: -250000 }),
      ],
      goals: [goal('reserva', { kind: 'reserva', target: 0, months: 6, monthly: 0 })],
      goalMoves: [move('reserva', '2027-01-01', 700000, true)],
    }),
    '2027-04-10',
  );
  const view = calc.goalsView();
  // Janeiro R$ 3.000, fevereiro R$ 4.000, março R$ 3.500: média de R$ 3.500 por mês.
  assert.equal(view.monthlyCost, 350000);
  assert.equal(view.monthlyCostMonths, 3);
  assert.equal(view.goals[0].target, 2100000);
  assert.equal(view.goals[0].saved, 700000);
  assert.equal(view.goals[0].percent, 33);
  assert.equal(view.totalSaved, 700000);
  // Sem valor por mês definido, a reserva não tira nada do livre.
  assert.equal(calc.monthSummary('2027-04').saving, 0);
});

test('relatório por categoria: à vista, compras parceladas inteiras e contas somam o gasto do mês', () => {
  const sofa: CalcInstallment = {
    id: 'sofa',
    description: 'SOFA',
    purchaseDate: '2027-01-05',
    parcels: 10,
    parcelAmount: 10000,
    firstInvoice: '2027-01',
    categoryId: 'casa',
  };
  const calc = createCalc(
    data({
      installments: [sofa],
      bills: [bill('aluguel', 150000, { categoryId: 'casa' }), bill('internet', 10000)],
      billMonths: ['2027-01', '2027-02'].flatMap((m) => [billMonth('aluguel', m), billMonth('internet', m)]),
      entries: [
        entry({ source: 'cartao', date: '2027-01-08', amount: -30000, categoryId: 'comida' }),
        entry({ source: 'conta', date: '2027-01-20', amount: -5000 }),
        entry({ source: 'cartao', date: '2027-02-03', amount: -20000, categoryId: 'comida' }),
      ],
    }),
    '2027-02-20',
  );

  const january = calc.report('2027-01');
  assert.equal(january.total, 295000);
  assert.equal(january.total, calc.monthSummary('2027-01').spending);
  assert.deepEqual(
    january.rows.map((r) => [r.key, r.name, r.amount, r.share]),
    [
      ['casa', 'casa', 250000, 85],
      ['comida', 'comida', 30000, 10],
      // Conta sem categoria aparece com o próprio nome.
      ['conta:internet', 'internet', 10000, 3],
      ['', 'Sem categoria', 5000, 2],
    ],
  );
  const casa = january.rows[0];
  assert.deepEqual([casa.spot, casa.installments, casa.bills], [0, 100000, 150000]);
  // No primeiro mês não há com o que comparar.
  assert.equal(casa.average, null);

  const february = calc.report('2027-02');
  assert.deepEqual(february.months, ['2027-01', '2027-02']);
  assert.deepEqual(february.totals, [295000, 180000]);
  assert.equal(february.total, calc.monthSummary('2027-02').spending);
  const food = february.rows.find((r) => r.key === 'comida');
  assert.deepEqual(food?.history, [30000, 20000]);
  assert.equal(food?.average, 30000);
  // A compra parcelada pesa só no mês em que foi feita.
  const house = february.rows.find((r) => r.key === 'casa');
  assert.deepEqual([house?.amount, house?.installments, house?.average], [150000, 0, 250000]);
  // Categoria sem gasto no mês continua na lista, para a comparação com os meses anteriores.
  assert.equal(february.rows.find((r) => r.key === '')?.amount, 0);
});

test('próximos meses: contas, parcelas e o que sobra para o dia a dia', () => {
  const calc = createCalc(
    data({
      installments: [
        { id: 'tv', description: 'TV', purchaseDate: '2027-02-10', parcels: 3, parcelAmount: 40000, firstInvoice: '2027-02' },
      ],
      bills: [bill('aluguel', 150000)],
      billMonths: ['2027-03', '2027-04', '2027-05'].map((m) => billMonth('aluguel', m)),
      entries: [entry({ source: 'cartao', date: '2027-03-02', amount: -12000 })],
    }),
    '2027-03-15',
  );
  assert.deepEqual(
    calc.outlook(3).map((m) => [m.month, m.bills, m.parcels, m.budget, m.free]),
    [
      ['2027-03', 150000, 40000, 310000, 298000],
      ['2027-04', 150000, 40000, 310000, 310000],
      ['2027-05', 150000, 0, 350000, 350000],
    ],
  );
});

describe('metas e reserva gravadas', () => {
  let db: Db;
  let user: string;
  const today = '2027-03-15';

  before(async () => {
    db = await testDb();
    user = await addUser(db, 'metas@exemplo.test');
    await ensureSetup(db, user, '2026-12-28');
    await updateSettings(db, user, { openingBalance: 100000, setupDone: true }, '2026-12-28');
    await setSalaryForecast(db, user, '2027-03', 600000);
  });
  after(() => db.close());

  test('a reserva nasce cobrindo seis meses e só existe uma', async () => {
    const reserva = await createGoal(db, user, { kind: 'reserva', saved: 250000 }, today);
    assert.equal(reserva.name, 'Reserva de emergência');
    assert.equal(reserva.months, 6);
    assert.equal(reserva.target, 0);
    await assert.rejects(createGoal(db, user, { kind: 'reserva' }, today), /já tem uma reserva/);

    const view = (await buildSummary(db, user, today)).goals;
    assert.equal(view.goals[0].saved, 250000);
    // O que já estava guardado não conta como depósito deste mês.
    assert.equal(view.goals[0].savedThisMonth, 0);
    assert.equal(view.totalSaved, 250000);

    // Trocar para um valor fixo.
    const fixed = await updateGoal(db, user, reserva.id, { months: null, target: 1000000 });
    assert.equal(fixed.months, null);
    assert.equal(fixed.target, 1000000);
    await assert.rejects(updateGoal(db, user, reserva.id, { months: 40 }), /1 a 36 meses/);
  });

  test('meta com valor por mês muda o livre; guardar e retirar ficam registrados', async () => {
    const before = (await buildSummary(db, user, today)).month;
    await assert.rejects(createGoal(db, user, { kind: 'meta', name: 'Sem valor' }, today), /quanto você quer juntar/);
    await assert.rejects(createGoal(db, user, { kind: 'meta', target: 1000 }, today), /nome/);
    const viagem = await createGoal(
      db,
      user,
      { kind: 'meta', name: 'Viagem', target: 600000, monthly: 50000, targetMonth: '2027-12' },
      today,
    );

    let summary = await buildSummary(db, user, today);
    assert.equal(summary.month.saving, 50000);
    assert.equal(summary.month.free, before.free - 50000);
    assert.equal(summary.outlook[1].saving, 50000);

    await assert.rejects(addGoalMove(db, user, viagem.id, { amount: 10000, date: '2027-03-16' }, today), /futuro/);
    await assert.rejects(addGoalMove(db, user, viagem.id, { amount: -10000 }, today), /mais do que está guardado/);
    await assert.rejects(addGoalMove(db, user, 'nao-existe', { amount: 10000 }, today), /não existe/);

    await addGoalMove(db, user, viagem.id, { amount: 80000, note: 'Décimo terceiro' }, today);
    const out = await addGoalMove(db, user, viagem.id, { amount: -30000, date: '2027-03-14' }, today);
    summary = await buildSummary(db, user, today);
    const view = summary.goals.goals.find((g) => g.id === viagem.id);
    assert.equal(view?.saved, 50000);
    assert.equal(view?.savedThisMonth, 50000);
    // Guardou R$ 800 (mais que o plano) e retirou R$ 300: saem R$ 500 do livre.
    assert.equal(summary.month.saving, 50000);

    const moves = await listGoalMoves(db, user, viagem.id);
    assert.deepEqual(
      moves.map((m) => [m.date, m.amount, m.note]),
      [
        ['2027-03-15', 80000, 'Décimo terceiro'],
        ['2027-03-14', -30000, ''],
      ],
    );

    // Desfazer a retirada e, depois, apagar a meta com tudo o que ela tinha.
    await deleteGoalMove(db, user, out.id);
    assert.equal((await buildSummary(db, user, today)).month.saving, 80000);
    await deleteGoal(db, user, viagem.id);
    assert.equal((await buildSummary(db, user, today)).month.saving, 0);
    const left = await db.query('SELECT id FROM fin_goal_moves WHERE user_id = $1 AND goal_id = $2', [user, viagem.id]);
    assert.equal(left.length, 0);
  });

  test('uma conta não mexe na meta de outra', async () => {
    const other = await addUser(db, 'outra@exemplo.test');
    await ensureSetup(db, other, today);
    const mine = await createGoal(db, user, { kind: 'meta', name: 'Só minha', target: 100000 }, today);
    await assert.rejects(updateGoal(db, other, mine.id, { name: 'Invadida' }), /não existe/);
    await assert.rejects(addGoalMove(db, other, mine.id, { amount: 1000 }, today), /não existe/);
    await assert.rejects(deleteGoal(db, other, mine.id), /não existe/);
    assert.equal((await buildSummary(db, other, today)).goals.goals.length, 0);
  });
});
