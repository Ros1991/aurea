import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Db } from '../../db';
import { initPush } from '../../push';
import { listTasks } from '../../tasks';
import { checkAlerts, notifySalary } from '../alerts';
import { billFromStart, createBill } from '../bills';
import { listEntries, updateEntry } from '../entries';
import { afterChange, buildSummary } from '../routes';
import { ensureSetup, updateSettings } from '../store';
import { addUser, categoryId, importFixture, testDb } from './helpers';

// O começo: cada pessoa escolhe o próprio dia de corte, e nada de aviso sai antes de ela concluir.

describe('começo guiado', () => {
  let db: Db;

  const alerts = async (user: string) =>
    (await db.query<{ key: string }>('SELECT key FROM fin_alerts WHERE user_id = $1 ORDER BY key', [user])).map(
      (r) => r.key,
    );

  before(async () => {
    db = await testDb();
    const log = console.log;
    console.log = () => undefined;
    await initPush(db);
    console.log = log;
  });
  after(() => db.close());

  test('quem só abriu a seção ainda não começou', async () => {
    const user = await addUser(db, 'curiosa@exemplo.test');
    const settings = await ensureSetup(db, user, '2026-12-28');
    assert.equal(settings.setupDone, false);
    // Sugestão para quem chega no fim do mês: começar no dia 1º do mês seguinte.
    assert.equal(settings.startDate, '2027-01-01');
    const summary = await buildSummary(db, user, '2026-12-28');
    assert.equal(summary.settings.setupDone, false);
  });

  test('o dia de corte é escolha da pessoa, dentro do limite', async () => {
    const user = await addUser(db, 'corte@exemplo.test');
    const today = '2026-12-28';
    await ensureSetup(db, user, today);

    // No meio do mês, para trás ou para a frente.
    assert.equal((await updateSettings(db, user, { startDate: '2026-12-15' }, today)).startDate, '2026-12-15');
    assert.equal((await updateSettings(db, user, { startDate: '2027-06-10' }, today)).startDate, '2027-06-10');
    assert.equal((await updateSettings(db, user, { startDate: '2025-01-01' }, today)).startDate, '2025-01-01');

    await assert.rejects(updateSettings(db, user, { startDate: '2024-12-27' }, today), /Escolha um dia de início entre/);
    await assert.rejects(updateSettings(db, user, { startDate: '2027-12-29' }, today), /Escolha um dia de início entre/);
    await assert.rejects(updateSettings(db, user, { startDate: '2027-02-30' }, today), /Dia de início inválido/);
    await assert.rejects(updateSettings(db, user, { setupDone: 'sim' }, today), /Opção inválida/);

    // Concluir o começo não mexe no resto.
    const done = await updateSettings(db, user, { setupDone: true }, today);
    assert.equal(done.setupDone, true);
    assert.equal(done.startDate, '2025-01-01');
    // Um dia antigo que já estava salvo continua valendo quando só outro campo muda.
    const later = await updateSettings(db, user, { startDate: '2025-01-01', salaryDay: 5 }, '2027-06-01');
    assert.equal(later.salaryDay, 5);
  });

  test('enquanto o começo não é concluído, nenhum aviso sai', async () => {
    const user = await addUser(db, 'silencio@exemplo.test');
    let settings = await ensureSetup(db, user, '2026-12-28');
    await createBill(db, user, { name: 'Condomínio', kind: 'fixa', amount: 30000, dueDay: 5 }, '2027-01');
    await afterChange(db, user, settings, '2027-01-02');
    await importFixture(db, user, 'fatura-fechada-jan27.txt', '2027-01-11');

    await checkAlerts(db, user, '2027-01-11');
    await notifySalary(db, user, '2027-01-11');
    assert.deepEqual(await alerts(user), []);

    settings = await updateSettings(db, user, { setupDone: true }, '2027-01-11');
    await checkAlerts(db, user, '2027-01-11');
    assert.ok((await alerts(user)).includes('fatura-fechou:2027-01'));
  });

  test('primeira importação: o que é de antes do corte pode ser classificado, mas não entra nas contas', async () => {
    const user = await addUser(db, 'primeira@exemplo.test');
    const today = '2027-01-30';
    await ensureSetup(db, user, today);
    const settings = await updateSettings(db, user, { startDate: '2027-02-01' }, today);
    await importFixture(db, user, 'extrato-jan27.csv', today);

    let summary = await buildSummary(db, user, today);
    assert.equal(summary.pending.uncategorized, 0);
    assert.ok(summary.pending.uncategorizedBefore > 0);
    assert.deepEqual(await listEntries(db, user, { uncategorized: true, since: settings.startDate }), []);
    const before = await listEntries(db, user, { uncategorized: true });
    assert.equal(before.length, summary.pending.uncategorizedBefore);

    // Marcar o depósito como salário já na primeira importação ensina a regra para os próximos.
    const deposit = before.find((e) => e.description.includes('EMPRESA EXEMPLO'));
    assert.ok(deposit);
    await updateEntry(db, user, deposit.id, { categoryId: await categoryId(db, user, 'Salário') });
    summary = await buildSummary(db, user, today);
    assert.ok(summary.pending.uncategorizedBefore < before.length);
    // Nada de janeiro entra no resultado de fevereiro, que é o primeiro mês do controle.
    assert.equal(summary.month.month, '2027-02');
    assert.equal(summary.month.spot, 0);
    assert.equal(summary.month.otherIncome, 0);
  });

  test('dia de corte que já passou: a conta cadastrada no começo vale desde lá', async () => {
    // Início em novembro, cadastro em janeiro: a conta existe desde novembro e as três parcelas
    // que faltam contam de janeiro.
    assert.deepEqual(billFromStart({ name: 'Seguro', remaining: 3 }, '2026-11', '2027-01'), {
      name: 'Seguro',
      firstMonth: '2026-11',
      lastMonth: '2027-03',
    });
    assert.deepEqual(billFromStart({ name: 'Água' }, '2026-11', '2027-01'), { name: 'Água', firstMonth: '2026-11' });
    // Início no mês atual ou à frente: nada muda.
    const body = { name: 'Água', remaining: 3 };
    assert.equal(billFromStart(body, '2027-01', '2027-01'), body);

    const user = await addUser(db, 'passado@exemplo.test');
    const today = '2027-01-16';
    await ensureSetup(db, user, today);
    const settings = await updateSettings(db, user, { startDate: '2026-11-01' }, today);
    const bill = await createBill(
      db,
      user,
      billFromStart({ name: 'Condomínio', kind: 'fixa', amount: 85000, dueDay: 5 }, '2026-11', '2027-01'),
      '2027-01',
    );
    assert.equal(bill.firstMonth, '2026-11');
    await afterChange(db, user, settings, today);
    const november = await buildSummary(db, user, today, '2026-11');
    assert.deepEqual(november.month.bills.map((b) => b.name), ['Condomínio']);
    // Contas de meses que já passaram não viram tarefa atrasada na agenda.
    const old = await listTasks(db, user, '2026-11-01', '2026-12-31');
    assert.deepEqual(old, []);
  });

  test('começo no meio do mês: conta vencida antes do corte não entra nem vira tarefa', async () => {
    const user = await addUser(db, 'meio-do-mes@exemplo.test');
    const today = '2027-01-16';
    await ensureSetup(db, user, today);
    const settings = await updateSettings(db, user, { startDate: '2027-01-15', openingBalance: 100000 }, today);
    await createBill(db, user, { name: 'Condomínio', kind: 'fixa', amount: 85000, dueDay: 5 }, '2027-01');
    await createBill(db, user, { name: 'Internet', kind: 'fixa', amount: 12000, dueDay: 25 }, '2027-01');
    await afterChange(db, user, settings, today);

    const summary = await buildSummary(db, user, today);
    assert.equal(summary.month.partialFrom, '2027-01-15');
    assert.deepEqual(summary.month.bills.map((b) => b.name), ['Internet']);
    // Em fevereiro as duas contas valem.
    const february = await buildSummary(db, user, today, '2027-02');
    assert.equal(february.month.partialFrom, null);
    assert.deepEqual(february.month.bills.map((b) => b.name), ['Condomínio', 'Internet']);

    const january = await listTasks(db, user, '2027-01-01', '2027-01-31');
    assert.deepEqual(january.map((t) => t.title), ['Internet · R$ 120,00']);
  });
});
