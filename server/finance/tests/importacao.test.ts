import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FinBill, FinSettings } from '../../../shared/finance';
import type { Db } from '../../db';
import { listProjects } from '../../projects';
import { listTasks } from '../../tasks';
import { createBill } from '../bills';
import { listEntries, updateEntry } from '../entries';
import { parseBankFile } from '../import';
import { previewImport, undoImport } from '../importer';
import { afterChange, buildSummary } from '../routes';
import { ensureSetup, listRules, setSalaryForecast, updateSettings } from '../store';
import { addUser, categoryId, entriesOf, find, fixture, importFixture, testDb } from './helpers';

// Um começo de ano inteiro com os arquivos de exemplo: fatura de janeiro, fatura de fevereiro
// (aberta e depois fechada) e os extratos. Os testes rodam em ordem e um continua do outro.

describe('importação, categorias e contas, do começo ao fim', () => {
  let db: Db;
  let user: string;
  let settings: FinSettings;
  const bills: Record<string, FinBill> = {};

  const tasks = async () => {
    const list = await listTasks(db, user, '2026-12-01', '2027-12-31');
    return list.map((t) => ({ date: t.date, title: t.title, done: t.done })).sort((a, b) => a.date.localeCompare(b.date));
  };

  before(async () => {
    db = await testDb();
    user = await addUser(db, 'pessoa@exemplo.test');
  });
  after(() => db.close());

  test('primeiro uso em 28 de dezembro: o controle começa em 1º de janeiro', async () => {
    settings = await ensureSetup(db, user, '2026-12-28');
    assert.equal(settings.startDate, '2027-01-01');
    assert.equal(settings.closingDay, 10);
    assert.equal(settings.dueDay, 20);
    settings = await updateSettings(db, user, { openingBalance: 200000, setupDone: true }, '2026-12-28');
    assert.equal(settings.openingSet, true);
    // Previsão do salário de dezembro, que cai em janeiro.
    await setSalaryForecast(db, user, '2026-12', 750000);
    // Quem ainda não cadastrou conta nem importou nada não ganha projeto novo na agenda.
    await afterChange(db, user, settings, '2026-12-28');
    assert.deepEqual(await listProjects(db, user), []);
  });

  test('contas a pagar viram tarefas no dia do vencimento, com o valor', async () => {
    const today = '2027-01-02';
    const create = async (body: Record<string, unknown>) => {
      const bill = await createBill(db, user, body, '2027-01');
      bills[bill.name] = bill;
    };
    await create({ name: 'Condomínio', kind: 'fixa', amount: 85000, dueDay: 5 });
    await create({ name: 'Água', kind: 'variavel', amount: 9000, dueDay: 12, pattern: 'companhia de água' });
    await create({ name: 'Seguro do carro', kind: 'fixa', amount: 30000, dueDay: 8, payWith: 'cartao', pattern: 'Seguro Exemplo', remaining: 6 });
    await create({ name: 'IPVA', kind: 'anual', amount: 120000, dueDay: 15, dueMonth: 3 });
    await afterChange(db, user, settings, today);

    // O texto que identifica o pagamento é guardado sem acento e em maiúsculas.
    assert.equal(bills['Água'].pattern, 'COMPANHIA DE AGUA');
    // "Faltam 6 parcelas": a conta existe de janeiro a junho e depois some.
    assert.equal(bills['Seguro do carro'].lastMonth, '2027-06');

    const projects = await listProjects(db, user);
    assert.deepEqual(
      projects.map((p) => [p.name, p.group, p.notify]),
      [['Finanças', 'pessoal', true]],
    );
    // Só as contas pagas pela conta corrente e que vencem nos próximos 45 dias. A do cartão
    // fica dentro da fatura; o IPVA de março aparece mais perto da data.
    assert.deepEqual(await tasks(), [
      { date: '2027-01-05', title: 'Condomínio · R$ 850,00', done: false },
      { date: '2027-01-12', title: 'Água · R$ 90,00 (estimativa)', done: false },
      { date: '2027-02-05', title: 'Condomínio · R$ 850,00', done: false },
      { date: '2027-02-12', title: 'Água · R$ 90,00 (estimativa)', done: false },
    ]);
  });

  test('fatura fechada de janeiro: conferência antes de importar', async () => {
    const preview = await previewImport(db, user, settings, parseBankFile(fixture('fatura-fechada-jan27.txt')));
    assert.deepEqual(preview, {
      kind: 'fatura',
      format: 'bb-txt',
      lines: 13,
      fresh: 13,
      from: '2026-12-14',
      to: '2027-01-08',
      total: 101230,
      invoiceMonth: '2027-01',
      invoiceClosed: true,
      totalsMatch: true,
      warnings: [],
    });
    // A conferência não grava nada.
    assert.equal((await entriesOf(db, user, '2026-12', '2027-01')).length, 0);
  });

  test('fatura fechada de janeiro: lançamentos, categorias e parcelas', async () => {
    const result = await importFixture(db, user, 'fatura-fechada-jan27.txt', '2027-01-12');
    assert.equal(result.added, 13);
    assert.equal(result.duplicates, 0);
    assert.equal(result.invoiceMonth, '2027-01');
    // Loja sem regra, seguro e as três parcelas chegam sem categoria.
    assert.equal(result.uncategorized, 5);
    // O seguro pago no cartão foi reconhecido pelo texto ensinado à conta.
    assert.equal(result.billsPaid, 1);

    const entries = await entriesOf(db, user, '2026-12', '2027-01');
    const category = async (text: string) => {
      const id = find(entries, text).categoryId;
      return id ? (await db.query<{ name: string }>('SELECT name FROM fin_categories WHERE id = $1', [id]))[0].name : null;
    };
    // Por regra inicial.
    assert.equal(await category('IFOOD'), 'Alimentação');
    assert.equal(await category('ANUIDADE DIFERENCIADA'), 'Tarifas e juros');
    assert.equal(await category('PGTO DEBITO'), 'Pagamento de fatura');
    // Pelo grupo em que o banco pôs a compra na fatura.
    assert.equal(await category('RESTAURANTE EXEMPLO'), 'Alimentação');
    assert.equal(await category('MERCADO FICTICIO'), 'Mercado');
    assert.equal(await category('LOJA SEM CATEGORIA'), null);

    // Compra no cartão é guardada como saída; pagamento e crédito, como entrada.
    assert.equal(find(entries, 'IFOOD').amount, -4550);
    assert.equal(find(entries, 'PGTO DEBITO').amount, 150000);
    assert.equal(find(entries, 'SEGURO EXEMPLO').billName, 'Seguro do carro');

    // Duas corridas idênticas no mesmo dia: os dois lançamentos ficam.
    assert.equal(entries.filter((e) => e.description.startsWith('Uber')).length, 2);

    // A parcela conta no mês da compra mais N-1: a 4ª de uma compra de setembro conta em dezembro.
    const old = find(entries, 'ELETRO ANTIGO');
    assert.deepEqual([old.date, old.parcel, old.parcelOf, old.invoiceMonth], ['2026-12-14', 4, 6, '2027-01']);
    const plans = await db.query<{ description: string; purchase_date: string; parcels: number; first_invoice: string }>(
      'SELECT description, purchase_date, parcels, first_invoice FROM fin_installments WHERE user_id = $1 ORDER BY purchase_date',
      [user],
    );
    assert.deepEqual(plans, [
      { description: 'ELETRO ANTIGO', purchase_date: '2026-09-14', parcels: 6, first_invoice: '2026-10' },
      { description: 'CURSO VELHO', purchase_date: '2026-11-02', parcels: 3, first_invoice: '2026-11' },
      { description: 'LOJA DE MOVEI', purchase_date: '2027-01-05', parcels: 10, first_invoice: '2027-01' },
    ]);
  });

  test('importar o mesmo arquivo de novo não duplica nada', async () => {
    const again = await importFixture(db, user, 'fatura-fechada-jan27.txt', '2027-01-12');
    assert.equal(again.added, 0);
    assert.equal(again.duplicates, 13);
    assert.equal(again.replaced, 0);
    assert.equal((await entriesOf(db, user, '2026-12', '2027-01')).length, 13);
    const plans = await db.query('SELECT id FROM fin_installments WHERE user_id = $1', [user]);
    assert.equal(plans.length, 3);
  });

  test('dívida parcelada inicial: parcelas antigas que ainda vão vencer', async () => {
    const summary = await buildSummary(db, user, '2027-01-12');
    // ELETRO ANTIGO: faltam a 5ª e a 6ª (R$ 50 cada). CURSO VELHO: a 3ª conta em janeiro (R$ 40).
    assert.equal(summary.debt.atStart, 14000);
    // Depois de janeiro: uma do eletro e nove da loja de móveis.
    assert.equal(summary.debt.now, 5000 + 90000);
    // Só a compra de janeiro é gasto de 2027; as antigas não entram no resultado.
    assert.equal(summary.month.newInstallments, 100000);
    assert.deepEqual(
      summary.debt.plans.map((p) => [p.description, p.remaining, p.beforeStart]),
      [
        ['LOJA DE MOVEI', 9, false],
        ['ELETRO ANTIGO', 1, true],
      ],
    );
    // A fatura de janeiro virou tarefa; a de fevereiro já aparece, ainda como estimativa.
    const invoiceTasks = (await tasks()).filter((t) => t.title.startsWith('Fatura'));
    assert.deepEqual(invoiceTasks, [
      { date: '2027-01-20', title: 'Fatura do cartão de janeiro · R$ 1.012,30', done: false },
      { date: '2027-02-20', title: 'Fatura do cartão de fevereiro · R$ 730,00 (estimativa)', done: false },
    ]);
  });

  test('fatura aberta de fevereiro: o mês é um palpite e as parcelas continuam as compras', async () => {
    const preview = await previewImport(db, user, settings, parseBankFile(fixture('fatura-aberta-fev27.txt')));
    assert.equal(preview.invoiceMonth, '2027-02');
    assert.equal(preview.invoiceClosed, false);
    assert.equal(preview.warnings.length, 1);

    const result = await importFixture(db, user, 'fatura-aberta-fev27.txt', '2027-01-25');
    assert.equal(result.added, 6);
    assert.equal(result.invoiceMonth, '2027-02');
    const plans = await db.query<{ description: string; n: number }>(
      `SELECT i.description, count(e.id)::int AS n
         FROM fin_installments i JOIN fin_entries e ON e.installment_id = i.id
        WHERE i.user_id = $1 GROUP BY i.description ORDER BY i.description`,
      [user],
    );
    // A 2ª parcela da loja e a 5ª do eletro entraram nas compras que já existiam.
    assert.deepEqual(plans, [
      { description: 'CELULAR NOVO', n: 1 },
      { description: 'CURSO VELHO', n: 1 },
      { description: 'ELETRO ANTIGO', n: 2 },
      { description: 'LOJA DE MOVEI', n: 2 },
    ]);
  });

  test('extrato de janeiro: contas pagas reconhecidas sem baixa manual', async () => {
    const result = await importFixture(db, user, 'extrato-jan27.csv', '2027-01-29');
    assert.equal(result.added, 11);
    assert.deepEqual(result.closingBalance, { date: '2027-01-29', amount: 351425 });
    // Condomínio (pelo valor exato perto do vencimento) e água (pelo texto).
    assert.equal(result.billsPaid, 2);

    const entries = await entriesOf(db, user, '2027-01');
    assert.equal(find(entries, 'CONDOMINIO EXEMPLO').billName, 'Condomínio');
    assert.equal(find(entries, 'COMPANHIA DE AGUA').billName, 'Água');

    // As tarefas das contas pagas ficam feitas; a da água passa a mostrar o valor que foi pago.
    // O pagamento da fatura visto no extrato marca a tarefa da fatura.
    const done = (await tasks()).filter((t) => t.done);
    assert.deepEqual(done, [
      { date: '2027-01-05', title: 'Condomínio · R$ 850,00', done: true },
      { date: '2027-01-12', title: 'Água · R$ 95,30', done: true },
      { date: '2027-01-20', title: 'Fatura do cartão de janeiro · R$ 1.012,30', done: true },
    ]);
  });

  test('o mesmo extrato em OFX não duplica o que veio pelo CSV', async () => {
    const result = await importFixture(db, user, 'extrato-jan27.ofx', '2027-01-29');
    assert.equal(result.added, 0);
    assert.equal(result.duplicates, 11);
    // Dois Pix idênticos no mesmo dia continuam sendo dois.
    const entries = await entriesOf(db, user, '2027-01');
    assert.equal(entries.filter((e) => e.description.includes('25/01 20:10 FULANO DA FEIRA')).length, 2);
  });

  test('ensinar uma vez que aquele Pix é o salário', async () => {
    const entries = await entriesOf(db, user, '2027-01');
    const pix = find(entries, 'EMPRESA EXEMPLO');
    assert.equal(pix.categoryId, null);
    await updateEntry(db, user, pix.id, { categoryId: await categoryId(db, user, 'Salário') });
    await afterChange(db, user, settings, '2027-01-29');

    const learned = (await listRules(db, user)).filter((r) => r.learned);
    assert.deepEqual(
      learned.map((r) => [r.pattern, r.scope]),
      [['=PIX - RECEBIDO - EMPRESA EXEMPLO LTDA', 'conta']],
    );
    // O depósito de 10 de janeiro é o salário de dezembro: a previsão de 7.500 virou 8.000 reais.
    const summary = await buildSummary(db, user, '2027-01-29');
    const december = summary.salaries.find((s) => s.month === '2026-12');
    assert.deepEqual(december, { month: '2026-12', amount: 800000, real: true, forecast: 750000, payDate: '2027-01-10' });
  });

  test('janeiro: resultado do mês, livre para gastar e dívida parcelada', async () => {
    const { month, debt } = await buildSummary(db, user, '2027-01-29');
    assert.equal(month.month, '2027-01');
    // Ganho: o salário de janeiro ainda não caiu, vale o último conhecido (8.000) + um Pix de R$ 50.
    assert.equal(month.salary.amount, 800000);
    assert.equal(month.salary.real, false);
    assert.equal(month.otherIncome, 5000);
    // Contas do mês pelo valor pago: condomínio 850 + água 95,30 + seguro 300.
    assert.equal(month.billsTotal, 85000 + 9530 + 30000);
    assert.ok(month.bills.every((b) => b.paid));
    // Parcelas que contam em janeiro: móveis 100 + eletro 50 + curso 40 + celular 333,34.
    assert.equal(month.parcels, 10000 + 5000 + 4000 + 33334);
    // À vista: cartão (321,20) + conta (590,45). Pagamento de fatura e aplicação não entram.
    assert.equal(month.spot, 32120 + 59045);
    assert.equal(month.free, 805000 - 124530 - 52334 - 91165);
    assert.equal(month.daysLeft, 3);
    assert.equal(month.perDay, Math.trunc(536971 / 3));

    // Resultado: as duas compras parceladas de janeiro pesam inteiras (1.000 + 1.000,02).
    assert.equal(month.newInstallments, 100000 + 100002);
    assert.equal(month.result, 805000 - (91165 + 200002 + 124530));
    assert.equal(month.debtStart, 14000);
    assert.equal(month.debtEnd, 5000 + 90000 + 66668);
    assert.equal(debt.now, 161668);
    // A ligação entre as duas visões.
    assert.equal(month.result, month.free - (month.debtEnd - month.debtStart));
    // Sem categoria: contas pagas não contam, porque já estão classificadas pela conta.
    assert.equal(month.uncategorized, 11);
  });

  test('janeiro: caixa nas datas reais e projeção', async () => {
    const { cash } = await buildSummary(db, user, '2027-01-29');
    // Saldo inicial de 2.000 + o que passou pelo extrato. A aplicação automática fica fora da
    // soma, então o número é conta + aplicação (3.514,25 na conta + 3.987,70 aplicados).
    assert.equal(cash.balance, 750195);
    assert.equal(cash.balanceAsOf, '2027-01-25');

    const january = cash.invoices.find((i) => i.month === '2027-01');
    assert.deepEqual([january?.closed, january?.total, january?.paid, january?.paidOn], [true, 101230, true, '2027-01-20']);
    // Fatura de fevereiro, ainda aberta: o que já veio (562,24) + o seguro que vai cair no cartão
    // + a estimativa do dia a dia para os dias que faltam até o fechamento.
    const february = cash.invoices.find((i) => i.month === '2027-02');
    assert.equal(february?.known, 56224);
    assert.equal(february?.cardBills, 30000);
    assert.equal(february?.everyday, Math.round((28000 * 16) / 31));
    assert.equal(february?.total, 56224 + 30000 + 14452);

    const next = cash.events.slice(0, 4).map((e) => [e.date, e.kind, e.label, e.amount]);
    assert.deepEqual(next, [
      ['2027-02-05', 'conta', 'Condomínio', -85000],
      ['2027-02-10', 'salario', 'Salário de jan', 800000],
      // Conta variável: estimativa pela média do que já foi pago (só janeiro, por enquanto).
      ['2027-02-12', 'conta', 'Água', -9530],
      ['2027-02-20', 'fatura', 'Fatura do cartão de fev', -100676],
    ]);
    // O IPVA aparece no mês certo.
    assert.ok(cash.events.some((e) => e.label === 'IPVA' && e.date === '2027-03-15' && e.amount === -120000));
    assert.equal(cash.negativeOn, null);
  });

  test('fatura de fevereiro fechada: só o que é novo entra, e ela passa a valer', async () => {
    const result = await importFixture(db, user, 'fatura-fechada-fev27.txt', '2027-02-11');
    // Novos: a farmácia e a linha do pagamento, que o banco escreve diferente na fatura fechada.
    assert.equal(result.added, 2);
    assert.equal(result.duplicates, 5);
    // A linha de pagamento da fatura aberta não existe na fechada: sai, para não contar duas vezes.
    assert.equal(result.replaced, 1);

    const invoice = await db.query<{ closed: boolean; stated_total: number; due_date: string }>(
      `SELECT closed, stated_total, due_date FROM fin_invoices WHERE user_id = $1 AND month = '2027-02'`,
      [user],
    );
    assert.deepEqual(invoice, [{ closed: true, stated_total: 59224, due_date: '2027-02-20' }]);
    const lines = await db.query<{ n: number; total: number }>(
      `SELECT count(*)::int AS n, sum(amount)::int AS total FROM fin_entries
        WHERE user_id = $1 AND invoice_month = '2027-02'`,
      [user],
    );
    // Sete linhas, como no arquivo; a soma delas com o saldo anterior dá o total da fatura.
    assert.deepEqual(lines, [{ n: 7, total: 101230 - 59224 }]);
    // A padaria estava sem categoria; na fatura fechada o banco a pôs em "Supermercados".
    const bakery = find(await entriesOf(db, user, '2027-01'), 'PADARIA EXEMPLO');
    assert.equal(bakery.categoryId, await categoryId(db, user, 'Mercado'));
    // A tarefa da fatura acompanha o valor fechado.
    assert.ok((await tasks()).some((t) => t.title === 'Fatura do cartão de fevereiro · R$ 592,24' && !t.done));
  });

  test('extrato de fevereiro: o salário é reconhecido sozinho', async () => {
    const result = await importFixture(db, user, 'extrato-app-fev27.csv', '2027-02-12');
    assert.equal(result.added, 3);
    assert.equal(result.salaryFound, 1);
    assert.equal(result.billsPaid, 2);

    const summary = await buildSummary(db, user, '2027-02-12', '2027-01');
    // O salário de janeiro caiu: o mês fecha com o valor real.
    assert.deepEqual(
      [summary.month.salary.amount, summary.month.salary.real, summary.month.state],
      [950000, true, 'passado'],
    );
    assert.equal(summary.month.result, 955000 - 415697);
    assert.deepEqual(
      summary.series.map((p) => [p.month, p.result, p.open]),
      [
        ['2027-01', 539303, false],
        // Fevereiro: salário previsto (9.500) - farmácia (30) - contas (850 + 110,10 + 300).
        ['2027-02', 950000 - 3000 - 126010, true],
      ],
    );
    const february = await buildSummary(db, user, '2027-02-12');
    assert.equal(february.month.parcels, 10000 + 5000 + 33334);
    assert.equal(february.month.free, 950000 - 126010 - 48334 - 3000);
    // A água de março é estimada pela média de janeiro e fevereiro.
    const water = february.cash.events.find((e) => e.label === 'Água' && e.date === '2027-03-12');
    assert.deepEqual([water?.amount, water?.estimated], [-10270, true]);
  });

  test('categoria ensinada vale para os outros lançamentos iguais e para os próximos', async () => {
    const food = await categoryId(db, user, 'Alimentação');
    const entries = await entriesOf(db, user, '2027-01');
    const feira = entries.filter((e) => e.description.includes('FULANO DA FEIRA'));
    assert.equal(feira.length, 3);
    const changed = await updateEntry(db, user, feira[0].id, { categoryId: food });
    // Os outros dois Pix para a mesma pessoa mudam junto.
    assert.equal(changed.alsoChanged, 2);

    // Categoria numa parcela vale para a compra inteira.
    const shopping = await categoryId(db, user, 'Compras');
    await updateEntry(db, user, find(entries, 'LOJA DE MOVEI PARC 01/10').id, { categoryId: shopping });
    const after = await entriesOf(db, user, '2027-01', '2027-02');
    assert.ok(after.filter((e) => e.description.includes('FULANO DA FEIRA')).every((e) => e.categoryId === food));
    assert.ok(after.filter((e) => e.description.startsWith('LOJA DE MOVEI')).every((e) => e.categoryId === shopping));

    // Uma escolha feita à mão não é trocada por uma regra aprendida depois.
    const other = await categoryId(db, user, 'Outros gastos');
    await updateEntry(db, user, feira[1].id, { categoryId: other });
    await updateEntry(db, user, feira[0].id, { categoryId: food });
    const final = await entriesOf(db, user, '2027-01');
    assert.equal(final.find((e) => e.id === feira[1].id)?.categoryId, other);
  });

  test('lista do que falta classificar: só o que está sem categoria e sem conta, depois do início', async () => {
    const pending = await listEntries(db, user, { uncategorized: true, since: settings.startDate });
    const summary = await buildSummary(db, user, '2027-02-12');
    assert.ok(pending.length > 0);
    assert.equal(pending.length, summary.pending.uncategorized);
    assert.ok(pending.every((e) => !e.categoryId && !e.billMonthId && e.date >= settings.startDate));
  });

  test('desligar um lançamento de uma conta: o sistema não volta a ligá-lo sozinho', async () => {
    const entries = await entriesOf(db, user, '2027-01');
    const condo = find(entries, 'CONDOMINIO EXEMPLO');
    await updateEntry(db, user, condo.id, { billId: null });
    await afterChange(db, user, settings, '2027-02-12');
    assert.equal(find(await entriesOf(db, user, '2027-01'), 'CONDOMINIO EXEMPLO').billName, null);
    // Ligando de volta à mão, a conta aprende o texto do pagamento.
    await updateEntry(db, user, condo.id, { billId: bills['Condomínio'].id });
    assert.equal(find(await entriesOf(db, user, '2027-01'), 'CONDOMINIO EXEMPLO').billName, 'Condomínio');
    const learned = await db.query<{ pattern: string }>('SELECT pattern FROM fin_bills WHERE id = $1', [
      bills['Condomínio'].id,
    ]);
    assert.equal(learned[0].pattern, 'PAGAMENTO DE BOLETO - CONDOMINIO EXEMPLO');
  });

  test('desfazer uma importação tira só o que ela trouxe', async () => {
    const imports = await db.query<{ id: string }>(
      `SELECT id FROM fin_imports WHERE user_id = $1 AND file_name = 'extrato-app-fev27.csv'`,
      [user],
    );
    const removed = await undoImport(db, user, imports[0].id);
    assert.equal(removed, 3);
    await afterChange(db, user, settings, '2027-02-12');
    const summary = await buildSummary(db, user, '2027-02-12', '2027-01');
    // Sem o depósito de fevereiro, o salário de janeiro volta a ser previsão.
    assert.equal(summary.month.salary.real, false);
    assert.equal((await entriesOf(db, user, '2027-01')).length > 0, true);
    assert.equal((await entriesOf(db, user, '2027-02')).filter((e) => e.source === 'conta').length, 0);
  });
});
