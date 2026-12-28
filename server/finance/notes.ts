import { randomUUID } from 'node:crypto';
import { isValidDate } from '../../shared/agenda';
import {
  addMonths,
  dateIn,
  daysBetween,
  monthOf,
  plusDays,
  type EntrySource,
  type FinSettings,
  type Month,
} from '../../shared/finance';
import type { Db } from '../db';
import { bad, notFound } from '../http';
import { normalize } from './import/text';
import { assertCategory, categorize, centsFrom, loadCategorizer } from './store';

// Anotações: gastos (e ganhos) que a pessoa registra à mão, pela tela ou pela conversa, antes de o
// banco mostrar. Entram nas contas na hora. Quando o extrato ou a fatura chegam, o lançamento do
// banco fica no lugar da anotação; a que estiver no período do arquivo e não aparecer nele sai,
// porque o arquivo do banco é a palavra final sobre aquele período.

/** Fatura em que cai uma compra no cartão feita nesse dia. */
export function invoiceOfCharge(date: string, closingDay: number): Month {
  return Number(date.slice(8, 10)) > closingDay ? addMonths(monthOf(date), 1) : monthOf(date);
}

export interface NoteResult {
  id: string;
  source: EntrySource;
  date: string;
  description: string;
  /** Centavos com sinal: negativo = gasto. */
  amount: number;
  parcels: number;
  parcelAmount: number;
  categoryId: string | null;
}

/** Até quantos dias para trás uma anotação pode ser feita. */
const MAX_DAYS_BACK = 62;

export async function createNote(
  db: Db,
  userId: string,
  settings: FinSettings,
  body: Record<string, unknown>,
  today: string,
): Promise<NoteResult> {
  const date = body.date === undefined || body.date === null || body.date === '' ? today : body.date;
  if (!isValidDate(date)) throw bad('Dia inválido.');
  if (date > today) throw bad('O dia da compra não pode estar no futuro.');
  if (daysBetween(date, today) > MAX_DAYS_BACK) {
    throw bad('Essa compra é antiga demais para anotar à mão: ela entra pela importação do arquivo do banco.');
  }
  if (typeof body.description !== 'string' || !body.description.trim()) throw bad('Diga o que foi a compra.');
  const description = body.description.trim().slice(0, 120);
  const total = centsFrom(body.amount, 'Valor');
  if (total === 0) throw bad('Informe o valor.');

  const income = body.kind === 'receita';
  if (body.kind !== undefined && body.kind !== 'gasto' && body.kind !== 'receita') throw bad('Tipo inválido.');
  const source: EntrySource = body.source === undefined ? (income ? 'conta' : 'cartao') : (body.source as EntrySource);
  if (source !== 'conta' && source !== 'cartao') throw bad('Diga se foi no cartão ou na conta.');
  if (income && source !== 'conta') throw bad('Um ganho entra pela conta, não pelo cartão.');

  const parcels = body.parcels === undefined || body.parcels === null ? 1 : body.parcels;
  if (typeof parcels !== 'number' || !Number.isInteger(parcels) || parcels < 1 || parcels > 48) {
    throw bad('Número de parcelas inválido (de 1 a 48).');
  }
  if (parcels > 1 && source !== 'cartao') throw bad('Compra parcelada só no cartão.');
  if (parcels > 1 && total < parcels) throw bad('Valor baixo demais para tantas parcelas.');

  const matchKey = normalize(description);
  let categoryId: string | null = null;
  if (body.categoryId !== undefined && body.categoryId !== null && body.categoryId !== '') {
    categoryId = await assertCategory(db, userId, body.categoryId);
  } else {
    // Sem categoria escolhida, valem as regras que a pessoa já ensinou.
    categoryId = categorize(await loadCategorizer(db, userId), matchKey, source);
  }

  const id = randomUUID();
  const invoiceMonth = source === 'cartao' ? invoiceOfCharge(date, settings.closingDay) : null;
  let installmentId: string | null = null;
  // O arredondamento fica na primeira parcela, como o banco faz.
  const parcelAmount = Math.floor(total / parcels);
  const firstParcel = total - parcelAmount * (parcels - 1);

  if (parcels > 1) {
    installmentId = randomUUID();
    await db.query(
      `INSERT INTO fin_installments (id, user_id, description, match_key, purchase_date, parcels, parcel_amount,
                                     first_invoice, category_id, manual)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)`,
      [installmentId, userId, description, matchKey, date, parcels, parcelAmount, invoiceMonth, categoryId],
    );
  }

  const amount = income ? total : -firstParcel;
  await db.query(
    `INSERT INTO fin_entries (id, user_id, source, date, posted_on, invoice_month, description, match_key, amount,
                              category_id, installment_id, parcel, dedup_key, manual)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, TRUE)`,
    [
      id,
      userId,
      source,
      date,
      source === 'conta' ? date : null,
      invoiceMonth,
      description,
      matchKey,
      amount,
      categoryId,
      installmentId,
      installmentId ? 1 : null,
      `manual|${id}`,
    ],
  );
  return { id, source, date, description, amount: income ? total : -total, parcels, parcelAmount, categoryId };
}

