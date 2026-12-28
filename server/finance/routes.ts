import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import {
  addMonths,
  daysBetween,
  isValidMonth,
  monthOf,
  type FinSettings,
  type FinSummary,
  type ImportRecord,
  type Month,
} from '../../shared/finance';
import type { AppEnv, UserRow } from '../auth';
import type { Db } from '../db';
import { bad, notFound, readJson } from '../http';
import { localParts } from '../time';
import { requireFinance } from './access';
import { syncAgenda } from './agenda';
import { checkAlerts, notifySalary } from './alerts';
import { billFromStart, createBill, deleteBill, updateBill, updateBillMonth } from './bills';
import { createCalc } from './calc';
import { listEntries, updateEntry } from './entries';
import { addGoalMove, createGoal, deleteGoal, deleteGoalMove, listGoalMoves, updateGoal } from './goals';
import { MAX_FILE_BYTES, parseBankFile } from './import';
import { applyImport, matchBills, matchInvoicePayments, previewImport, undoImport } from './importer';
import { createNote, deleteNote } from './notes';
import {
  createCategory,
  deleteRule,
  ensureBillMonths,
  ensureSetup,
  listBills,
  listCategories,
  listRules,
  loadData,
  setSalaryForecast,
  updateCategory,
  updateSettings,
} from './store';

/** Quantos meses à frente as contas a pagar já ficam lançadas. */
const HORIZON_MONTHS = 12;

const todayOf = (user: UserRow) => localParts(new Date(), user.timezone).date;

function horizon(settings: FinSettings, today: string): { startMonth: Month; until: Month } {
  const startMonth = monthOf(settings.startDate);
  const current = monthOf(today) < startMonth ? startMonth : monthOf(today);
  return { startMonth, until: addMonths(current, HORIZON_MONTHS) };
}

/**
 * Depois de qualquer mudança: completa os meses das contas, reconhece pagamentos e acerta as
 * tarefas da agenda. Devolve quantas contas foram dadas como pagas agora.
 */
export async function afterChange(db: Db, userId: string, settings: FinSettings, today: string): Promise<number> {
  const { startMonth, until } = horizon(settings, today);
  await ensureBillMonths(db, userId, startMonth, until);
  const billsPaid = await matchBills(db, userId);
  await matchInvoicePayments(db, userId, settings);
  await syncAgenda(db, userId, today);
  return billsPaid;
}

export async function buildSummary(db: Db, userId: string, today: string, month?: string): Promise<FinSummary> {
  const settings = await ensureSetup(db, userId, today);
  const { startMonth, until } = horizon(settings, today);
  await ensureBillMonths(db, userId, startMonth, until);
  const data = await loadData(db, userId);
  if (!data) throw notFound('Configuração financeira não encontrada.');
  const calc = createCalc(data, today);
  const shown = isValidMonth(month) && month >= startMonth && month <= until ? month : calc.defaultMonth;

  const imports = await db.query<{ last: Date | string | null }>(
    'SELECT max(created_at) AS last FROM fin_imports WHERE user_id = $1',
    [userId],
  );
  const last = imports[0]?.last ? new Date(imports[0].last) : null;

  return {
    today,
    settings: data.settings,
    month: calc.monthSummary(shown),
    series: calc.series(),
    debt: calc.debt(),
    cash: calc.cash(),
    salaries: calc.salaries(),
    pending: {
      uncategorized: data.entries.filter(
        (e) => !e.categoryId && !e.billMonthId && e.date >= data.settings.startDate,
      ).length,
      uncategorizedBefore: data.entries.filter(
        (e) => !e.categoryId && !e.billMonthId && e.date < data.settings.startDate,
      ).length,
      lastImportAt: last ? last.toISOString() : null,
      daysSinceImport: last ? Math.max(0, daysBetween(last.toISOString().slice(0, 10), today)) : null,
      hasData: data.entries.length > 0 || data.bills.length > 0,
    },
    goals: calc.goalsView(),
    outlook: calc.outlook(),
  };
}

