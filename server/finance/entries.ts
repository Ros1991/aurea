import { isValidDate } from '../../shared/agenda';
import { daysBetween, isValidMonth, dateIn, type EntrySource, type FinEntry, type Month } from '../../shared/finance';
import type { Db } from '../db';
import { bad, notFound } from '../http';
import { normalize } from './import/text';
import { assertCategory, learnRule } from './store';

// Lista de lançamentos e as duas coisas que a pessoa pode ensinar em cada um:
// a categoria (que vira regra) e a conta a pagar que ele quitou.

interface EntryRow {
  id: string;
  source: EntrySource;
  date: string;
  posted_on: string | null;
  invoice_month: Month | null;
  description: string;
  amount: number;
  category_id: string | null;
  category_manual: boolean;
  installment_id: string | null;
  parcel: number | null;
  parcel_of: number | null;
  bill_month_id: string | null;
  bill_name: string | null;
  manual: boolean;
}

const SELECT = `
  SELECT e.id, e.source, e.date, e.posted_on, e.invoice_month, e.description, e.amount, e.category_id,
         e.category_manual, e.installment_id, e.parcel, i.parcels AS parcel_of, e.bill_month_id, b.name AS bill_name,
         e.manual
    FROM fin_entries e
    LEFT JOIN fin_installments i ON i.id = e.installment_id
    LEFT JOIN fin_bill_months bm ON bm.id = e.bill_month_id
    LEFT JOIN fin_bills b ON b.id = bm.bill_id`;

function toEntry(r: EntryRow): FinEntry {
  return {
    id: r.id,
    source: r.source,
    date: r.date,
    postedOn: r.posted_on,
    invoiceMonth: r.invoice_month,
    description: r.description,
    amount: r.amount,
    categoryId: r.category_id,
    categoryManual: r.category_manual,
    installmentId: r.installment_id,
    parcel: r.parcel,
    parcelOf: r.parcel_of,
    billMonthId: r.bill_month_id,
    billName: r.bill_name,
    manual: r.manual,
  };
}

export interface EntryFilter {
  month?: string;
  uncategorized?: boolean;
  since?: string;
  /** Intervalo de dias (pelo dia da compra), no lugar do mês. */
  from?: string;
  to?: string;
  categoryId?: string;
  /** Trecho do texto do lançamento, sem diferenciar maiúsculas nem acentos. */
  text?: string;
  source?: EntrySource;
  limit?: number;
}

/** Lançamentos de um mês (pelo dia da compra) ou, sem mês, os que ainda estão sem categoria. */
export async function listEntries(db: Db, userId: string, opts: EntryFilter): Promise<FinEntry[]> {
  const where = ['e.user_id = $1'];
  const params: unknown[] = [userId];
  if (opts.month !== undefined) {
    if (!isValidMonth(opts.month)) throw bad('Mês inválido.');
    params.push(dateIn(opts.month, 1), dateIn(opts.month, 31));
    where.push(`e.date >= $${params.length - 1} AND e.date <= $${params.length}`);
  }
  if (opts.uncategorized) {
    where.push('e.category_id IS NULL AND e.bill_month_id IS NULL');
    params.push(opts.since ?? '0000-01-01');
    where.push(`e.date >= $${params.length}`);
  }
  if (opts.from !== undefined || opts.to !== undefined) {
    const from = opts.from ?? '0000-01-01';
    const to = opts.to ?? '9999-12-31';
    if (!isValidDate(from) && from !== '0000-01-01') throw bad('Dia inicial inválido.');
    if (!isValidDate(to) && to !== '9999-12-31') throw bad('Dia final inválido.');
    params.push(from, to);
    where.push(`e.date >= $${params.length - 1} AND e.date <= $${params.length}`);
  }
  if (opts.categoryId) {
    params.push(opts.categoryId);
    where.push(`e.category_id = $${params.length}`);
  }
  if (opts.source) {
    params.push(opts.source);
    where.push(`e.source = $${params.length}`);
  }
  if (opts.text && normalize(opts.text)) {
    // A chave de comparação já está em maiúsculas e sem acento.
    params.push(normalize(opts.text));
    where.push(`strpos(e.match_key, $${params.length}::text) > 0`);
  }
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 800), 1), 800);
  const rows = await db.query<EntryRow>(
    `${SELECT} WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.amount, e.id LIMIT ${limit}`,
    params,
  );
  return rows.map(toEntry);
}

interface Target {
  id: string;
  source: EntrySource;
  date: string;
  match_key: string;
  installment_id: string | null;
}

async function findEntry(db: Db, userId: string, id: string): Promise<Target> {
  const rows = await db.query<Target>(
    'SELECT id, source, date, match_key, installment_id FROM fin_entries WHERE id = $1 AND user_id = $2',
    [id, userId],
  );
  if (!rows[0]) throw notFound('Esse lançamento não existe mais.');
  return rows[0];
}

