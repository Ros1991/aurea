import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FinBill, FinSettings } from '../../../shared/finance';
import type { Db } from '../../db';
import { listProjects, updateProject } from '../../projects';
import { initPush } from '../../push';
import { deleteTask, listTasks, updateTask } from '../../tasks';
import { morningNote } from '../agenda';
import { checkAlerts, notifySalary } from '../alerts';
import { createBill, deleteBill, updateBill, updateBillMonth } from '../bills';
import { updateEntry } from '../entries';
import { afterChange, buildSummary } from '../routes';
import { ensureSetup, setSalaryForecast, updateSettings } from '../store';
import { addUser, categoryId, entriesOf, find, importFixture, testDb } from './helpers';

// Ligação com a agenda (tarefas das contas, baixa pela tarefa, bom-dia) e os avisos.

describe('contas a pagar na agenda', () => {
  let db: Db;
  let user: string;
  let settings: FinSettings;
  let condo: FinBill;
  let water: FinBill;

  const tasks = async () => listTasks(db, user, '2026-12-01', '2027-12-31');
  const task = async (date: string, name: string) => {
    const found = (await tasks()).find((t) => t.date === date && t.title.startsWith(name));
    if (!found) throw new Error(`tarefa não encontrada: ${name} em ${date}`);
    return found;
  };

  before(async () => {
    db = await testDb();
    user = await addUser(db, 'agenda@exemplo.test');
    settings = await ensureSetup(db, user, '2026-12-28');
    settings = await updateSettings(db, user, { openingBalance: 200000, setupDone: true }, '2026-12-28');
    await setSalaryForecast(db, user, '2026-12', 750000);
    condo = await createBill(db, user, { name: 'Condomínio', kind: 'fixa', amount: 85000, dueDay: 5 }, '2027-01');
    water = await createBill(db, user, { name: 'Água', kind: 'variavel', amount: 9000, dueDay: 12 }, '2027-01');
    await afterChange(db, user, settings, '2027-01-02');
  });
  after(() => db.close());

  test('a tarefa é uma tarefa comum da agenda, no projeto Finanças', async () => {
    const [project] = await listProjects(db, user);
    const first = await task('2027-01-05', 'Condomínio');
    assert.equal(first.title, 'Condomínio · R$ 850,00');
    assert.equal(first.projectId, project.id);
    assert.equal(first.done, false);
    assert.equal(first.startTime, null);
    assert.equal(first.note, 'Conta a pagar (Finanças)');
    // Rodar de novo não cria tarefa repetida.
    await afterChange(db, user, settings, '2027-01-02');
    await afterChange(db, user, settings, '2027-01-03');
    assert.equal((await tasks()).length, 4);
  });

  test('marcar a tarefa à mão vale como pagamento', async () => {
    const first = await task('2027-01-05', 'Condomínio');
    await updateTask(db, user, first.id, { done: true });
    const summary = await buildSummary(db, user, '2027-01-06');
    const paid = summary.month.bills.find((b) => b.name === 'Condomínio');
    assert.deepEqual([paid?.paid, paid?.paidBy], [true, 'manual']);
    // Paga, ela sai da projeção do caixa.
    assert.ok(!summary.cash.events.some((e) => e.label === 'Condomínio' && e.date < '2027-02-01'));
    // A água, que venceria dia 12, continua prevista.
    assert.ok(summary.cash.events.some((e) => e.label === 'Água' && e.date === '2027-01-12'));
  });

  test('mudar o valor ou o dia da conta acerta as tarefas em aberto', async () => {
    condo = await updateBill(db, user, condo.id, { amount: 90000, dueDay: 7 }, '2028-01');
    await afterChange(db, user, settings, '2027-01-06');
    const next = await task('2027-02-07', 'Condomínio');
    assert.equal(next.title, 'Condomínio · R$ 900,00');
    // A de janeiro já estava feita: fica como estava.
    const done = await task('2027-01-05', 'Condomínio');
    assert.deepEqual([done.title, done.done], ['Condomínio · R$ 850,00', true]);
  });

  test('valor só de um mês, e título que a pessoa reescreveu é respeitado', async () => {
    const rows = await db.query<{ id: string }>(
      `SELECT id FROM fin_bill_months WHERE bill_id = $1 AND month = '2027-02'`,
      [water.id],
    );
    await updateBillMonth(db, user, rows[0].id, { amount: 12345 });
    await afterChange(db, user, settings, '2027-01-06');
    // Com o valor digitado, deixa de ser estimativa.
    assert.equal((await task('2027-02-12', 'Água')).title, 'Água · R$ 123,45');

    const january = await task('2027-01-12', 'Água');
    await updateTask(db, user, january.id, { title: 'Pagar a água (boleto na gaveta)' });
    await updateBill(db, user, water.id, { amount: 9500 }, '2028-01');
    await afterChange(db, user, settings, '2027-01-06');
    assert.equal((await tasks()).find((t) => t.id === january.id)?.title, 'Pagar a água (boleto na gaveta)');
  });

  test('tarefa apagada pela pessoa não volta', async () => {
    const next = await task('2027-02-12', 'Água');
    await deleteTask(db, user, next.id);
    await afterChange(db, user, settings, '2027-01-07');
    await afterChange(db, user, settings, '2027-01-20');
    assert.ok(!(await tasks()).some((t) => t.date === '2027-02-12'));
    // A conta continua existindo nas contas do mês.
    const february = await buildSummary(db, user, '2027-01-20', '2027-02');
    assert.ok(february.month.bills.some((b) => b.name === 'Água' && b.amount === 12345));
  });

  test('pular um mês tira a conta das contas, do caixa e do bom-dia', async () => {
    const rows = await db.query<{ id: string }>(
      `SELECT id FROM fin_bill_months WHERE bill_id = $1 AND month = '2027-03'`,
      [condo.id],
    );
    await updateBillMonth(db, user, rows[0].id, { skipped: true });
    const march = await buildSummary(db, user, '2027-01-20', '2027-03');
    assert.equal(march.month.bills.find((b) => b.name === 'Condomínio')?.skipped, true);
    assert.equal(march.month.billsTotal, 9500);
    assert.equal(await morningNote(db, user, '2027-03-07'), '');
  });

  test('bom-dia: o que vence hoje e amanhã', async () => {
    assert.equal(await morningNote(db, user, '2027-02-07'), ' Hoje vence: Condomínio (R$ 900,00).');
    assert.equal(await morningNote(db, user, '2027-02-06'), ' Amanhã vence: Condomínio (R$ 900,00).');
    assert.equal(await morningNote(db, user, '2027-02-11'), ' Amanhã vence: Água (R$ 123,45).');
    assert.equal(await morningNote(db, user, '2027-02-09'), '');
    // Conta já paga (tarefa feita) não é lembrada.
    assert.equal(await morningNote(db, user, '2027-01-05'), '');
    // Quem nunca abriu o módulo não recebe nada, e nada é criado para a pessoa.
    const other = await addUser(db, 'so-agenda@exemplo.test');
    assert.equal(await morningNote(db, other, '2027-02-07'), '');
    assert.deepEqual(await db.query('SELECT 1 FROM fin_settings WHERE user_id = $1', [other]), []);
  });

  test('bom-dia inclui a fatura do cartão no dia do vencimento', async () => {
    await importFixture(db, user, 'fatura-fechada-jan27.txt', '2027-01-12');
    assert.equal(await morningNote(db, user, '2027-01-20'), ' Hoje vence: fatura do cartão (R$ 1.012,30).');
    assert.equal(
      await morningNote(db, user, '2027-01-19'),
      ' Amanhã vence: fatura do cartão (R$ 1.012,30).',
    );
  });

  test('apagar a conta tira as tarefas em aberto e deixa as já feitas', async () => {
    await deleteBill(db, user, condo.id);
    const left = (await tasks()).filter((t) => t.title.startsWith('Condomínio'));
    assert.deepEqual(
      left.map((t) => [t.date, t.done]),
      [['2027-01-05', true]],
    );
    const summary = await buildSummary(db, user, '2027-01-20', '2027-02');
    assert.ok(!summary.month.bills.some((b) => b.name === 'Condomínio'));
  });
});

