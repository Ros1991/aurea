import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FinSettings } from '../../../shared/finance';
import type { Db } from '../../db';
import { HttpError } from '../../http';
import { listEntries } from '../entries';
import { createNote, deleteNote, invoiceOfCharge } from '../notes';
import { afterChange, buildSummary } from '../routes';
import { ensureSetup, setSalaryForecast, updateSettings } from '../store';
import { addUser, categoryId, entriesOf, find, importFixture, testDb } from './helpers';

// Anotações feitas à mão (pela tela ou pela conversa) e a conferência delas quando o arquivo do
// banco chega. Os testes rodam em ordem e um continua do outro, como um mês de uso.

describe('anotações à mão e a conferência com o arquivo do banco', () => {
  let db: Db;
  let user: string;
  let settings: FinSettings;

  const note = async (today: string, body: Record<string, unknown>) => {
    const created = await createNote(db, user, settings, body, today);
    await afterChange(db, user, settings, today);
    return created;
  };
  const manual = async () => {
    const all = await entriesOf(db, user, '2027-01', '2027-02');
    return all.filter((e) => e.manual).map((e) => e.description).sort();
  };

  before(async () => {
    db = await testDb();
    user = await addUser(db, 'anotacoes@exemplo.test');
    await ensureSetup(db, user, '2026-12-28');
    settings = await updateSettings(db, user, { openingBalance: 200000, setupDone: true }, '2026-12-28');
    await setSalaryForecast(db, user, '2027-01', 800000);
  });
  after(() => db.close());

  test('a fatura em que a compra cai depende do dia do fechamento', () => {
    assert.equal(invoiceOfCharge('2027-01-10', 10), '2027-01');
    assert.equal(invoiceOfCharge('2027-01-11', 10), '2027-02');
    assert.equal(invoiceOfCharge('2027-12-15', 10), '2028-01');
  });

  test('gasto anotado no cartão entra no livre na hora', async () => {
    const today = '2027-01-20';
    const before = (await buildSummary(db, user, today)).month;
    assert.equal(before.free, 800000);

    const lanche = await note(today, { description: 'Lanche', amount: 6000, date: '2027-01-18' });
    assert.equal(lanche.source, 'cartao');
    assert.equal(lanche.amount, -6000);

    const month = (await buildSummary(db, user, today)).month;
    assert.equal(month.spot, 6000);
    assert.equal(month.free, 794000);

    const entry = find(await entriesOf(db, user, '2027-01'), 'Lanche');
    assert.equal(entry.manual, true);
    // Compra depois do dia 10: cai na fatura de fevereiro.
    assert.equal(entry.invoiceMonth, '2027-02');
  });

  test('compra parcelada anotada: uma parcela por mês no livre, inteira no resultado', async () => {
    const today = '2027-01-20';
    const celular = await note(today, { description: 'Celular', amount: 100000, parcels: 3, date: '2027-01-15' });
    assert.equal(celular.parcels, 3);
    assert.equal(celular.parcelAmount, 33333);

    const summary = await buildSummary(db, user, today);
    // O arredondamento fica na primeira parcela.
    assert.equal(summary.month.parcels, 33334);
    assert.equal(summary.month.free, 800000 - 6000 - 33334);
    assert.equal(summary.month.newInstallments, 100000);
    assert.equal(summary.month.result, 800000 - 6000 - 100000);
    assert.equal(summary.debt.now, 66666);
    assert.equal((await buildSummary(db, user, today, '2027-02')).month.parcels, 33333);
  });

  test('o que não pode ser anotado', async () => {
    const today = '2027-01-20';
    const refused = async (body: Record<string, unknown>, message: RegExp) => {
      await assert.rejects(createNote(db, user, settings, body, today), (err) => {
        assert.ok(err instanceof HttpError);
        assert.match(err.message, message);
        return true;
      });
    };
    await refused({ description: 'Amanhã', amount: 1000, date: '2027-01-21' }, /futuro/);
    await refused({ description: 'Antiga', amount: 1000, date: '2026-10-01' }, /antiga demais/);
    await refused({ description: 'Parcelada na conta', amount: 9000, parcels: 3, source: 'conta' }, /só no cartão/);
    await refused({ description: 'Sem valor', amount: 0 }, /valor/i);
    await refused({ description: '   ', amount: 1000 }, /o que foi/);
    await refused({ description: 'Ganho no cartão', amount: 1000, kind: 'receita', source: 'cartao' }, /conta/);
  });

  test('extrato importado: o lançamento do banco fica no lugar da anotação', async () => {
    const today = '2027-01-29';
    const mercado = await categoryId(db, user, 'Mercado');
    // Valor exato, dia próximo; com a categoria que a pessoa escolheu.
    await note(today, { description: 'Feira', amount: 12000, source: 'conta', date: '2027-01-02', categoryId: mercado });
    // Valor arredondado ao anotar: R$ 310 para uma compra de R$ 310,45.
    await note(today, { description: 'Mercado do mês', amount: 31000, source: 'conta', date: '2027-01-08' });
    // Um ganho avulso.
    await note(today, { description: 'Reembolso', amount: 5000, kind: 'receita', date: '2027-01-15' });
    // Dentro do período do extrato e sem par nele: sai.
    await note(today, { description: 'Pix que não aconteceu', amount: 3300, source: 'conta', date: '2027-01-10' });
    // Dos últimos dias: pode ainda não ter aparecido no extrato, então fica.
    await note(today, { description: 'Pix recente', amount: 2000, source: 'conta', date: '2027-01-28' });

    const spotBefore = (await buildSummary(db, user, today)).month.spot;
    assert.equal(spotBefore, 6000 + 12000 + 31000 + 3300 + 2000);

    const result = await importFixture(db, user, 'extrato-jan27.csv', today);
    assert.equal(result.notesMatched, 3);
    assert.equal(result.notesDropped, 1);
    assert.deepEqual(await manual(), ['Celular', 'Lanche', 'Pix recente']);

    // A categoria escolhida na anotação passou para o lançamento do banco, que veio sem nenhuma.
    const entries = await entriesOf(db, user, '2027-01');
    const feira = entries.filter((e) => e.amount === -12000);
    assert.equal(feira.length, 1);
    assert.equal(feira[0].manual, false);
    assert.equal(feira[0].categoryId, mercado);
    // O valor que conta agora é o do banco: R$ 310,45, não os R$ 310 anotados.
    // Sobraram duas anotações (lanche e Pix recente); o resto é o que o extrato trouxe.
    const bank = 12000 + 85000 + 31045 + 9530 + 8000 + 8000;
    assert.equal((await buildSummary(db, user, today)).month.spot, 6000 + 2000 + bank);
  });

  test('uma anotação igual a um lançamento já importado não some sozinha', async () => {
    // A conferência só acontece quando um arquivo chega; o que já estava no banco não apaga a anotação.
    const today = '2027-01-29';
    const twin = await note(today, { description: 'Feira de novo', amount: 8000, source: 'conta', date: '2027-01-28' });
    assert.ok((await manual()).includes('Feira de novo'));
    await deleteNote(db, user, twin.id);
    assert.ok(!(await manual()).includes('Feira de novo'));
  });

  test('fatura fechada: o que foi anotado e veio fica do banco; o que não veio sai', async () => {
    // Compra anotada que não vai aparecer na fatura (foi cancelada, por exemplo).
    await note('2027-01-29', { description: 'Compra cancelada', amount: 4500, date: '2027-01-22' });
    // Compra feita na véspera do fechamento: pode ter ficado para a fatura seguinte.
    await note('2027-02-09', { description: 'Compra de última hora', amount: 7700, date: '2027-02-09' });
    assert.equal(find(await entriesOf(db, user, '2027-02'), 'Compra de última hora').invoiceMonth, '2027-02');

    const today = '2027-02-11';
    const result = await importFixture(db, user, 'fatura-fechada-fev27.txt', today);
    assert.equal(result.invoiceMonth, '2027-02');
    // O lanche e o celular em 3 vezes estavam na fatura.
    assert.equal(result.notesMatched, 2);
    assert.equal(result.notesDropped, 1);
    assert.deepEqual(await manual(), ['Compra de última hora', 'Pix recente']);
    assert.equal(find(await entriesOf(db, user, '2027-02'), 'Compra de última hora').invoiceMonth, '2027-03');

    // A compra parcelada agora é a do banco: uma só, com as três parcelas.
    const summary = await buildSummary(db, user, today, '2027-01');
    const celulares = summary.debt.plans.filter((p) => /CELULAR/i.test(p.description));
    assert.equal(celulares.length, 1);
    assert.equal(celulares[0].parcels, 3);
    assert.equal(summary.debt.plans.filter((p) => p.description === 'Celular').length, 0);
    const manualPlans = await db.query('SELECT id FROM fin_installments WHERE user_id = $1 AND manual = TRUE', [user]);
    assert.equal(manualPlans.length, 0);
  });

  test('só o que foi anotado à mão pode ser apagado', async () => {
    const entries = await listEntries(db, user, { month: '2027-01' });
    const bank = entries.find((e) => !e.manual);
    assert.ok(bank);
    await assert.rejects(deleteNote(db, user, bank.id), /anotado à mão/);
    await assert.rejects(deleteNote(db, user, 'nao-existe'), /não existe/);

    // Apagar a anotação de uma compra parcelada leva a compra inteira.
    const tv = await note('2027-02-11', { description: 'Televisão', amount: 240000, parcels: 12, date: '2027-02-11' });
    const before = (await buildSummary(db, user, '2027-02-11')).debt.now;
    await deleteNote(db, user, tv.id);
    await afterChange(db, user, settings, '2027-02-11');
    assert.equal((await buildSummary(db, user, '2027-02-11')).debt.now, before - 220000);
    const left = await db.query('SELECT id FROM fin_installments WHERE user_id = $1 AND manual = TRUE', [user]);
    assert.equal(left.length, 0);
  });
});
