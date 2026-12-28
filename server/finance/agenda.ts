import { randomUUID } from 'node:crypto';
import { addMonths, formatMoney, monthName, monthOf, plusDays, type Month } from '../../shared/finance';
import type { Db } from '../db';
import { createProject, freeColor, listProjects } from '../projects';
import { createTask, getTask, updateTask } from '../tasks';
import { createCalc } from './calc';
import { loadData } from './store';

// Ligação com a agenda: cada conta a pagar vira uma tarefa no dia do vencimento, com o valor,
// no projeto "Finanças". Aqui só se usam as funções públicas da agenda (createTask, updateTask):
// nenhuma regra dela é alterada.

const PROJECT_NAME = 'Finanças';
/** Com quantos dias de antecedência a tarefa aparece na agenda. */
const DAYS_AHEAD = 45;
/** Conta vencida há poucos dias e ainda sem tarefa também ganha uma. */
const DAYS_BEHIND = 3;

/** Projeto das tarefas financeiras, criado na primeira conta a pagar. Tem sino próprio. */
export async function ensureProject(db: Db, userId: string): Promise<string> {
  const settings = await db.query<{ project_id: string | null }>(
    'SELECT project_id FROM fin_settings WHERE user_id = $1',
    [userId],
  );
  const current = settings[0]?.project_id;
  if (current) return current;

  const projects = await listProjects(db, userId);
  // Se a pessoa já tem um projeto com esse nome, as tarefas vão para ele.
  const same = projects.find((p) => p.name.toLowerCase() === PROJECT_NAME.toLowerCase());
  const project =
    same ??
    (await createProject(db, userId, {
      name: PROJECT_NAME,
      group: 'pessoal',
      color: freeColor(projects),
      description: 'Contas a pagar e fatura do cartão.',
      notify: true,
    }));
  await db.query('UPDATE fin_settings SET project_id = $2 WHERE user_id = $1', [userId, project.id]);
  return project.id;
}

const titleOf = (name: string, amount: number, estimated: boolean) =>
  `${name} · ${formatMoney(amount)}${estimated ? ' (estimativa)' : ''}`;

/** O título ainda é o que o sistema escreveu (a pessoa não o trocou por outro). */
const isOurTitle = (title: string, name: string) => title.startsWith(`${name} · R$ `);

interface Due {
  table: 'fin_bill_months' | 'fin_invoices';
  rowId: string;
  taskId: string | null;
  taskMade: boolean;
  name: string;
  dueDate: string;
  amount: number;
  estimated: boolean;
  paid: boolean;
  note: string;
}

async function syncOne(db: Db, userId: string, due: Due, projectId: () => Promise<string>): Promise<void> {
  const title = titleOf(due.name, due.amount, due.estimated);

  if (!due.taskMade) {
    // Conta já paga antes de ter tarefa não precisa de lembrete.
    if (due.paid || due.amount <= 0) return;
    const task = await createTask(db, userId, {
      date: due.dueDate,
      title,
      projectId: await projectId(),
      note: due.note,
    });
    await db.query(`UPDATE ${due.table} SET task_id = $3, task_made = TRUE WHERE id = $1 AND user_id = $2`, [
      due.rowId,
      userId,
      task.id,
    ]);
    return;
  }

  // Tarefa apagada pela pessoa: não é recriada.
  if (!due.taskId) return;
  const task = await getTask(db, userId, due.taskId);
  if (!task || task.done) return;
  if (due.paid) {
    // Pagamento visto no extrato marca a tarefa como feita, já com o valor que foi pago.
    const ours = task.title !== title && isOurTitle(task.title, due.name);
    await updateTask(db, userId, task.id, ours ? { done: true, title } : { done: true });
  } else if (task.title !== title && isOurTitle(task.title, due.name)) {
    // O valor mudou (fatura cresceu, estimativa virou valor real): o título acompanha.
    await updateTask(db, userId, task.id, { title });
  }
}

