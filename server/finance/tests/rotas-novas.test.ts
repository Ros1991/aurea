import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { CategoryReport, FinEntry, FinSummary, GoalMove } from '../../../shared/finance';
import { createApp } from '../../app';
import type { Db } from '../../db';
import { initPush } from '../../push';
import { testDb } from './helpers';

// As rotas das anotações, das metas e do relatório, pela API, como o site usa.

describe('rotas de anotações, metas e relatório', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let owner: string;
  let other: string;

  async function login(email: string): Promise<string> {
    const res = await app.request('/api/auth/dev', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, name: 'Pessoa de Teste' }),
    });
    assert.equal(res.status, 200);
    return res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
  }

  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    app.request(`/api/finance${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const summary = async (cookie: string) => (await (await call(cookie, 'GET', '/summary')).json()) as FinSummary;

  before(async () => {
    db = await testDb();
    const log = console.log;
    console.log = () => undefined;
    await initPush(db);
    console.log = log;
    app = createApp(db);
    owner = await login('dona@exemplo.test');
    other = await login('visita@exemplo.test');
    // O controle começa hoje, para as anotações de hoje já contarem.
    const today = (await summary(owner)).today;
    const res = await call(owner, 'PATCH', '/settings', { startDate: today, openingBalance: 100000, setupDone: true });
    assert.equal(res.status, 200);
  });
  after(() => db.close());

  test('o resumo já traz metas e próximos meses, mesmo vazios', async () => {
    const s = await summary(owner);
    assert.deepEqual(s.goals.goals, []);
    assert.equal(s.outlook.length, 6);
    assert.equal(s.month.saving, 0);
  });

  test('anotar, ver na lista e apagar', async () => {
    const created = await call(owner, 'POST', '/notes', { description: 'Farmácia', amount: 4500, source: 'conta' });
    assert.equal(created.status, 201);
    const { note } = (await created.json()) as { note: { id: string; amount: number } };
    assert.equal(note.amount, -4500);
    assert.equal((await summary(owner)).month.spot, 4500);

    const month = (await summary(owner)).month.month;
    const list = (await (await call(owner, 'GET', `/entries?month=${month}`)).json()) as { entries: FinEntry[] };
    assert.deepEqual(
      list.entries.map((e) => [e.description, e.manual, e.amount]),
      [['Farmácia', true, -4500]],
    );

    // Outra conta não vê nem apaga.
    const theirs = (await (await call(other, 'GET', `/entries?month=${month}`)).json()) as { entries: FinEntry[] };
    assert.deepEqual(theirs.entries, []);
    assert.equal((await call(other, 'DELETE', `/entries/${note.id}`)).status, 404);

    assert.equal((await call(owner, 'POST', '/notes', { description: 'Sem valor' })).status, 400);
    assert.equal((await call(owner, 'DELETE', `/entries/${note.id}`)).status, 200);
    assert.equal((await summary(owner)).month.spot, 0);
    assert.equal((await call(owner, 'DELETE', `/entries/${note.id}`)).status, 404);
  });

  test('relatório do mês pela API', async () => {
    await call(owner, 'POST', '/notes', { description: 'Mercado', amount: 20000 });
    const res = await call(owner, 'GET', '/report');
    assert.equal(res.status, 200);
    const { report } = (await res.json()) as { report: CategoryReport };
    assert.equal(report.total, 20000);
    assert.equal(report.rows.reduce((total, r) => total + r.amount, 0), 20000);
    // Mês fora do controle cai no mês atual, sem erro.
    const far = (await (await call(owner, 'GET', '/report?month=2001-01')).json()) as { report: CategoryReport };
    assert.equal(far.report.month, report.month);
  });

  test('metas: criar, guardar, listar o histórico e apagar; uma conta não alcança a outra', async () => {
    const created = await call(owner, 'POST', '/goals', { kind: 'meta', name: 'Viagem', target: 300000, monthly: 25000 });
    assert.equal(created.status, 201);
    const { goal } = (await created.json()) as { goal: { id: string } };
    assert.equal((await summary(owner)).month.saving, 25000);
    assert.equal((await call(owner, 'POST', '/goals', { kind: 'meta', name: 'Sem alvo' })).status, 400);

    const moved = await call(owner, 'POST', `/goals/${goal.id}/moves`, { amount: 10000, note: 'Primeiro depósito' });
    assert.equal(moved.status, 201);
    const { move } = (await moved.json()) as { move: GoalMove };
    const history = (await (await call(owner, 'GET', `/goals/${goal.id}/moves`)).json()) as { moves: GoalMove[] };
    assert.deepEqual(
      history.moves.map((m) => [m.amount, m.note]),
      [[10000, 'Primeiro depósito']],
    );
    assert.equal((await summary(owner)).goals.goals[0].saved, 10000);

    for (const [method, path, body] of [
      ['PATCH', `/goals/${goal.id}`, { name: 'Invadida' }],
      ['GET', `/goals/${goal.id}/moves`, undefined],
      ['POST', `/goals/${goal.id}/moves`, { amount: 100 }],
      ['DELETE', `/goal-moves/${move.id}`, undefined],
      ['DELETE', `/goals/${goal.id}`, undefined],
    ] as const) {
      assert.equal((await call(other, method, path, body)).status, 404, `${method} ${path}`);
    }
    assert.deepEqual((await summary(other)).goals.goals, []);

    assert.equal((await call(owner, 'PATCH', `/goals/${goal.id}`, { monthly: 0 })).status, 200);
    assert.equal((await call(owner, 'DELETE', `/goal-moves/${move.id}`)).status, 200);
    assert.equal((await summary(owner)).month.saving, 0);
    assert.equal((await call(owner, 'DELETE', `/goals/${goal.id}`)).status, 200);
    assert.deepEqual((await summary(owner)).goals.goals, []);
  });

  test('sem entrar na conta, nada disso responde', async () => {
    for (const [method, path] of [
      ['POST', '/notes'],
      ['GET', '/report'],
      ['POST', '/goals'],
    ] as const) {
      const res = await app.request(`/api/finance${path}`, { method });
      assert.equal(res.status, 401, path);
    }
  });
});
