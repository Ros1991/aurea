import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FinEntry, FinSummary, ImportPreview, ImportResult } from '../../../shared/finance';
import { createApp } from '../../app';
import type { Db } from '../../db';
import { initPush } from '../../push';
import { fixture, testDb } from './helpers';

// Pela API, como o site usa: quem pode ver o módulo, uma conta não enxerga a outra, e a agenda
// segue funcionando igual para quem não usa finanças.

describe('acesso ao módulo financeiro', () => {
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
    app.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const file = (name: string) => ({ name, data: Buffer.from(fixture(name)).toString('base64') });

  before(async () => {
    db = await testDb();
    // A rota /api/me devolve a chave de notificações, que o servidor prepara ao ligar.
    const log = console.log;
    console.log = () => undefined;
    await initPush(db);
    console.log = log;
    app = createApp(db);
    owner = await login('dono@exemplo.test');
    other = await login('outra@exemplo.test');
  });
  after(async () => {
    delete process.env.FINANCE_EMAILS;
    await db.close();
  });

  test('sem entrar na conta, nada de finanças', async () => {
    const res = await app.request('/api/finance/summary');
    assert.equal(res.status, 401);
  });

  test('por padrão o módulo está ligado para todas as contas', async () => {
    delete process.env.FINANCE_EMAILS;
    for (const cookie of [owner, other]) {
      const res = await call(cookie, 'GET', '/api/finance');
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { enabled: true });
    }
  });

  test('com FINANCE_EMAILS, conta fora da lista não vê nem acessa nada', async () => {
    process.env.FINANCE_EMAILS = 'Dono@Exemplo.test, mais-alguem@exemplo.test';
    assert.equal((await call(owner, 'GET', '/api/finance')).status, 200);

    const attempts: [string, string, unknown?][] = [
      ['GET', '/api/finance'],
      ['GET', '/api/finance/summary'],
      ['GET', '/api/finance/entries?month=2027-01'],
      ['GET', '/api/finance/bills'],
      ['GET', '/api/finance/categories'],
      ['POST', '/api/finance/bills', { name: 'Conta', kind: 'fixa', amount: 1000, dueDay: 5 }],
      ['POST', '/api/finance/import/preview', file('extrato-jan27.csv')],
      ['POST', '/api/finance/import', file('extrato-jan27.csv')],
      ['PATCH', '/api/finance/settings', { openingBalance: 1 }],
    ];
    for (const [method, path, body] of attempts) {
      const res = await call(other, method, path, body);
      // A mesma resposta de uma rota que não existe.
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.deepEqual(await res.json(), { error: 'nao_encontrado', message: 'Rota não encontrada.' });
    }
    // Nada foi criado para essa conta: nem configuração, nem categorias, nem lançamentos.
    for (const table of ['fin_settings', 'fin_categories', 'fin_entries', 'fin_bills', 'fin_imports']) {
      const rows = await db.query(
        `SELECT 1 FROM ${table} t JOIN users u ON u.id = t.user_id WHERE u.email = 'outra@exemplo.test'`,
      );
      assert.equal(rows.length, 0, table);
    }
    delete process.env.FINANCE_EMAILS;
  });

  test('a agenda de quem não usa finanças continua igual', async () => {
    const me = await call(other, 'GET', '/api/me');
    assert.equal(me.status, 200);

    const projects = (await (await call(other, 'GET', '/api/projects')).json()) as { projects: { name: string }[] };
    assert.ok(projects.projects.length > 0);
    assert.ok(!projects.projects.some((p) => p.name === 'Finanças'));

    const created = await call(other, 'POST', '/api/tasks', { date: '2027-01-15', title: 'Tarefa de teste' });
    assert.equal(created.status, 201);
    const { task } = (await created.json()) as { task: { id: string } };
    const changed = await call(other, 'PATCH', `/api/tasks/${task.id}`, { done: true });
    assert.equal(changed.status, 200);
    const list = (await (await call(other, 'GET', '/api/tasks?from=2027-01-01&to=2027-01-31')).json()) as {
      tasks: { title: string; done: boolean }[];
    };
    assert.deepEqual(
      list.tasks.map((t) => [t.title, t.done]),
      [['Tarefa de teste', true]],
    );
    assert.equal((await call(other, 'DELETE', `/api/tasks/${task.id}`)).status, 200);
  });

  test('o caminho da tela: conferir, importar, resumo, lançamentos e contas', async () => {
    const previewRes = await call(owner, 'POST', '/api/finance/import/preview', file('fatura-fechada-jan27.txt'));
    assert.equal(previewRes.status, 200);
    const { preview } = (await previewRes.json()) as { preview: ImportPreview };
    assert.deepEqual([preview.kind, preview.lines, preview.fresh, preview.invoiceMonth], ['fatura', 13, 13, '2027-01']);

    const importRes = await call(owner, 'POST', '/api/finance/import', file('fatura-fechada-jan27.txt'));
    assert.equal(importRes.status, 201);
    const { result } = (await importRes.json()) as { result: ImportResult };
    assert.equal(result.added, 13);

    const billRes = await call(owner, 'POST', '/api/finance/bills', {
      name: 'Condomínio',
      kind: 'fixa',
      amount: 85000,
      dueDay: 5,
    });
    assert.equal(billRes.status, 201);

    const summary = (await (await call(owner, 'GET', '/api/finance/summary')).json()) as FinSummary;
    assert.equal(summary.pending.hasData, true);
    assert.equal(summary.debt.plans.length > 0, true);

    const entries = (await (await call(owner, 'GET', '/api/finance/entries?month=2027-01')).json()) as {
      entries: FinEntry[];
    };
    // Dos 13 lançamentos da fatura, 9 são de janeiro; os outros 4 são compras de dezembro.
    assert.equal(entries.entries.length, 9);
    const imports = (await (await call(owner, 'GET', '/api/finance/imports')).json()) as { imports: unknown[] };
    assert.equal(imports.imports.length, 1);

    // Pedidos errados recebem uma explicação, não um erro do servidor.
    const wrong: [string, string, unknown][] = [
      ['POST', '/api/finance/bills', { name: '', kind: 'fixa', amount: 1000, dueDay: 5 }],
      ['POST', '/api/finance/bills', { name: 'X', kind: 'fixa', amount: -5, dueDay: 5 }],
      ['POST', '/api/finance/bills', { name: 'X', kind: 'anual', amount: 100, dueDay: 5 }],
      ['PATCH', '/api/finance/settings', { closingDay: 31 }],
      ['PATCH', '/api/finance/settings', { startDate: '2027-02-30' }],
      ['PUT', '/api/finance/salaries/2027-13', { forecast: 100 }],
      ['PUT', '/api/finance/salaries/2027-01', { forecast: 1.5 }],
      ['POST', '/api/finance/import', { name: 'x.txt', data: Buffer.from('nada de banco aqui').toString('base64') }],
      ['POST', '/api/finance/import', {}],
      ['PATCH', `/api/finance/entries/${entries.entries[0].id}`, { categoryId: 'nao-existe' }],
    ];
    for (const [method, path, body] of wrong) {
      const res = await call(owner, method, path, body);
      assert.equal(res.status, 400, `${method} ${path} ${JSON.stringify(body)}`);
    }
  });

  test('uma conta não enxerga nem altera os dados da outra', async () => {
    const mine = (await (await call(owner, 'GET', '/api/finance/entries?month=2027-01')).json()) as {
      entries: FinEntry[];
    };
    const bills = (await (await call(owner, 'GET', '/api/finance/bills')).json()) as { bills: { id: string }[] };
    const imports = (await (await call(owner, 'GET', '/api/finance/imports')).json()) as { imports: { id: string }[] };
    const categories = (await (await call(owner, 'GET', '/api/finance/categories')).json()) as {
      categories: { id: string }[];
    };

    // A outra conta abre o módulo: começa vazio.
    const summary = (await (await call(other, 'GET', '/api/finance/summary')).json()) as FinSummary;
    assert.equal(summary.pending.hasData, false);
    assert.equal(summary.debt.now, 0);
    assert.equal(summary.cash.balance, 0);
    const theirs = (await (await call(other, 'GET', '/api/finance/entries?month=2027-01')).json()) as {
      entries: FinEntry[];
    };
    assert.deepEqual(theirs.entries, []);
    assert.deepEqual(await (await call(other, 'GET', '/api/finance/bills')).json(), { bills: [] });
    assert.deepEqual(await (await call(other, 'GET', '/api/finance/imports')).json(), { imports: [] });

    // E não consegue mexer no que é da primeira, mesmo sabendo os identificadores.
    const theirCategories = (await (await call(other, 'GET', '/api/finance/categories')).json()) as {
      categories: { id: string }[];
    };
    const entry = mine.entries[0];
    assert.equal(
      (await call(other, 'PATCH', `/api/finance/entries/${entry.id}`, { categoryId: theirCategories.categories[0].id }))
        .status,
      404,
    );
    assert.equal((await call(other, 'PATCH', `/api/finance/bills/${bills.bills[0].id}`, { amount: 1 })).status, 404);
    assert.equal((await call(other, 'DELETE', `/api/finance/bills/${bills.bills[0].id}`)).status, 404);
    assert.equal(
      (await call(other, 'PATCH', `/api/finance/categories/${categories.categories[0].id}`, { name: 'Outra' })).status,
      404,
    );
    // Categoria da primeira conta não pode ser usada num lançamento da segunda, e vice-versa.
    assert.equal(
      (await call(owner, 'PATCH', `/api/finance/entries/${entry.id}`, { categoryId: theirCategories.categories[0].id }))
        .status,
      400,
    );
    // "Desfazer" uma importação alheia não apaga nada.
    const undo = await call(other, 'DELETE', `/api/finance/imports/${imports.imports[0].id}`);
    assert.deepEqual(await undo.json(), { removed: 0 });

    const still = (await (await call(owner, 'GET', '/api/finance/entries?month=2027-01')).json()) as {
      entries: FinEntry[];
    };
    assert.deepEqual(still.entries, mine.entries);
    assert.equal(((await (await call(owner, 'GET', '/api/finance/imports')).json()) as { imports: unknown[] }).imports.length, 1);
  });
});