/** Cria e atualiza as tarefas das contas e das faturas que vencem nos próximos dias. */
export async function syncAgenda(db: Db, userId: string, today: string): Promise<void> {
  const data = await loadData(db, userId);
  if (!data) return;
  const hasCard = data.entries.some((e) => e.source === 'cartao');
  // Quem não cadastrou conta nem importou fatura não ganha projeto nem tarefa.
  if (!data.bills.length && !hasCard) return;

  const calc = createCalc(data, today);
  const from = plusDays(today, -DAYS_BEHIND) < data.settings.startDate ? data.settings.startDate : plusDays(today, -DAYS_BEHIND);
  const to = plusDays(today, DAYS_AHEAD);
  const inWindow = (date: string) => date >= from && date <= to;

  let cached: string | null = null;
  const projectId = async () => (cached ??= await ensureProject(db, userId));

  // Entram as contas que vencem na janela (para criar a tarefa) e as que já têm tarefa em aberto,
  // de qualquer data (para marcar como feita quando o pagamento aparecer, mesmo com atraso).
  const billRows = await db.query<{ id: string; task_id: string | null; task_made: boolean }>(
    `SELECT bm.id, bm.task_id, bm.task_made
       FROM fin_bill_months bm LEFT JOIN tasks t ON t.id = bm.task_id
      WHERE bm.user_id = $1
        AND ((bm.due_date >= $2 AND bm.due_date <= $3) OR (t.id IS NOT NULL AND t.done = FALSE))`,
    [userId, from, to],
  );
  const billRowById = new Map(billRows.map((r) => [r.id, r]));
  for (const bm of data.billMonths) {
    const row = billRowById.get(bm.id);
    const view = row ? calc.billMonth(bm) : null;
    // Conta paga no cartão não tem tarefa própria: ela já está dentro da fatura.
    if (!row || !view || view.skipped || view.payWith !== 'conta') continue;
    await syncOne(
      db,
      userId,
      {
        table: 'fin_bill_months',
        rowId: row.id,
        taskId: row.task_id,
        taskMade: row.task_made,
        name: view.name,
        dueDate: view.dueDate,
        amount: view.amount,
        estimated: view.estimated,
        paid: view.paid,
        note: 'Conta a pagar (Finanças)',
      },
      projectId,
    );
  }

  if (!hasCard) return;
  const openTasks = await db.query<{ month: Month }>(
    `SELECT i.month FROM fin_invoices i JOIN tasks t ON t.id = i.task_id
      WHERE i.user_id = $1 AND t.done = FALSE`,
    [userId],
  );
  const withOpenTask = new Set(openTasks.map((r) => r.month));
  const months = new Set<Month>(withOpenTask);
  for (let m = addMonths(monthOf(from), -1); m <= monthOf(to); m = addMonths(m, 1)) months.add(m);
  for (const month of [...months].sort()) {
    const invoice = calc.invoice(month);
    if (!inWindow(invoice.dueDate) && !withOpenTask.has(month)) continue;
    if (invoice.total <= 0 && !invoice.paid) continue;
    const rows = await db.query<{ id: string; task_id: string | null; task_made: boolean }>(
      `INSERT INTO fin_invoices (id, user_id, month, due_date) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, month) DO UPDATE SET month = EXCLUDED.month
       RETURNING id, task_id, task_made`,
      [randomUUID(), userId, month, invoice.dueDate],
    );
    await syncOne(
      db,
      userId,
      {
        table: 'fin_invoices',
        rowId: rows[0].id,
        taskId: rows[0].task_id,
        taskMade: rows[0].task_made,
        name: `Fatura do cartão de ${monthName(month)}`,
        dueDate: invoice.dueDate,
        amount: invoice.total,
        estimated: !invoice.closed,
        paid: invoice.paid,
        note: 'Fatura do cartão (Finanças)',
      },
      projectId,
    );
  }
}

/**
 * Trecho do bom-dia sobre o que vence hoje e amanhã. Vazio para quem não usa o módulo.
 * Nunca lança erro: um problema aqui não pode impedir o bom-dia da agenda.
 */
export async function morningNote(db: Db, userId: string, today: string): Promise<string> {
  try {
    const data = await loadData(db, userId);
    if (!data || (!data.bills.length && !data.entries.length)) return '';
    const calc = createCalc(data, today);
    const tomorrow = plusDays(today, 1);

    const dueOn = (date: string): string[] => {
      const items: string[] = [];
      for (const bill of calc.billsOf(monthOf(date))) {
        if (bill.dueDate === date && !bill.paid && !bill.skipped && bill.payWith === 'conta') {
          items.push(`${bill.name} (${formatMoney(bill.amount)})`);
        }
      }
      const invoice = calc.invoice(monthOf(date));
      if (invoice.dueDate === date && !invoice.paid && invoice.total > 0 && date >= data.settings.startDate) {
        items.push(`fatura do cartão (${formatMoney(invoice.total)})`);
      }
      return items;
    };
    const list = (items: string[]) =>
      items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;

    const parts: string[] = [];
    const todayItems = dueOn(today);
    const tomorrowItems = dueOn(tomorrow);
    if (todayItems.length) parts.push(`Hoje vence: ${list(todayItems)}.`);
    if (tomorrowItems.length) parts.push(`Amanhã vence: ${list(tomorrowItems)}.`);
    return parts.length ? ` ${parts.join(' ')}` : '';
  } catch (err) {
    console.error('[finanças] falha ao montar o bom-dia:', err);
    return '';
  }
}