describe('avisos', () => {
  let db: Db;
  let user: string;
  let settings: FinSettings;

  const keys = async () =>
    (await db.query<{ key: string }>('SELECT key FROM fin_alerts WHERE user_id = $1 ORDER BY key', [user])).map(
      (r) => r.key,
    );
  /** O dia da importação vem do relógio do banco; os testes fixam um dia para não depender dele. */
  const importedOn = (day: string) =>
    db.query('UPDATE fin_imports SET created_at = $2::timestamptz WHERE user_id = $1', [user, `${day}T12:00:00Z`]);

  before(async () => {
    db = await testDb();
    const log = console.log;
    console.log = () => undefined;
    await initPush(db);
    console.log = log;
    user = await addUser(db, 'avisos@exemplo.test');
    settings = await ensureSetup(db, user, '2026-12-28');
    settings = await updateSettings(db, user, { openingBalance: 200000, setupDone: true }, '2026-12-28');
    // Salário curto de propósito, para os avisos de livre e de saldo aparecerem.
    await setSalaryForecast(db, user, '2026-12', 110000);
    await createBill(db, user, { name: 'Condomínio', kind: 'fixa', amount: 30000, dueDay: 5 }, '2027-01');
    await afterChange(db, user, settings, '2027-01-02');
  });
  after(() => db.close());

  test('sem nada importado e antes do início, nenhum aviso', async () => {
    await checkAlerts(db, user, '2026-12-30');
    assert.deepEqual(await keys(), []);
  });

  test('fatura fechou: avisa uma vez só, com o valor', async () => {
    await importFixture(db, user, 'fatura-fechada-jan27.txt', '2027-01-11');
    await importedOn('2027-01-11');
    await checkAlerts(db, user, '2027-01-11');
    await checkAlerts(db, user, '2027-01-12');
    const all = await keys();
    assert.equal(all.filter((k) => k === 'fatura-fechou:2027-01').length, 1);
    // Ganho de 1.100 - condomínio de 300 - parcelas de 190 = 610 para o dia a dia; o cartão já
    // levou 542,30 disso (89%).
    assert.ok(all.includes('livre-80:2027-01'), all.join(', '));
  });

  test('faz dias que não importo: um lembrete a cada cinco dias parado', async () => {
    await checkAlerts(db, user, '2027-01-14');
    assert.ok(!(await keys()).some((k) => k.startsWith('sem-importar')));
    await checkAlerts(db, user, '2027-01-16');
    await checkAlerts(db, user, '2027-01-18');
    await checkAlerts(db, user, '2027-01-21');
    assert.deepEqual(
      (await keys()).filter((k) => k.startsWith('sem-importar')),
      ['sem-importar:2027-01-11:1', 'sem-importar:2027-01-11:2'],
    );
  });

  test('passei do livre', async () => {
    await importFixture(db, user, 'extrato-jan27.csv', '2027-01-29');
    await importedOn('2027-01-29');
    // O Pix de 8.000 ainda não foi classificado como salário: aqui ele é trocado por uma
    // transferência, para o mês ficar apertado de verdade.
    const entries = await entriesOf(db, user, '2027-01');
    await updateEntry(db, user, find(entries, 'EMPRESA EXEMPLO').id, {
      categoryId: await categoryId(db, user, 'Transferências'),
    });
    await checkAlerts(db, user, '2027-01-29');
    const all = await keys();
    assert.ok(all.includes('livre-estourou:2027-01'), all.join(', '));
  });

  test('salário caiu: aviso com o livre recalculado', async () => {
    const entries = await entriesOf(db, user, '2027-01');
    await updateEntry(db, user, find(entries, 'EMPRESA EXEMPLO').id, {
      categoryId: await categoryId(db, user, 'Salário'),
    });
    await notifySalary(db, user, '2027-01-29');
    await notifySalary(db, user, '2027-01-30');
    assert.equal((await keys()).filter((k) => k === 'salario:2026-12').length, 1);
  });

  test('com o sino do projeto Finanças desligado, nenhum aviso sai', async () => {
    const [project] = await listProjects(db, user);
    await updateProject(db, user, project.id, { notify: false });
    const beforeKeys = await keys();
    await checkAlerts(db, user, '2027-02-11');
    await checkAlerts(db, user, '2027-02-25');
    assert.deepEqual(await keys(), beforeKeys);
    // Religando, os avisos voltam.
    await updateProject(db, user, project.id, { notify: true });
    await checkAlerts(db, user, '2027-02-25');
    assert.ok((await keys()).length > beforeKeys.length);
  });

  test('saldo projetado negativo nos próximos 30 dias', async () => {
    const tight = await addUser(db, 'apertado@exemplo.test');
    const own = await ensureSetup(db, tight, '2026-12-28');
    await updateSettings(db, tight, { openingBalance: 100000, setupDone: true }, '2026-12-28');
    await createBill(db, tight, { name: 'Aluguel', kind: 'fixa', amount: 250000, dueDay: 15 }, '2027-01');
    await afterChange(db, tight, own, '2027-01-03');
    await checkAlerts(db, tight, '2027-01-03');
    const rows = await db.query<{ key: string }>('SELECT key FROM fin_alerts WHERE user_id = $1', [tight]);
    // Com R$ 1.000 na conta e um aluguel de R$ 2.500 no dia 15, o saldo fica negativo.
    assert.deepEqual(rows, [{ key: 'negativo:2027-01' }]);
  });
});
