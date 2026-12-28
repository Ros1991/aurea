import { randomUUID } from 'node:crypto';
import { addMonths, dateIn, isValidMonth, type FinBill, type Month } from '../../shared/finance';
import type { Db } from '../db';
import { bad, notFound } from '../http';
import { deleteTask, getTask, updateTask } from '../tasks';
import { normalize } from './import/text';
import { assertCategory, BILL_COLS, billMonthsIn, centsFrom, toBill } from './store';

// Contas a pagar que se repetem: fixas (condomínio, parcela do carro), variáveis (água) e anuais (IPVA).

type Fields = Omit<FinBill, 'id'>;

const KINDS: FinBill['kind'][] = ['fixa', 'variavel', 'anual'];

async function resolveFields(
  db: Db,
  userId: string,
  current: Fields,
  body: Record<string, unknown>,
): Promise<Fields> {
  const next: Fields = { ...current };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('name')) next.name = body.name as string;
  if (has('kind')) next.kind = body.kind as FinBill['kind'];
  if (has('amount')) next.amount = body.amount as number;
  if (has('dueDay')) next.dueDay = body.dueDay as number;
  if (has('dueMonth')) next.dueMonth = body.dueMonth as number | null;
  if (has('firstMonth')) next.firstMonth = body.firstMonth as Month;
  if (has('lastMonth')) next.lastMonth = body.lastMonth as Month | null;
  if (has('payWith')) next.payWith = body.payWith as FinBill['payWith'];
  if (has('pattern')) next.pattern = body.pattern as string;
  if (has('categoryId')) next.categoryId = (body.categoryId === '' ? null : body.categoryId) as string | null;
  if (has('active')) next.active = body.active as boolean;

  if (typeof next.name !== 'string' || !next.name.trim()) throw bad('Dê um nome à conta.');
  next.name = next.name.trim();
  if (next.name.length > 60) throw bad('O nome da conta pode ter no máximo 60 caracteres.');
  if (!KINDS.includes(next.kind)) throw bad('Escolha o tipo da conta.');
  next.amount = centsFrom(next.amount, 'Valor');
  if (!Number.isInteger(next.dueDay) || next.dueDay < 1 || next.dueDay > 31) throw bad('Escolha o dia do vencimento.');

  if (next.kind === 'anual') {
    if (!Number.isInteger(next.dueMonth) || (next.dueMonth as number) < 1 || (next.dueMonth as number) > 12) {
      throw bad('Escolha o mês em que a conta anual vence.');
    }
  } else {
    next.dueMonth = null;
  }

  if (!isValidMonth(next.firstMonth)) throw bad('Primeiro mês inválido.');
  // "Faltam N parcelas" conta a partir do primeiro mês, incluindo ele.
  if (has('remaining')) {
    if (body.remaining === null || body.remaining === '') next.lastMonth = null;
    else if (typeof body.remaining === 'number' && Number.isInteger(body.remaining) && body.remaining >= 1) {
      if (body.remaining > 600) throw bad('Número de parcelas alto demais.');
      next.lastMonth = addMonths(next.firstMonth, body.remaining - 1);
    } else throw bad('Informe quantas parcelas faltam, ou deixe vazio para uma conta sem fim.');
  }
  if (next.lastMonth !== null && !isValidMonth(next.lastMonth)) throw bad('Último mês inválido.');
  if (next.lastMonth !== null && next.lastMonth < next.firstMonth) {
    throw bad('O último mês não pode vir antes do primeiro.');
  }

  if (next.payWith !== 'conta' && next.payWith !== 'cartao') throw bad('Escolha como a conta é paga.');
  if (typeof next.pattern !== 'string') throw bad('Texto do extrato inválido.');
  next.pattern = normalize(next.pattern);
  if (next.pattern.length > 80) throw bad('O texto do extrato pode ter no máximo 80 caracteres.');
  if (next.categoryId !== null) next.categoryId = await assertCategory(db, userId, next.categoryId);
  if (typeof next.active !== 'boolean') throw bad('Opção inválida.');
  return next;
}

/**
 * No começo guiado a pessoa descreve as contas como elas são desde o dia de início. Quando esse dia
 * já passou, a conta vale desde lá, para os pagamentos já feitos serem reconhecidos na importação.
 * "Faltam N parcelas" continua contando a partir do mês atual.
 */
export function billFromStart(
  body: Record<string, unknown>,
  startMonth: Month,
  current: Month,
): Record<string, unknown> {
  if (startMonth >= current || Object.prototype.hasOwnProperty.call(body, 'firstMonth')) return body;
  const next: Record<string, unknown> = { ...body, firstMonth: startMonth };
  const left = body.remaining;
  if (typeof left === 'number' && Number.isInteger(left) && left >= 1 && left <= 600) {
    next.lastMonth = addMonths(current, left - 1);
    delete next.remaining;
  }
  return next;
}

export async function createBill(
  db: Db,
  userId: string,
  body: Record<string, unknown>,
  defaultFirstMonth: Month,
): Promise<FinBill> {
  const empty: Fields = {
    name: '',
    kind: 'fixa',
    amount: 0,
    dueDay: 10,
    dueMonth: null,
    firstMonth: defaultFirstMonth,
    lastMonth: null,
    payWith: 'conta',
    pattern: '',
    categoryId: null,
    active: true,
  };
  const f = await resolveFields(db, userId, empty, body);
  const rows = await db.query<Parameters<typeof toBill>[0]>(
    `INSERT INTO fin_bills (id, user_id, name, kind, amount, due_day, due_month, first_month, last_month,
                            pay_with, pattern, category_id, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING ${BILL_COLS}`,
    [
      randomUUID(),
      userId,
      f.name,
      f.kind,
      f.amount,
      f.dueDay,
      f.dueMonth,
      f.firstMonth,
      f.lastMonth,
      f.payWith,
      f.pattern,
      f.categoryId,
      f.active,
    ],
  );
  return toBill(rows[0]);
}