function fileFrom(body: Record<string, unknown>): { bytes: Uint8Array; name: string } {
  if (typeof body.data !== 'string' || !body.data) throw bad('Escolha o arquivo do banco.');
  // Em base64 o arquivo fica um terço maior.
  if (body.data.length > MAX_FILE_BYTES * 1.4) throw bad('O arquivo é grande demais para ser um extrato ou uma fatura.');
  const bytes = Buffer.from(body.data, 'base64');
  return { bytes, name: typeof body.name === 'string' ? body.name : '' };
}

export function financeRoutes(db: Db) {
  const r = new Hono<AppEnv>();
  r.use('*', requireFinance);

  // O site pergunta aqui se o módulo existe para esta conta.
  r.get('/', (c) => c.json({ enabled: true }));

  r.get('/summary', async (c) => {
    return c.json(await buildSummary(db, c.var.user.id, todayOf(c.var.user), c.req.query('month')));
  });

  r.patch('/settings', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await updateSettings(db, c.var.user.id, await readJson(c), today);
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ settings });
  });

  // ---------- Contas a pagar ----------

  r.get('/bills', async (c) => {
    await ensureSetup(db, c.var.user.id, todayOf(c.var.user));
    return c.json({ bills: await listBills(db, c.var.user.id) });
  });

  r.post('/bills', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const { startMonth } = horizon(settings, today);
    const first = monthOf(today) < startMonth ? startMonth : monthOf(today);
    const body = await readJson(c);
    const bill = await createBill(
      db,
      c.var.user.id,
      settings.setupDone ? body : billFromStart(body, startMonth, first),
      first,
    );
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ bill }, 201);
  });

  r.patch('/bills/:id', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const bill = await updateBill(db, c.var.user.id, c.req.param('id'), await readJson(c), horizon(settings, today).until);
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ bill });
  });

  r.delete('/bills/:id', async (c) => {
    await deleteBill(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  r.patch('/bill-months/:id', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    await updateBillMonth(db, c.var.user.id, c.req.param('id'), await readJson(c));
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ ok: true });
  });

  // Marcar (ou desmarcar) uma fatura como paga à mão.
  r.patch('/invoices/:month', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const month = c.req.param('month');
    const body = await readJson(c);
    if (!isValidMonth(month)) throw bad('Mês inválido.');
    if (typeof body.paid !== 'boolean') throw bad('Opção inválida.');
    await db.query(
      `INSERT INTO fin_invoices (id, user_id, month, due_date, paid_manual) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, month) DO UPDATE SET paid_manual = EXCLUDED.paid_manual`,
      [randomUUID(), c.var.user.id, month, `${month}-${String(settings.dueDay).padStart(2, '0')}`, body.paid],
    );
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ ok: true });
  });

  r.put('/salaries/:month', async (c) => {
    const body = await readJson(c);
    await ensureSetup(db, c.var.user.id, todayOf(c.var.user));
    await setSalaryForecast(db, c.var.user.id, c.req.param('month'), body.forecast ?? null);
    return c.json({ ok: true });
  });

  // ---------- Lançamentos, categorias e regras ----------

  r.get('/entries', async (c) => {
    const settings = await ensureSetup(db, c.var.user.id, todayOf(c.var.user));
    const entries = await listEntries(db, c.var.user.id, {
      month: c.req.query('month'),
      uncategorized: c.req.query('filter') === 'sem-categoria',
      // No começo guiado a pessoa também classifica o que veio de antes do dia de início.
      since: c.req.query('antes') === 'sim' ? undefined : settings.startDate,
    });
    return c.json({ entries });
  });

  r.patch('/entries/:id', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const result = await updateEntry(db, c.var.user.id, c.req.param('id'), await readJson(c));
    await afterChange(db, c.var.user.id, settings, today);
    return c.json(result);
  });

  // Anotação feita à mão: um gasto (ou ganho) que o banco ainda não mostrou.
  r.post('/notes', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const note = await createNote(db, c.var.user.id, settings, await readJson(c), today);
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ note }, 201);
  });

  // Só o que foi anotado à mão pode ser apagado por aqui.
  r.delete('/entries/:id', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    await deleteNote(db, c.var.user.id, c.req.param('id'));
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ ok: true });
  });

  // ---------- Relatório por categoria ----------

  r.get('/report', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const { startMonth, until } = horizon(settings, today);
    await ensureBillMonths(db, c.var.user.id, startMonth, until);
    const data = await loadData(db, c.var.user.id);
    if (!data) throw notFound('Configuração financeira não encontrada.');
    const calc = createCalc(data, today);
    const month = c.req.query('month');
    const shown = isValidMonth(month) && month >= startMonth && month <= until ? month : calc.defaultMonth;
    return c.json({ report: calc.report(shown) });
  });

  // ---------- Metas e reserva ----------

  r.post('/goals', async (c) => {
    const today = todayOf(c.var.user);
    await ensureSetup(db, c.var.user.id, today);
    return c.json({ goal: await createGoal(db, c.var.user.id, await readJson(c), today) }, 201);
  });

  r.patch('/goals/:id', async (c) => {
    return c.json({ goal: await updateGoal(db, c.var.user.id, c.req.param('id'), await readJson(c)) });
  });

  r.delete('/goals/:id', async (c) => {
    await deleteGoal(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  r.get('/goals/:id/moves', async (c) => {
    return c.json({ moves: await listGoalMoves(db, c.var.user.id, c.req.param('id')) });
  });

  r.post('/goals/:id/moves', async (c) => {
    const today = todayOf(c.var.user);
    const move = await addGoalMove(db, c.var.user.id, c.req.param('id'), await readJson(c), today);
    return c.json({ move }, 201);
  });

  r.delete('/goal-moves/:id', async (c) => {
    await deleteGoalMove(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  r.get('/categories', async (c) => {
    await ensureSetup(db, c.var.user.id, todayOf(c.var.user));
    return c.json({ categories: await listCategories(db, c.var.user.id) });
  });

  r.post('/categories', async (c) => {
    await ensureSetup(db, c.var.user.id, todayOf(c.var.user));
    return c.json({ category: await createCategory(db, c.var.user.id, await readJson(c)) }, 201);
  });

  r.patch('/categories/:id', async (c) => {
    return c.json({ category: await updateCategory(db, c.var.user.id, c.req.param('id'), await readJson(c)) });
  });

  r.get('/rules', async (c) => c.json({ rules: await listRules(db, c.var.user.id) }));

  r.delete('/rules/:id', async (c) => {
    await deleteRule(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  // ---------- Importação ----------

  r.post('/import/preview', async (c) => {
    const settings = await ensureSetup(db, c.var.user.id, todayOf(c.var.user));
    const { bytes } = fileFrom(await readJson(c));
    return c.json({ preview: await previewImport(db, c.var.user.id, settings, parseBankFile(bytes)) });
  });

  r.post('/import', async (c) => {
    const today = todayOf(c.var.user);
    const userId = c.var.user.id;
    const settings = await ensureSetup(db, userId, today);
    const body = await readJson(c);
    const { bytes, name } = fileFrom(body);
    const result = await applyImport(db, userId, settings, parseBankFile(bytes), {
      fileName: name,
      invoiceMonth: body.invoiceMonth,
    });
    result.billsPaid = await afterChange(db, userId, settings, today);
    if (result.salaryFound > 0) await notifySalary(db, userId, today);
    await checkAlerts(db, userId, today).catch((err) => console.error('[finanças] falha nos avisos:', err));
    return c.json({ result }, 201);
  });

  r.get('/imports', async (c) => {
    const rows = await db.query<{
      id: string;
      kind: ImportRecord['kind'];
      format: string;
      file_name: string;
      added: number;
      duplicates: number;
      created_at: Date | string;
    }>(
      `SELECT id, kind, format, file_name, added, duplicates, created_at
         FROM fin_imports WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [c.var.user.id],
    );
    const imports: ImportRecord[] = rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      format: row.format,
      fileName: row.file_name,
      added: row.added,
      duplicates: row.duplicates,
      createdAt: new Date(row.created_at).toISOString(),
    }));
    return c.json({ imports });
  });

  // Desfaz uma importação (arquivo errado, por exemplo).
  r.delete('/imports/:id', async (c) => {
    const today = todayOf(c.var.user);
    const settings = await ensureSetup(db, c.var.user.id, today);
    const removed = await undoImport(db, c.var.user.id, c.req.param('id'));
    await afterChange(db, c.var.user.id, settings, today);
    return c.json({ removed });
  });

  return r;
}