/** Apaga uma anotação feita à mão. Sendo de uma compra parcelada, a compra inteira sai junto. */
export async function deleteNote(db: Db, userId: string, id: string): Promise<{ description: string }> {
  const rows = await db.query<{ description: string; manual: boolean; installment_id: string | null }>(
    'SELECT description, manual, installment_id FROM fin_entries WHERE id = $1 AND user_id = $2',
    [id, userId],
  );
  if (!rows[0]) throw notFound('Esse lançamento não existe mais.');
  if (!rows[0].manual) {
    throw bad('Só dá para apagar o que foi anotado à mão. O que veio do banco sai desfazendo a importação.');
  }
  await db.query('DELETE FROM fin_entries WHERE id = $1 AND user_id = $2', [id, userId]);
  if (rows[0].installment_id) {
    await db.query('DELETE FROM fin_installments WHERE id = $1 AND user_id = $2 AND manual = TRUE', [
      rows[0].installment_id,
      userId,
    ]);
  }
  return { description: rows[0].description };
}

// ---------- Conferência com o arquivo do banco ----------

/** Um lançamento que acabou de chegar pelo arquivo. */
export interface FreshEntry {
  id: string;
  source: EntrySource;
  /** Dia da compra (cartão) ou do movimento (conta). */
  date: string;
  amount: number;
  categoryId: string | null;
  /** Compra parcelada a que pertence, quando ela nasceu nesta importação. */
  newPlan: { id: string; purchaseDate: string; parcels: number; parcelAmount: number } | null;
  /** É uma parcela (de compra nova ou antiga): não se compara com anotação de compra à vista. */
  isParcel: boolean;
}

interface NoteRow {
  id: string;
  date: string;
  amount: number;
  category_id: string | null;
  installment_id: string | null;
}

interface ManualPlan {
  id: string;
  purchase_date: string;
  parcels: number;
  parcel_amount: number;
  category_id: string | null;
}

/** Até quantos dias de diferença a anotação e o lançamento do banco ainda são a mesma compra. */
const EXACT_DAYS = 4;
const NEAR_DAYS = 2;
/** Valor "quase igual": a pessoa arredondou ao anotar. */
const nearAmount = (a: number, b: number) => Math.abs(a - b) <= Math.max(200, Math.round(Math.abs(a) * 0.1));

/**
 * Troca as anotações pelos lançamentos que o arquivo trouxe. Compara pelo valor e pelo dia; a
 * categoria da anotação passa para o lançamento do banco quando ele chega sem nenhuma.
 */