interface MonthRow {
  id: string;
  month: Month;
  due_date: string;
  task_id: string | null;
  paid_manual: boolean;
  linked: number;
}

/** Apaga a tarefa da agenda de uma conta que deixou de existir, se ela ainda não foi feita. */
async function dropTask(db: Db, userId: string, taskId: string | null): Promise<void> {
  if (!taskId) return;
  const task = await getTask(db, userId, taskId);
  if (task && !task.done) await deleteTask(db, userId, taskId).catch(() => undefined);
}

/**
 * Depois de mudar uma conta, acerta os meses dela: some com os que saíram do período (e que
 * ninguém pagou) e move o vencimento dos que continuam. Os meses novos são criados por ensureBillMonths.
 */
async function reconcileMonths(db: Db, userId: string, bill: FinBill, horizon: Month): Promise<void> {
  const rows = await db.query<MonthRow>(
    `SELECT bm.id, bm.month, bm.due_date, bm.task_id, bm.paid_manual,
            (SELECT count(*)::int FROM fin_entries e WHERE e.bill_month_id = bm.id) AS linked
       FROM fin_bill_months bm
      WHERE bm.bill_id = $1 AND bm.user_id = $2`,
    [bill.id, userId],
  );
  const valid = new Set(bill.active ? billMonthsIn(bill, '0000-01', horizon) : []);

  for (const row of rows) {
    const settled = row.linked > 0 || row.paid_manual;
    if (!valid.has(row.month)) {
      // Mês já pago fica como histórico, mesmo fora do período novo.
      if (settled) continue;
      await dropTask(db, userId, row.task_id);
      await db.query('DELETE FROM fin_bill_months WHERE id = $1 AND user_id = $2', [row.id, userId]);
      continue;
    }
    const dueDate = dateIn(row.month, bill.dueDay);
    if (dueDate === row.due_date || settled) continue;
    await db.query('UPDATE fin_bill_months SET due_date = $3 WHERE id = $1 AND user_id = $2', [
      row.id,
      userId,
      dueDate,
    ]);
    // A tarefa acompanha o vencimento novo, se a pessoa não a tiver mudado de dia por conta própria.
    if (row.task_id) {
      const task = await getTask(db, userId, row.task_id);
      if (task && !task.done && task.date === row.due_date) {
        await updateTask(db, userId, row.task_id, { date: dueDate }).catch(() => undefined);
      }
    }
  }
}

export async function updateBill(
  db: Db,
  userId: string,
  id: string,
  body: Record<string, unknown>,
  horizon: Month,
): Promise<FinBill> {
  const existing = await db.query<Parameters<typeof toBill>[0]>(
    `SELECT ${BILL_COLS} FROM fin_bills WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  if (!existing[0]) throw notFound('Essa conta não existe mais.');
  const { id: _id, ...current } = toBill(existing[0]);
  const f = await resolveFields(db, userId, current, body);
  const rows = await db.query<Parameters<typeof toBill>[0]>(
    `UPDATE fin_bills
        SET name = $3, kind = $4, amount = $5, due_day = $6, due_month = $7, first_month = $8,
            last_month = $9, pay_with = $10, pattern = $11, category_id = $12, active = $13
      WHERE id = $1 AND user_id = $2
      RETURNING ${BILL_COLS}`,
    [
      id,
      userId,
      f.name,
      f.kind,
      f.amount,
      f.dueDay,
      f.dueMonth,
      f.firstMonth,
      f.lastMonth,
      f.payWith,
      f.pattern,
      f.categoryId,
      f.active,
    ],
  );
  const bill = toBill(rows[0]);
  await reconcileMonths(db, userId, bill, horizon);
  return bill;
}

/** Apaga a conta e os meses dela. As tarefas ainda não feitas saem da agenda; as feitas ficam. */
export async function deleteBill(db: Db, userId: string, id: string): Promise<void> {
  const months = await db.query<{ task_id: string | null }>(
    'SELECT task_id FROM fin_bill_months WHERE bill_id = $1 AND user_id = $2',
    [id, userId],
  );
  const rows = await db.query('DELETE FROM fin_bills WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (!rows.length) throw notFound('Essa conta não existe mais.');
  for (const month of months) await dropTask(db, userId, month.task_id);
}

/** Ajustes de um mês específico: valor só daquele mês, pular o mês ou marcar como paga à mão. */
export async function updateBillMonth(
  db: Db,
  userId: string,
  id: string,
  body: Record<string, unknown>,
): Promise<void> {
  const rows = await db.query<{ amount: number | null; paid_manual: boolean; skipped: boolean }>(
    'SELECT amount, paid_manual, skipped FROM fin_bill_months WHERE id = $1 AND user_id = $2',
    [id, userId],
  );
  if (!rows[0]) throw notFound('Essa conta não existe mais neste mês.');
  const next = { ...rows[0] };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  if (has('amount')) next.amount = body.amount === null ? null : centsFrom(body.amount, 'Valor');
  if (has('paid')) {
    if (typeof body.paid !== 'boolean') throw bad('Opção inválida.');
    next.paid_manual = body.paid;
  }
  if (has('skipped')) {
    if (typeof body.skipped !== 'boolean') throw bad('Opção inválida.');
    next.skipped = body.skipped;
  }
  await db.query(
    'UPDATE fin_bill_months SET amount = $3, paid_manual = $4, skipped = $5 WHERE id = $1 AND user_id = $2',
    [id, userId, next.amount, next.paid_manual, next.skipped],
  );
}