/**
 * Troca a categoria de um lançamento. A escolha vira regra: os outros lançamentos com o mesmo
 * texto (que a pessoa ainda não classificou à mão) mudam junto, e os próximos já chegam assim.
 */
async function setCategory(db: Db, userId: string, entry: Target, value: unknown): Promise<number> {
  if (value === null || value === '') {
    await db.query(
      'UPDATE fin_entries SET category_id = NULL, category_manual = FALSE WHERE id = $1 AND user_id = $2',
      [entry.id, userId],
    );
    return 0;
  }
  const categoryId = await assertCategory(db, userId, value);
  await db.query('UPDATE fin_entries SET category_id = $3, category_manual = TRUE WHERE id = $1 AND user_id = $2', [
    entry.id,
    userId,
    categoryId,
  ]);
  await learnRule(db, userId, entry.match_key, entry.source, categoryId);
  const others = await db.query(
    `UPDATE fin_entries SET category_id = $2
      WHERE user_id = $1 AND match_key = $3 AND source = $4 AND category_manual = FALSE AND id <> $5
        AND category_id IS DISTINCT FROM $2
      RETURNING id`,
    [userId, categoryId, entry.match_key, entry.source, entry.id],
  );
  // Compra parcelada: a categoria vale para a compra inteira e para as parcelas que ainda vêm.
  if (entry.installment_id) {
    await db.query('UPDATE fin_installments SET category_id = $3 WHERE id = $1 AND user_id = $2', [
      entry.installment_id,
      userId,
      categoryId,
    ]);
    await db.query(
      `UPDATE fin_entries SET category_id = $3
        WHERE installment_id = $1 AND user_id = $2 AND category_manual = FALSE`,
      [entry.installment_id, userId, categoryId],
    );
  }
  return others.length;
}

/** Até quantos dias do vencimento a pessoa pode ligar um lançamento a uma conta. */
const LINK_WINDOW = 45;

/**
 * Diz que o lançamento pagou uma conta. A conta aprende o texto e a forma de pagamento, e a
 * partir daí os próximos pagamentos são reconhecidos sozinhos.
 */
async function setBill(db: Db, userId: string, entry: Target, value: unknown): Promise<void> {
  if (value === null || value === '') {
    // A pessoa disse que este lançamento não pagou conta nenhuma: o sistema não volta a ligá-lo sozinho.
    await db.query('UPDATE fin_entries SET bill_month_id = NULL, no_bill = TRUE WHERE id = $1 AND user_id = $2', [
      entry.id,
      userId,
    ]);
    return;
  }
  if (typeof value !== 'string') throw bad('Conta inválida.');
  const bills = await db.query<{ id: string; pattern: string }>(
    'SELECT id, pattern FROM fin_bills WHERE id = $1 AND user_id = $2',
    [value, userId],
  );
  if (!bills[0]) throw bad('Essa conta não existe mais.');
  const months = await db.query<{ id: string; due_date: string }>(
    `SELECT bm.id, bm.due_date FROM fin_bill_months bm
      WHERE bm.bill_id = $1 AND bm.user_id = $2
        AND NOT EXISTS (SELECT 1 FROM fin_entries e WHERE e.bill_month_id = bm.id AND e.id <> $3)`,
    [value, userId, entry.id],
  );
  const target = months
    .map((m) => ({ id: m.id, gap: Math.abs(daysBetween(m.due_date, entry.date)) }))
    .filter((m) => m.gap <= LINK_WINDOW)
    .sort((a, b) => a.gap - b.gap)[0];
  if (!target) {
    throw bad('Essa conta não tem um mês em aberto perto da data deste lançamento.');
  }
  await db.query('UPDATE fin_entries SET bill_month_id = $3, no_bill = FALSE WHERE id = $1 AND user_id = $2', [
    entry.id,
    userId,
    target.id,
  ]);
  await db.query(
    `UPDATE fin_bills SET pay_with = $3, pattern = CASE WHEN pattern = '' THEN $4 ELSE pattern END
      WHERE id = $1 AND user_id = $2`,
    [value, userId, entry.source, entry.match_key.slice(0, 80)],
  );
}

export async function updateEntry(
  db: Db,
  userId: string,
  id: string,
  body: Record<string, unknown>,
): Promise<{ alsoChanged: number }> {
  const entry = await findEntry(db, userId, id);
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  let alsoChanged = 0;
  if (has('categoryId')) alsoChanged = await setCategory(db, userId, entry, body.categoryId);
  if (has('billId')) await setBill(db, userId, entry, body.billId);
  return { alsoChanged };
}
