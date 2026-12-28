import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Db } from '../../db';
import { listTasks } from '../../tasks';
import { financeChat, financeToolsFor } from '../aura';
import { listEntries } from '../entries';
import { buildSummary } from '../routes';
import { ensureSetup, setSalaryForecast, updateSettings } from '../store';
import { addUser, importFixture, testDb } from './helpers';

// As finanças na conversa com a Áurea. Aqui as ferramentas são chamadas direto, como o modelo
// chamaria: nenhum teste fala com a Anthropic.

describe('finanças na conversa', () => {
  let db: Db;
  let user: string;
  const today = '2027-02-12';
  const now = new Date('2027-02-12T15:00:00Z');
  const person = (id: string) => ({ id, email: 'conversa@exemplo.test', timezone: 'America/Sao_Paulo' });

  let run: (name: string, input: unknown) => Promise<{ content: string; isError: boolean; actions: { kind: string; title: string }[]; changed: { tasks: boolean; finance?: boolean } }>;
  // O que a ferramenta devolveu, já lido.
  const ask = async (name: string, input: unknown = {}) => {
    const outcome = await run(name, input);
    assert.equal(outcome.isError, false, outcome.content);
    return { ...outcome, data: JSON.parse(outcome.content) };
  };
  const refused = async (name: string, input: unknown, message: RegExp) => {
    const outcome = await run(name, input);
    assert.equal(outcome.isError, true, outcome.content);
    assert.match(outcome.content, message);
    assert.deepEqual(outcome.actions, []);
    assert.equal(outcome.changed.finance ?? false, false);
  };

  before(async () => {
    db = await testDb();
    user = await addUser(db, 'conversa@exemplo.test');
  });
  after(() => db.close());

  test('quem ainda não começou não tem ferramenta nem número: só um aviso de onde começar', async () => {
    const chat = await financeChat(db, person(user), now);
    assert.ok(chat);
    assert.deepEqual(chat.tools, []);
    assert.equal(chat.guide, '');
    assert.match(chat.context, /ainda não começou a usar/);
    assert.equal(chat.handles('ver_financas'), false);
  });

  test('quem já usa ganha as ferramentas; o contexto de toda mensagem não leva número nenhum', async () => {
    await ensureSetup(db, user, '2026-12-28');
    await updateSettings(db, user, { openingBalance: 200000, setupDone: true }, '2026-12-28');
    await setSalaryForecast(db, user, '2027-01', 987600);
    await importFixture(db, user, 'extrato-jan27.csv', today);
    await importFixture(db, user, 'fatura-fechada-fev27.txt', today);

    const chat = await financeChat(db, person(user), now);
    assert.ok(chat);
    assert.equal(chat.tools.length, 12);
    const names = chat.tools.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    for (const tool of chat.tools) {
      assert.ok(chat.handles(tool.name), tool.name);
      assert.ok(chat.labels[tool.name], tool.name);
      assert.equal(tool.input_schema.type, 'object');
    }
    // Só o dia em que o controle começa: nada de saldo, salário ou gasto.
    assert.match(chat.context, /01\/01\/2027/);
    assert.doesNotMatch(chat.context, /R\$|9\.?876|2\.?000/);
    assert.doesNotMatch(chat.guide, /9\.?876/);
    // A assistente se chama Áurea.
    assert.doesNotMatch(`${chat.guide}${chat.context}`, /\bAura\b/);

    run = (await financeToolsFor(db, user, today)).run;
  });

  test('ver_financas traz o mesmo livre que a tela mostra', async () => {
    const { month, cash } = await buildSummary(db, user, today);
    const { data, actions, changed } = await ask('ver_financas');
    assert.equal(data.mes, '2027-02');
    assert.equal(data.livre_para_gastar.valor, month.free / 100);
    assert.equal(data.livre_para_gastar.dias_restantes, month.daysLeft);
    assert.equal(data.ganho.salario, 9876);
    assert.equal(data.conta_corrente.saldo, cash.balance / 100);
    assert.equal(data.proximos_meses[0].mes, '2027-02');
    assert.equal(data.proximos_meses.length, 6);
    // Consultar não muda nada.
    assert.deepEqual(actions, []);
    assert.equal(changed.finance ?? false, false);

    // Mês fora do controle: mostra o que existe e avisa.
    const old = await ask('ver_financas', { mes: '2025-05' });
    assert.match(old.data.aviso, /Não há dados para 2025-05/);
    await refused('ver_financas', { mes: 'fevereiro' }, /AAAA-MM/);
  });

  test('"comprei um tênis de 300 em 3x": anota, e o livre cai uma parcela', async () => {
    const before = (await buildSummary(db, user, today)).month;
    const { data, actions, changed } = await ask('anotar_gasto', { descricao: 'Tênis', valor: 300, parcelas: 3 });
    assert.deepEqual(data.anotado.parcelas, 3);
    assert.equal(data.anotado.valor, 300);
    assert.equal(data.anotado.valor_da_parcela, 100);
    assert.equal(data.anotado.forma, 'cartao');
    assert.equal(data.anotado.dia, today);
    assert.equal(data.livre_do_mes_agora.valor, (before.free - 10000) / 100);
    assert.deepEqual(actions, [{ kind: 'financas', title: 'Gasto anotado: Tênis' }]);
    assert.equal(changed.finance, true);

    const after = await buildSummary(db, user, today);
    assert.equal(after.month.newInstallments, before.newInstallments + 30000);
    assert.equal(after.debt.now, (await ask('ver_financas')).data.divida_parcelada.agora * 100);
  });

  test('gasto à vista com categoria; erro de uso volta explicado, sem gravar nada', async () => {
    const before = (await buildSummary(db, user, today)).month.free;
    const { data } = await ask('anotar_gasto', {
      descricao: 'Almoço',
      valor: 45.9,
      forma: 'conta',
      dia: '2027-02-11',
      categoria: 'alimentacao',
    });
    assert.equal(data.anotado.categoria, 'Alimentação');
    assert.equal(data.livre_do_mes_agora.valor, (before - 4590) / 100);

    await refused('anotar_gasto', { descricao: 'Sem valor' }, /número em reais/);
    await refused('anotar_gasto', { descricao: 'Texto', valor: '300' }, /número em reais/);
    await refused('anotar_gasto', { descricao: 'Negativo', valor: -5 }, /negativo/);
    await refused('anotar_gasto', { descricao: 'Futuro', valor: 10, dia: '2027-03-01' }, /futuro/);
    await refused('anotar_gasto', { descricao: 'X', valor: 10, categoria: 'Foguetes' }, /Categorias dela: .*Mercado/);
    await refused('anotar_gasto', 'tênis de 300', /Entrada inválida/);
    await refused('ferramenta_que_nao_existe', {}, /desconhecida/);
    assert.equal((await buildSummary(db, user, today)).month.free, before - 4590);
  });

  test('anotar algo que o banco já mostrou avisa da possível repetição', async () => {
    // O extrato de janeiro já tem uma compra de R$ 310,45 no dia 8.
    const outcome = await run('anotar_gasto', { descricao: 'Mercado', valor: 310.45, forma: 'conta', dia: '2027-01-09' });
    const data = JSON.parse(outcome.content);
    assert.match(data.aviso, /mesmo valor em 08\/01/);
    await ask('apagar_anotacao', { id: data.anotado.id });
  });

  test('ver_lancamentos acha pelo texto sem acento, e a anotação aparece marcada', async () => {
    const { data } = await ask('ver_lancamentos', { texto: 'tenis' });
    assert.equal(data.quantidade, 1);
    assert.equal(data.lancamentos[0].anotado, true);
    assert.equal(data.lancamentos[0].parcela, '1/3');
    assert.equal(data.lancamentos[0].valor, -100);

    const january = await ask('ver_lancamentos', { de: '2027-01-01', ate: '2027-01-31', origem: 'conta' });
    assert.equal(january.data.quantidade, (await listEntries(db, user, { month: '2027-01', source: 'conta' })).length);
    assert.ok(january.data.lancamentos.every((e: { origem: string }) => e.origem === 'conta'));
    await refused('ver_lancamentos', { de: '2027-02-10', ate: '2027-02-01' }, /antes/);
    assert.match((await ask('ver_lancamentos', { texto: 'nada com esse nome' })).data.aviso, /Nenhum lançamento/);
  });

  test('classificar_lancamentos põe a categoria e conta o que deu errado', async () => {
    const { data: list } = await ask('ver_lancamentos', { texto: 'almoco' });
    const id = list.lancamentos[0].id;
    const { data, actions } = await ask('classificar_lancamentos', {
      itens: [
        { id, categoria: 'Lazer' },
        { id: 'nao-existe', categoria: 'Lazer' },
        { id, categoria: 'Categoria inventada' },
      ],
    });
    assert.equal(data.classificados, 1);
    assert.equal(data.nao_classificados.length, 2);
    assert.equal(actions[0].title, '1 lançamento classificado');
    assert.equal((await ask('ver_lancamentos', { texto: 'almoco' })).data.lancamentos[0].categoria, 'Lazer');
    await refused('classificar_lancamentos', { itens: [{ id: 'nao-existe', categoria: 'Lazer' }] }, /nao_classificados/);
    await refused('classificar_lancamentos', {}, /itens/);
  });

  test('"posso comprar uma TV de 3 mil em 10x?": simula sem gravar', async () => {
    const before = await buildSummary(db, user, today);
    const count = (await listEntries(db, user, { month: '2027-02' })).length;
    const { data, actions, changed } = await ask('simular_compra', { valor: 3000, parcelas: 10 });
    assert.equal(data.compra.valor_da_parcela, 300);
    assert.equal(data.meses.length, 10);
    for (const m of data.meses) {
      assert.equal(Math.round((m.livre_sem_a_compra - m.livre_com_a_compra) * 100), 30000, m.mes);
    }
    assert.equal(data.meses[0].livre_sem_a_compra, before.month.free / 100);
    assert.equal(Math.round((data.divida_parcelada.com_a_compra - data.divida_parcelada.sem_a_compra) * 100), 270000);
    assert.deepEqual(actions, []);
    assert.equal(changed.finance ?? false, false);
    // Nada foi gravado.
    assert.equal((await listEntries(db, user, { month: '2027-02' })).length, count);
    assert.equal((await buildSummary(db, user, today)).debt.now, before.debt.now);

    // À vista na conta: pesa só neste mês e mexe no saldo previsto.
    const spot = await ask('simular_compra', { valor: 500, forma: 'conta' });
    assert.equal(Math.round((spot.data.meses[0].livre_sem_a_compra - spot.data.meses[0].livre_com_a_compra) * 100), 50000);
    assert.equal(spot.data.meses[1].livre_sem_a_compra, spot.data.meses[1].livre_com_a_compra);
    const low = spot.data.menor_saldo_previsto_da_conta;
    assert.equal(Math.round((low.sem_a_compra.valor - low.com_a_compra.valor) * 100), 50000);
    await refused('simular_compra', { valor: 900, parcelas: 3, forma: 'conta' }, /só no cartão/);
    await refused('simular_compra', { valor: 900, parcelas: 2.5 }, /inteiro/);
  });

  test('conta nova vira tarefa na agenda; "paguei" marca a conta do mês', async () => {
    const before = (await buildSummary(db, user, today)).month.free;
    const created = await ask('salvar_conta', { nome: 'Internet', valor: 120, dia_vencimento: 15 });
    assert.equal(created.data.cadastrada.primeiro_mes, '2027-02');
    assert.equal(created.data.livre_do_mes_agora.valor, (before - 12000) / 100);
    // As contas viram tarefas: a agenda também precisa ser recarregada.
    assert.equal(created.changed.tasks, true);
    assert.equal(created.changed.finance, true);
    const tasks = await listTasks(db, user, '2027-02-01', '2027-02-28');
    assert.ok(tasks.some((t) => t.title.startsWith('Internet') && t.date === '2027-02-15'));

    const { data: seen } = await ask('ver_financas');
    const internet = seen.contas_do_mes.lista.find((b: { nome: string }) => b.nome === 'Internet');
    assert.equal(internet.paga, false);
    assert.equal(seen.contas_cadastradas.find((b: { nome: string }) => b.nome === 'Internet').id_da_conta, internet.id_da_conta);

    const paid = await ask('ajustar_conta_do_mes', { id: internet.id_do_mes, paga: true });
    assert.equal(paid.data.conta.paga, true);
    assert.equal(paid.actions[0].title, 'Conta paga: Internet');
    const done = await listTasks(db, user, '2027-02-15', '2027-02-15');
    assert.equal(done.find((t) => t.title.startsWith('Internet'))?.done, true);

    // Valor só deste mês, e depois a conta inteira muda de valor e ganha fim.
    const adjusted = await ask('ajustar_conta_do_mes', { id: internet.id_do_mes, valor: 99.9 });
    assert.equal(adjusted.data.conta.valor, 99.9);
    const changed = await ask('salvar_conta', { id: internet.id_da_conta, valor: 130, faltam_parcelas: 4 });
    assert.equal(changed.data.alterada.valor, 130);
    assert.equal(changed.data.alterada.ultimo_mes, '2027-05');

    await refused('salvar_conta', { nome: 'Sem valor' }, /nome, valor e dia_vencimento/);
    await refused('salvar_conta', { id: 'nao-existe', valor: 10 }, /não existe/);
    await refused('ajustar_conta_do_mes', { id: internet.id_do_mes }, /paga, valor ou pular/);
  });

  test('salário previsto diferente muda o ganho do mês', async () => {
    const { data } = await ask('prever_salario', { mes: '2027-02', valor: 10500 });
    assert.equal(data.cai_na_conta_em, '2027-03');
    assert.equal((await ask('ver_financas')).data.ganho.salario, 10500);
    await refused('prever_salario', { mes: '02/2027', valor: 100 }, /AAAA-MM/);
    await ask('prever_salario', { mes: '2027-02', valor: null });
    assert.equal((await ask('ver_financas')).data.ganho.salario, 9876);
  });

  test('metas pela conversa: criar, guardar, retirar e ver o livre mudar', async () => {
    const before = (await buildSummary(db, user, today)).month.free;
    const created = await ask('salvar_meta', { tipo: 'meta', nome: 'Viagem', alvo: 6000, ate: '2027-12', por_mes: 500 });
    const id = created.data.criada.id;
    assert.equal(created.data.criada.falta, 6000);
    assert.equal(created.data.livre_do_mes_agora.valor, (before - 50000) / 100);
    assert.equal(created.actions[0].title, 'Meta criada: Viagem');

    const saved = await ask('guardar_na_meta', { id, valor: 200 });
    assert.equal(saved.data.meta.guardado, 200);
    assert.equal(saved.data.registrado.retirada, false);
    // Guardou menos que o plano: o livre continua com os R$ 500 separados.
    assert.equal(saved.data.livre_do_mes_agora.valor, (before - 50000) / 100);

    // O que é retirado volta para o livre.
    const out = await ask('guardar_na_meta', { id, valor: 50, retirada: true });
    assert.equal(out.data.meta.guardado, 150);
    assert.equal(out.data.livre_do_mes_agora.valor, (before - 45000) / 100);
    await refused('guardar_na_meta', { id, valor: 1000, retirada: true }, /mais do que está guardado/);
    await refused('guardar_na_meta', { id: 'nao-existe', valor: 10 }, /não existe/);

    // A reserva: seis meses por padrão, e depois um valor fixo.
    const reserve = await ask('salvar_meta', { tipo: 'reserva', ja_guardado: 2500 });
    assert.equal(reserve.data.criada.guardado, 2500);
    assert.ok(reserve.data.criada.alvo > 0);
    const fixed = await ask('salvar_meta', { id: reserve.data.criada.id, alvo: 20000 });
    assert.equal(fixed.data.alterada.alvo, 20000);
    await refused('salvar_meta', { tipo: 'reserva' }, /já tem uma reserva/);
    await refused('salvar_meta', { nome: 'Sem tipo', alvo: 100 }, /reserva ou meta/);

    const { data } = await ask('ver_financas');
    assert.deepEqual(
      data.metas_e_reserva.map((g: { nome: string; guardado: number }) => [g.nome, g.guardado]),
      [
        ['Reserva de emergência', 2500],
        ['Viagem', 150],
      ],
    );
    assert.equal(data.guardar_no_mes, 450);

    const archived = await ask('salvar_meta', { id, arquivada: true });
    assert.equal(archived.data.alterada.arquivada, true);
    // Arquivada, a meta deixa de separar o plano; fica só o que já saiu de verdade neste mês.
    assert.equal(archived.data.livre_do_mes_agora.valor, (before - 15000) / 100);
  });

  test('ver_gastos_por_categoria soma o gasto do mês', async () => {
    const { month } = await buildSummary(db, user, today, '2027-01');
    const { data } = await ask('ver_gastos_por_categoria', { mes: '2027-01' });
    assert.equal(data.gasto_total, month.spending / 100);
    const sum = data.categorias.reduce((total: number, c: { valor: number }) => total + Math.round(c.valor * 100), 0);
    assert.equal(sum, month.spending);
    assert.deepEqual(data.gasto_por_mes.map((m: { mes: string }) => m.mes), ['2027-01']);
    await refused('ver_gastos_por_categoria', { mes: '2026-06' }, /começa em 2027-01/);
  });

  test('apagar_anotacao só apaga o que foi anotado', async () => {
    const { data: list } = await ask('ver_lancamentos', { texto: 'tenis' });
    const before = (await buildSummary(db, user, today)).debt.now;
    const { data, actions } = await ask('apagar_anotacao', { id: list.lancamentos[0].id });
    assert.equal(data.apagada, 'Tênis');
    assert.equal(actions[0].title, 'Anotação apagada: Tênis');
    assert.equal((await buildSummary(db, user, today)).debt.now, before - 20000);

    const bank = (await listEntries(db, user, { month: '2027-01' })).find((e) => !e.manual);
    assert.ok(bank);
    await refused('apagar_anotacao', { id: bank.id }, /anotado à mão/);
  });

  test('as ferramentas de uma conta não alcançam a outra', async () => {
    const other = await addUser(db, 'vizinha@exemplo.test');
    await ensureSetup(db, other, today);
    await updateSettings(db, other, { openingBalance: 0, setupDone: true }, today);
    const theirs = (await financeToolsFor(db, other, today)).run;
    const seen = JSON.parse((await theirs('ver_financas', {})).content);
    assert.deepEqual(seen.contas_cadastradas, []);
    assert.deepEqual(seen.metas_e_reserva, []);
    assert.equal(JSON.parse((await theirs('ver_lancamentos', { mes: '2027-01' })).content).quantidade, 0);

    const { data } = await ask('ver_financas');
    const billMonth = data.contas_do_mes.lista[0].id_do_mes;
    const goalId = data.metas_e_reserva[0].id;
    for (const [name, input] of [
      ['ajustar_conta_do_mes', { id: billMonth, paga: false }],
      ['salvar_conta', { id: data.contas_cadastradas[0].id_da_conta, valor: 1 }],
      ['guardar_na_meta', { id: goalId, valor: 10 }],
      ['salvar_meta', { id: goalId, nome: 'Invadida' }],
    ] as const) {
      const outcome = await theirs(name, input);
      assert.equal(outcome.isError, true, name);
      assert.match(outcome.content, /não existe/, name);
    }
  });
});