export async function reconcileNotes(db: Db, userId: string, source: EntrySource, fresh: FreshEntry[]): Promise<number> {
  const notes = await db.query<NoteRow>(
    `SELECT id, date, amount, category_id, installment_id FROM fin_entries
      WHERE user_id = $1 AND manual = TRUE AND source = $2`,
    [userId, source],
  );
  if (!notes.length) return 0;
  let matched = 0;

  // Compras parceladas: mesma quantidade de parcelas, valor da parcela quase igual, dia próximo.
  if (source === 'cartao') {
    const plans = await db.query<ManualPlan>(
      `SELECT id, purchase_date, parcels, parcel_amount, category_id FROM fin_installments
        WHERE user_id = $1 AND manual = TRUE`,
      [userId],
    );
    const seen = new Set<string>();
    for (const entry of fresh) {
      const plan = entry.newPlan;
      if (!plan || seen.has(plan.id)) continue;
      seen.add(plan.id);
      const twin = plans
        .filter((m) => m.parcels === plan.parcels && nearAmount(m.parcel_amount, plan.parcelAmount))
        .map((m) => ({ m, gap: Math.abs(daysBetween(m.purchase_date, plan.purchaseDate)) }))
        .filter((c) => c.gap <= EXACT_DAYS)
        .sort((a, b) => a.gap - b.gap)[0]?.m;
      if (!twin) continue;
      plans.splice(plans.indexOf(twin), 1);
      if (twin.category_id) {
        await db.query(
          'UPDATE fin_installments SET category_id = $3 WHERE id = $1 AND user_id = $2 AND category_id IS NULL',
          [plan.id, userId, twin.category_id],
        );
        await db.query(
          `UPDATE fin_entries SET category_id = $3
            WHERE installment_id = $1 AND user_id = $2 AND category_id IS NULL AND NOT category_manual`,
          [plan.id, userId, twin.category_id],
        );
      }
      await db.query('DELETE FROM fin_entries WHERE installment_id = $1 AND user_id = $2 AND manual = TRUE', [
        twin.id,
        userId,
      ]);
      await db.query('DELETE FROM fin_installments WHERE id = $1 AND user_id = $2', [twin.id, userId]);
      matched++;
    }
  }

  // Compras à vista e movimentos da conta: primeiro o valor exato, depois o valor quase igual.
  const open = notes.filter((n) => !n.installment_id);
  const single = fresh.filter((e) => !e.isParcel);
  const taken = new Set<string>();
  const pick = async (exact: boolean) => {
    for (const entry of single) {
      if (taken.has(entry.id)) continue;
      const note = open
        .filter((n) => Math.sign(n.amount) === Math.sign(entry.amount))
        .filter((n) => (exact ? n.amount === entry.amount : nearAmount(n.amount, entry.amount)))
        .map((n) => ({ n, gap: Math.abs(daysBetween(n.date, entry.date)) }))
        .filter((c) => c.gap <= (exact ? EXACT_DAYS : NEAR_DAYS))
        .sort((a, b) => a.gap - b.gap || Math.abs(a.n.amount - entry.amount) - Math.abs(b.n.amount - entry.amount))[0]?.n;
      if (!note) continue;
      open.splice(open.indexOf(note), 1);
      taken.add(entry.id);
      if (note.category_id && !entry.categoryId) {
        await db.query('UPDATE fin_entries SET category_id = $3 WHERE id = $1 AND user_id = $2', [
          entry.id,
          userId,
          note.category_id,
        ]);
      }
      await db.query('DELETE FROM fin_entries WHERE id = $1 AND user_id = $2', [note.id, userId]);
      matched++;
    }
  };
  await pick(true);
  await pick(false);
  return matched;
}

/** Quantos dias antes do fechamento uma compra ainda pode ter ficado para a fatura seguinte. */
const CLOSING_SLACK = 2;

/**
 * Fatura fechada conferida: a anotação daquela fatura que não apareceu nela sai. Se a compra foi
 * feita bem perto do fechamento, ela pode ter ficado para a fatura seguinte, e a anotação vai junto.
 * Devolve true quando a anotação foi passada para a fatura seguinte (e portanto não deve sair).
 */
export async function keepForNextInvoice(
  db: Db,
  userId: string,
  entry: { id: string; date: string; installment_id: string | null; parcel: number | null },
  invoiceMonth: Month,
  closingDay: number,
): Promise<boolean> {
  const closing = dateIn(invoiceMonth, closingDay);
  // Numa parcela, o dia que importa é o da compra.
  const purchase = entry.parcel && entry.parcel > 1 ? null : entry.date;
  if (!purchase || purchase < plusDays(closing, -CLOSING_SLACK) || purchase > closing) return false;
  const next = addMonths(invoiceMonth, 1);
  await db.query('UPDATE fin_entries SET invoice_month = $3 WHERE id = $1 AND user_id = $2', [entry.id, userId, next]);
  if (entry.installment_id) {
    await db.query('UPDATE fin_installments SET first_invoice = $3 WHERE id = $1 AND user_id = $2 AND manual = TRUE', [
      entry.installment_id,
      userId,
      next,
    ]);
  }
  return true;
}

/**
 * Extrato importado: as anotações da conta feitas dentro do período do arquivo e que não
 * apareceram nele saem. Os últimos dias ficam de fora, porque um Pix pode demorar a aparecer.
 */
export async function dropCoveredNotes(db: Db, userId: string, from: string, to: string): Promise<number> {
  const rows = await db.query(
    `DELETE FROM fin_entries
      WHERE user_id = $1 AND manual = TRUE AND source = 'conta' AND date >= $2 AND date <= $3
      RETURNING id`,
    [userId, from, plusDays(to, -NEAR_DAYS)],
  );
  return rows.length;
}
