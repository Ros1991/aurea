import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonths, type FinBill, type FinCategory, type FinSettings } from '../../../shared/finance';
import {
  createCalc,
  type CalcBillMonth,
  type CalcEntry,
  type CalcInstallment,
  type FinanceData,
} from '../calc';

// As duas visões, o livre e a dívida parcelada, calculados sobre dados montados à mão.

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

const CATEGORIES = [
  category('salario', 'receita', 'salario'),
  category('fatura', 'transferencia', 'fatura'),
  category('aplicacao', 'transferencia', 'aplicacao'),
  category('comida', 'despesa'),
  category('extra', 'receita'),
];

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

function data(partial: Partial<FinanceData> = {}): FinanceData {
  return {
    settings: SETTINGS,
    categories: CATEGORIES,
    entries: [],
    installments: [],
    bills: [],
    billMonths: [],
    invoices: [],
    salaries: new Map(),
    cardKnownUntil: null,
    ...partial,
  };
}

const bill = (id: string, partial: Partial<FinBill> = {}): FinBill => ({
  id,
  name: id,
  kind: 'fixa',
  amount: 0,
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

const billMonth = (billId: string, month: string, day: number, partial: Partial<CalcBillMonth> = {}): CalcBillMonth => ({
  id: `${billId}-${month}`,
  billId,
  month,
  dueDate: `${month}-${String(day).padStart(2, '0')}`,
  amount: null,
  paidManual: false,
  skipped: false,
  taskDone: false,
  ...partial,
});

/** A compra do exemplo: R$ 1.000 em 10 vezes, feita em 5 de janeiro. */
const TEN_PARCELS: CalcInstallment = {
  id: 'moveis',
  description: 'LOJA DE MOVEIS',
  purchaseDate: '2027-01-05',
  parcels: 10,
  parcelAmount: 10000,
  firstInvoice: '2027-01',
};

test('exemplo do pedido: R$ 1.000 em 10 vezes comprado em janeiro', () => {
  // Salário de R$ 5.000 todo mês e nenhum outro gasto, para a compra aparecer sozinha.
  const calc = createCalc(
    data({ installments: [TEN_PARCELS], salaries: new Map([['2027-01', 500000]]) }),
    '2027-03-15',
  );

  // Resultado do mês: a compra pesa inteira em janeiro e nada depois.
  const january = calc.monthSummary('2027-01');
  assert.equal(january.spending, 100000);
  assert.equal(january.result, 400000);
  for (let i = 1; i <= 11; i++) {
    const month = calc.monthSummary(addMonths('2027-01', i));
    assert.equal(month.spending, 0, month.month);
    assert.equal(month.result, 500000, month.month);
  }

  // Livre para gastar: R$ 100 a menos por mês durante 10 meses.
  for (let i = 0; i < 10; i++) {
    const month = calc.monthSummary(addMonths('2027-01', i));
    assert.equal(month.parcels, 10000, month.month);
    assert.equal(month.free, 490000, month.month);
  }
  assert.equal(calc.monthSummary('2027-11').free, 500000);

  // Dívida parcelada: sobe R$ 900 em janeiro e cai R$ 100 por mês.
  assert.equal(january.debtStart, 0);
  assert.equal(january.debtEnd, 90000);
  for (let i = 1; i <= 9; i++) {
    assert.equal(calc.monthSummary(addMonths('2027-01', i)).debtEnd, 90000 - i * 10000);
  }
  assert.equal(calc.monthSummary('2027-11').debtEnd, 0);
});

test('a dívida parcelada liga as duas visões: resultado = livre - aumento da dívida', () => {
  const calc = createCalc(
    data({
      installments: [TEN_PARCELS],
      salaries: new Map([['2027-01', 500000]]),
      entries: [
        entry({ source: 'cartao', date: '2027-01-08', amount: -30000, categoryId: 'comida' }),
        entry({ source: 'conta', date: '2027-02-03', amount: -12000 }),
      ],
    }),
    '2027-03-15',
  );
  for (const month of ['2027-01', '2027-02', '2027-03', '2027-10', '2027-11']) {
    const m = calc.monthSummary(month);
    assert.equal(m.result, m.free - (m.debtEnd - m.debtStart), month);
  }
  // Fevereiro: "resultado +4.880: 100 foram para parcelas antigas e 4.780 ficaram livres".
  const february = calc.monthSummary('2027-02');
  assert.equal(february.result, 488000);
  assert.equal(february.free, 478000);
  assert.equal(february.debtStart - february.debtEnd, 10000);
});

test('parcela já importada usa o valor real e não conta como gasto à vista', () => {
  const calc = createCalc(
    data({
      installments: [{ ...TEN_PARCELS, parcels: 3, parcelAmount: 33334 }],
      salaries: new Map([['2027-01', 500000]]),
      entries: [
        // A primeira parcela veio com o centavo do arredondamento.
        entry({
          source: 'cartao',
          date: '2027-01-05',
          amount: -33332,
          installmentId: 'moveis',
          parcel: 1,
          invoiceMonth: '2027-01',
        }),
      ],
    }),
    '2027-01-20',
  );
  const january = calc.monthSummary('2027-01');
  assert.equal(january.spot, 0);
  assert.equal(january.parcels, 33332);
  assert.equal(january.newInstallments, 33332 + 33334 + 33334);
  assert.equal(january.debtEnd, 66668);
});

test('compra parcelada antes do início: só dívida inicial, nunca gasto', () => {
  // Comprada em setembro de 2026 em 6 vezes: as parcelas 5 e 6 contam em janeiro e fevereiro.
  const old: CalcInstallment = {
    id: 'eletro',
    description: 'ELETRO ANTIGO',
    purchaseDate: '2026-09-14',
    parcels: 6,
    parcelAmount: 5000,
    firstInvoice: '2026-10',
  };
  const calc = createCalc(data({ installments: [old], salaries: new Map([['2027-01', 500000]]) }), '2027-01-15');
  const debt = calc.debt();
  assert.equal(debt.atStart, 10000);
  assert.equal(debt.now, 5000);
  assert.equal(debt.plans[0].beforeStart, true);
  assert.deepEqual(debt.schedule, [{ month: '2027-02', amount: 5000 }]);

  const january = calc.monthSummary('2027-01');
  assert.equal(january.spending, 0);
  assert.equal(january.newInstallments, 0);
  assert.equal(january.free, 495000);
  // Sem gasto novo, o resultado do mês é o salário inteiro: 50 pagaram dívida antiga.
  assert.equal(january.result, 500000);
  assert.equal(january.debtStart - january.debtEnd, 5000);
  assert.equal(calc.monthSummary('2027-03').free, 500000);
});

test('salário: o que cai num mês é o ganho do mês anterior; a previsão vira real', () => {
  const calc = createCalc(
    data({
      salaries: new Map([
        ['2026-12', 700000],
        ['2027-01', 750000],
      ]),
      entries: [
        // Depósito de 10 de fevereiro: é o salário de janeiro.
        entry({ source: 'conta', date: '2027-02-10', amount: 812345, categoryId: 'salario' }),
      ],
    }),
    '2027-02-15',
  );
  // Dezembro: ainda vale a previsão digitada.
  assert.deepEqual(calc.salary('2026-12'), {
    month: '2026-12',
    amount: 700000,
    real: false,
    forecast: 700000,
    payDate: '2027-01-10',
  });
  // Janeiro: o depósito real substitui a previsão de 7.500.
  const january = calc.salary('2027-01');
  assert.equal(january.real, true);
  assert.equal(january.amount, 812345);
  assert.equal(january.payDate, '2027-02-10');
  assert.equal(calc.monthSummary('2027-01').income, 812345);
  // Fevereiro em diante, sem previsão digitada: vale o último valor conhecido.
  assert.equal(calc.salary('2027-02').amount, 812345);
  assert.equal(calc.salary('2027-02').real, false);
  assert.equal(calc.salary('2027-05').amount, 812345);
  // O depósito não entra como "outra receita" do mês em que caiu.
  assert.equal(calc.monthSummary('2027-02').otherIncome, 0);
});

test('livre para gastar: ganho - contas - parcelas - gasto à vista, e por dia', () => {
  const calc = createCalc(
    data({
      salaries: new Map([['2027-01', 600000]]),
      installments: [TEN_PARCELS],
      bills: [bill('condominio', { amount: 85000 }), bill('agua', { kind: 'variavel', amount: 9000, dueDay: 12 })],
      billMonths: [billMonth('condominio', '2027-01', 5), billMonth('agua', '2027-01', 12)],
      entries: [
        entry({ source: 'cartao', date: '2027-01-03', amount: -4550, categoryId: 'comida' }),
        entry({ source: 'conta', date: '2027-01-08', amount: -31045 }),
        // Estorno no cartão diminui o gasto.
        entry({ source: 'cartao', date: '2027-01-09', amount: 1000, categoryId: 'comida' }),
        // Pagamento do condomínio: está ligado à conta, não é gasto à vista.
        entry({ source: 'conta', date: '2027-01-05', amount: -85000, billMonthId: 'condominio-2027-01' }),
        // Receita avulsa.
        entry({ source: 'conta', date: '2027-01-15', amount: 5000, categoryId: 'extra' }),
        // Compra de dezembro (antes do início) não entra.
        entry({ source: 'cartao', date: '2026-12-20', amount: -20000, categoryId: 'comida' }),
      ],
    }),
    '2027-01-22',
  );
  const m = calc.monthSummary('2027-01');
  assert.equal(m.income, 605000);
  assert.equal(m.billsTotal, 85000 + 9000);
  assert.equal(m.parcels, 10000);
  assert.equal(m.spot, 4550 + 31045 - 1000);
  assert.equal(m.budget, 605000 - 94000 - 10000);
  assert.equal(m.free, 501000 - 34595);
  // De 22 a 31 de janeiro são 10 dias, contando hoje.
  assert.equal(m.daysLeft, 10);
  assert.equal(m.perDay, 46640);
  assert.equal(m.state, 'atual');
  assert.deepEqual(
    m.byCategory.map((c) => [c.name, c.amount]),
    [
      ['Sem categoria', 31045],
      ['comida', 3550],
    ],
  );
});

test('pagamento da fatura e aplicação automática são transferência, não gasto', () => {
  const calc = createCalc(
    data({
      salaries: new Map([['2027-01', 500000]]),
      entries: [
        entry({ source: 'conta', date: '2027-01-20', amount: -101230, categoryId: 'fatura', invoicePaid: '2027-01' }),
        entry({ source: 'cartao', date: '2027-01-20', amount: 101230, categoryId: 'fatura', invoiceMonth: '2027-02' }),
        entry({ source: 'conta', date: '2027-01-11', amount: -300000, categoryId: 'aplicacao' }),
        entry({ source: 'conta', date: '2027-01-20', amount: 101230, categoryId: 'aplicacao' }),
      ],
    }),
    '2027-01-25',
  );
  const january = calc.monthSummary('2027-01');
  assert.equal(january.spot, 0);
  assert.equal(january.otherIncome, 0);
  assert.equal(january.result, 500000);
  const cash = calc.cash();
  // O pagamento da fatura sai da conta; a aplicação automática não muda o que a pessoa tem.
  assert.equal(cash.balance, 500000 - 101230);
  assert.equal(calc.invoice('2027-01').paid, true);
  // O crédito "PGTO" dentro da fatura de fevereiro não abate as compras dela.
  assert.equal(calc.invoice('2027-02').known, 0);
});

test('contas a pagar: valor real quando paga, média na variável, baixa à mão', () => {
  const calc = createCalc(
    data({
      bills: [bill('agua', { kind: 'variavel', amount: 9000, dueDay: 12 }), bill('condominio', { amount: 85000 })],
      billMonths: [
        billMonth('agua', '2027-01', 12),
        billMonth('agua', '2027-02', 12),
        billMonth('agua', '2027-03', 12),
        billMonth('condominio', '2027-03', 5, { taskDone: true }),
        billMonth('condominio', '2027-04', 5, { skipped: true }),
      ],
      entries: [
        entry({ source: 'conta', date: '2027-01-12', amount: -9530, billMonthId: 'agua-2027-01' }),
        entry({ source: 'conta', date: '2027-02-12', amount: -11010, billMonthId: 'agua-2027-02' }),
      ],
    }),
    '2027-03-02',
  );
  const [january] = calc.billsOf('2027-01');
  assert.equal(january.amount, 9530);
  assert.equal(january.paid, true);
  assert.equal(january.paidBy, 'extrato');
  assert.equal(january.paidOn, '2027-01-12');
  assert.equal(january.estimated, false);

  // Março ainda não foi paga: estimativa pela média de janeiro e fevereiro.
  const march = calc.billsOf('2027-03');
  const water = march.find((b) => b.name === 'agua');
  assert.equal(water?.amount, 10270);
  assert.equal(water?.estimated, true);
  assert.equal(water?.paid, false);
  // Tarefa da agenda marcada como feita também vale como pagamento.
  const condo = march.find((b) => b.name === 'condominio');
  assert.equal(condo?.paid, true);
  assert.equal(condo?.paidBy, 'manual');
  // Mês pulado não pesa no total.
  assert.equal(calc.monthSummary('2027-04').billsTotal, 0);
});

test('caixa: projeção com salário, contas e fatura nas datas reais', () => {
  const calc = createCalc(
    data({
      settings: { ...SETTINGS, openingBalance: 100000 },
      salaries: new Map([['2026-12', 300000]]),
      bills: [bill('condominio', { amount: 85000 }), bill('seguro', { amount: 30000, dueDay: 8, payWith: 'cartao' })],
      billMonths: [
        billMonth('condominio', '2027-01', 5),
        billMonth('condominio', '2027-02', 5),
        billMonth('seguro', '2027-02', 8),
      ],
      installments: [TEN_PARCELS],
      // A fatura aberta foi importada ontem: até ali, não há compra que o sistema não conheça.
      cardKnownUntil: '2027-01-05',
      entries: [
        entry({ source: 'conta', date: '2027-01-02', amount: -20000 }),
        entry({ source: 'cartao', date: '2026-12-18', amount: -150000, categoryId: 'comida', invoiceMonth: '2027-01' }),
        entry({
          source: 'cartao',
          date: '2027-01-05',
          amount: -10000,
          installmentId: 'moveis',
          parcel: 1,
          invoiceMonth: '2027-01',
        }),
      ],
    }),
    '2027-01-06',
  );
  const cash = calc.cash();
  assert.equal(cash.balance, 80000);
  assert.equal(cash.balanceAsOf, '2027-01-02');
  assert.equal(cash.from, '2027-01-06');
  assert.equal(cash.to, '2027-04-30');

  const event = (label: string) => cash.events.filter((e) => e.label === label);
  // O condomínio venceu ontem e ainda não apareceu no extrato: é esperado para hoje.
  assert.deepEqual(event('condominio')[0], {
    date: '2027-01-06',
    kind: 'conta',
    label: 'condominio',
    amount: -85000,
    late: true,
    estimated: false,
  });
  assert.equal(event('condominio').length, 2);
  // Salário de dezembro cai dia 10 de janeiro; o de janeiro, dia 10 de fevereiro (mesmo valor).
  assert.deepEqual(
    cash.events.filter((e) => e.kind === 'salario').map((e) => [e.date, e.amount]),
    [
      ['2027-01-10', 300000],
      ['2027-02-10', 300000],
      ['2027-03-10', 300000],
      ['2027-04-10', 300000],
    ],
  );
  // Conta paga no cartão não sai da conta: ela engorda a fatura.
  assert.equal(event('seguro').length, 0);

  // Fatura de janeiro: a compra de dezembro e a primeira parcela, mais a estimativa do dia a dia
  // para os dias de que ainda não se tem notícia (6 a 10 de janeiro: 5 de 31 dias).
  const january = cash.invoices.find((i) => i.month === '2027-01');
  assert.equal(january?.known, 160000);
  assert.equal(january?.everyday, Math.round((150000 * 5) / 31));
  assert.equal(january?.dueDate, '2027-01-20');
  // Fatura de fevereiro: a segunda parcela (ainda não importada) e o seguro pago no cartão.
  const february = cash.invoices.find((i) => i.month === '2027-02');
  assert.equal(february?.futureParcels, 10000);
  assert.equal(february?.cardBills, 30000);
  assert.equal(february?.everyday, 150000);

  // Saldo dia a dia: hoje sai o condomínio; dia 10 entra o salário; dia 20 sai a fatura.
  const on = (date: string) => cash.points.find((p) => p.date === date)?.balance;
  assert.equal(on('2027-01-06'), 80000 - 85000);
  assert.equal(on('2027-01-10'), -5000 + 300000);
  assert.equal(on('2027-01-20'), 295000 - (january?.total ?? 0));
  // O saldo fica negativo hoje, antes do salário: é isso que o aviso mostra.
  assert.equal(cash.negativeOn, '2027-01-06');
  assert.equal(cash.lowest.balance, Math.min(...cash.points.map((p) => p.balance)));
});

test('antes do início: dezembro fica fora dos gráficos e só entra no caixa', () => {
  const calc = createCalc(
    data({
      salaries: new Map([['2026-12', 700000]]),
      entries: [
        entry({ source: 'cartao', date: '2026-12-15', amount: -80000, categoryId: 'comida', invoiceMonth: '2027-01' }),
      ],
    }),
    '2026-12-28',
  );
  assert.equal(calc.defaultMonth, '2027-01');
  // O gráfico começa em janeiro; a compra de dezembro não é gasto de janeiro.
  const series = calc.series();
  assert.deepEqual(
    series.map((p) => p.month),
    ['2027-01'],
  );
  assert.equal(series[0].spending, 0);
  // No caixa entram o salário de dezembro (10/jan) e a fatura que vence em 20/jan.
  const cash = calc.cash();
  assert.equal(cash.from, '2027-01-01');
  assert.equal(cash.balance, 500000);
  assert.deepEqual(
    cash.events.slice(0, 2).map((e) => [e.date, e.kind, e.amount]),
    [
      ['2027-01-10', 'salario', 700000],
      ['2027-01-20', 'fatura', -80000],
    ],
  );
});

test('gasto do dia a dia: média dos últimos meses ou o valor digitado', () => {
  const entries = [
    entry({ source: 'cartao', date: '2027-01-10', amount: -60000 }),
    entry({ source: 'conta', date: '2027-01-12', amount: -20000 }),
    entry({ source: 'cartao', date: '2027-02-10', amount: -80000 }),
    entry({ source: 'conta', date: '2027-02-12', amount: -40000 }),
  ];
  const auto = createCalc(data({ entries }), '2027-03-05').everyday();
  assert.deepEqual(auto, { card: 70000, account: 30000, monthly: 100000, auto: true, months: 2 });

  // Valor digitado: reparte entre cartão e conta na mesma proporção do histórico (70% / 30%).
  const typed = createCalc(data({ entries, settings: { ...SETTINGS, everydayEstimate: 200000 } }), '2027-03-05');
  assert.deepEqual(typed.everyday(), { card: 140000, account: 60000, monthly: 200000, auto: false, months: 2 });
});

test('início no meio do mês: só conta o que vem depois do dia de corte', () => {
  const settings: FinSettings = { ...SETTINGS, startDate: '2027-03-15' };
  const before: CalcInstallment = {
    id: 'antes',
    description: 'LOJA ANTES DO CORTE',
    purchaseDate: '2027-03-05',
    parcels: 4,
    parcelAmount: 2500,
    firstInvoice: '2027-03',
  };
  const after: CalcInstallment = {
    id: 'depois',
    description: 'LOJA DEPOIS DO CORTE',
    purchaseDate: '2027-03-18',
    parcels: 2,
    parcelAmount: 4000,
    firstInvoice: '2027-04',
  };
  const base = {
    settings,
    installments: [before, after],
    bills: [bill('cedo', { amount: 20000, dueDay: 5 }), bill('tarde', { amount: 30000, dueDay: 25 })],
    billMonths: [billMonth('cedo', '2027-03', 5), billMonth('tarde', '2027-03', 25)],
    salaries: new Map([['2027-03', 500000]]),
  };
  const spent = [
    entry({ source: 'conta', date: '2027-03-10', amount: -5000 }),
    entry({ source: 'conta', date: '2027-03-20', amount: -3000 }),
  ];

  const calc = createCalc(data({ ...base, entries: spent }), '2027-03-20');
  const march = calc.monthSummary('2027-03');
  assert.equal(march.partialFrom, '2027-03-15');
  // A conta que venceu no dia 5 e o gasto do dia 10 ficaram antes do corte.
  assert.deepEqual(march.bills.map((b) => b.name), ['tarde']);
  assert.equal(march.billsTotal, 30000);
  assert.equal(march.spot, 3000);
  // A compra parcelada de antes do corte não é gasto: é dívida que já existia.
  assert.equal(march.newInstallments, 8000);
  assert.equal(march.spending, 3000 + 8000 + 30000);
  assert.equal(march.parcels, 2500 + 4000);
  assert.equal(march.free, 500000 - 30000 - 6500 - 3000);
  assert.equal(march.debtStart, 10000);
  assert.equal(march.debtEnd, 7500 + 4000);
  assert.equal(calc.debt().atStart, 10000);
  // As duas visões continuam ligadas pela dívida.
  assert.equal(march.result, march.free - (march.debtEnd - march.debtStart));
  // O mês seguinte já é um mês inteiro.
  assert.equal(calc.monthSummary('2027-04').partialFrom, null);

  // Conta de antes do corte paga depois dele: o dinheiro saiu dentro do controle, então conta.
  const late = createCalc(
    data({
      ...base,
      entries: [...spent, entry({ source: 'conta', date: '2027-03-16', amount: -20000, billMonthId: 'cedo-2027-03' })],
    }),
    '2027-03-20',
  );
  assert.deepEqual(late.monthSummary('2027-03').bills.map((b) => b.name), ['cedo', 'tarde']);

  // Antes do início, os dias do mês contam a partir do corte (15 a 31 de março).
  const early = createCalc(data({ ...base, entries: [] }), '2027-03-02').monthSummary('2027-03');
  assert.equal(early.daysLeft, 17);

  // Com o início no dia 1º, nada disso muda: não há mês parcial.
  assert.equal(createCalc(data(), '2027-01-10').monthSummary('2027-01').partialFrom, null);
});
