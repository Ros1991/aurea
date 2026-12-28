import { randomUUID } from 'node:crypto';
import {
  addMonths,
  dateIn,
  daysBetween,
  isValidMonth,
  monthOf,
  type EntrySource,
  type FinSettings,
  type ImportPreview,
  type ImportResult,
  type Month,
} from '../../shared/finance';
import type { Db } from '../db';
import { bad } from '../http';
import { parcelDate } from './calc';
import type { ParsedFile, ParsedInvoice, ParsedStatement } from './import';
import { guessInvoiceMonth } from './import/invoice-bb';
import { accountKey, normalize, sum } from './import/text';
import { dropCoveredNotes, keepForNextInvoice, reconcileNotes, type FreshEntry } from './notes';
import { categorize, listBills, listCategories, loadCategorizer } from './store';

// Transforma um arquivo já lido em lançamentos guardados, sem duplicar o que já existe.

interface Prepared {
  source: EntrySource;
  date: string;
  postedOn: string | null;
  description: string;
  matchKey: string;
  /** Centavos, negativo = saída. */
  amount: number;
  section: string;
  dedupKey: string;
  parcel: { n: number; of: number; purchaseDate: string } | null;
}

/**
 * A chave de deduplicação não leva o nome do arquivo nem o mês da fatura: a mesma compra importada
 * pela fatura aberta e depois pela fechada é reconhecida. Linhas idênticas de verdade (duas compras
 * iguais no mesmo dia) se distinguem pela ordem em que aparecem.
 */
function numbered(signatures: string[]): string[] {
  const seen = new Map<string, number>();
  return signatures.map((signature) => {
    const n = (seen.get(signature) ?? 0) + 1;
    seen.set(signature, n);
    return `${signature}|${n}`;
  });
}

function prepareInvoice(invoice: ParsedInvoice): Prepared[] {
  const rows = invoice.lines.map((line) => {
    const key = normalize(line.name);
    const signature = line.parcel
      ? `c|p|${line.date}|${key}|${line.parcel.n}/${line.parcel.of}|${line.amount}`
      : `c|${line.date}|${key}|${line.amount}`;
    return { line, key, signature };
  });
  const keys = numbered(rows.map((r) => r.signature));
  return rows.map(({ line, key }, i) => ({
    source: 'cartao',
    // A parcela N conta N-1 meses depois da compra.
    date: line.parcel ? parcelDate(line.date, line.parcel.n) : line.date,
    postedOn: null,
    description: line.text,
    matchKey: key,
    amount: -line.amount,
    section: line.section,
    dedupKey: keys[i],
    parcel: line.parcel ? { ...line.parcel, purchaseDate: line.date } : null,
  }));
}

function prepareStatement(statement: ParsedStatement): Prepared[] {
  const keys = numbered(
    statement.lines.map((line) => `a|${line.postedOn}|${line.amount}|${normalize(line.description)}`),
  );
  return statement.lines.map((line, i) => ({
    source: 'conta',
    date: line.date,
    postedOn: line.postedOn,
    description: line.description,
    matchKey: accountKey(line.description),
    amount: line.amount,
    section: '',
    dedupKey: keys[i],
    parcel: null,
  }));
}

const prepare = (parsed: ParsedFile) => (parsed.kind === 'fatura' ? prepareInvoice(parsed) : prepareStatement(parsed));

async function existingKeys(db: Db, userId: string): Promise<Set<string>> {
  const rows = await db.query<{ dedup_key: string }>('SELECT dedup_key FROM fin_entries WHERE user_id = $1', [userId]);
  return new Set(rows.map((r) => r.dedup_key));
}

/** Mês de vencimento da fatura: o do arquivo (fechada), o confirmado pela pessoa ou o palpite. */
function resolveInvoiceMonth(invoice: ParsedInvoice, settings: FinSettings, chosen: unknown): Month {
  if (invoice.dueDate) return monthOf(invoice.dueDate);
  if (chosen !== undefined && chosen !== null && chosen !== '') {
    if (!isValidMonth(chosen)) throw bad('Mês da fatura inválido.');
    return chosen;
  }
  const guess = guessInvoiceMonth(invoice, settings.closingDay);
  if (!guess) throw bad('Não consegui descobrir de que mês é esta fatura. Informe o mês do vencimento.');
  return guess;
}

/** O que o arquivo traz, sem gravar nada: a pessoa confere antes de importar. */
export async function previewImport(
  db: Db,
  userId: string,
  settings: FinSettings,
  parsed: ParsedFile,
): Promise<ImportPreview> {
  const rows = prepare(parsed);
  const known = await existingKeys(db, userId);
  const days = rows.map((r) => r.postedOn ?? r.date).sort();
  const warnings: string[] = [];

  if (parsed.kind === 'fatura') {
    if (parsed.totalsMatch === false) {
      warnings.push(
        'A soma dos lançamentos que li não bate com o total impresso na fatura. Pode ter faltado alguma linha: confira antes de confiar nos números.',
      );
    }
    if (!parsed.closed) {
      warnings.push(
        'Esta é a fatura ainda aberta. Confira o mês do vencimento: o arquivo não informa, então é um palpite pelas datas das compras.',
      );
    }
    return {
      kind: 'fatura',
      format: parsed.format,
      lines: rows.length,
      fresh: rows.filter((r) => !known.has(r.dedupKey)).length,
      from: days[0] ?? null,
      to: days[days.length - 1] ?? null,
      total: parsed.statedTotal,
      invoiceMonth: resolveInvoiceMonth(parsed, settings, null),
      invoiceClosed: parsed.closed,
      totalsMatch: parsed.totalsMatch,
      warnings,
    };
  }

  return {
    kind: 'extrato',
    format: parsed.format,
    lines: rows.length,
    fresh: rows.filter((r) => !known.has(r.dedupKey)).length,
    from: days[0] ?? null,
    to: days[days.length - 1] ?? null,
    total: sum(rows.map((r) => r.amount)),
    invoiceMonth: null,
    invoiceClosed: false,
    totalsMatch: null,
    warnings,
  };
}

interface PlanRow {
  id: string;
  match_key: string;
  purchase_date: string;
  parcels: number;
  parcel_amount: number;
  category_id: string | null;
}

/** Parcelas da mesma compra podem variar alguns centavos (o arredondamento fica na primeira). */
const PARCEL_TOLERANCE = 10;

/**
 * Compras parceladas já conhecidas e quais parcelas de cada uma já foram importadas. As anotadas à
 * mão ficam de fora: a compra que o banco traz nasce como nova e depois toma o lugar da anotação.
 */
async function loadPlans(db: Db, userId: string) {
  const [plans, taken] = await Promise.all([
    db.query<PlanRow>(
      `SELECT id, match_key, purchase_date, parcels, parcel_amount, category_id
         FROM fin_installments WHERE user_id = $1 AND manual = FALSE ORDER BY created_at, id`,
      [userId],
    ),
    db.query<{ installment_id: string; parcel: number }>(
      'SELECT installment_id, parcel FROM fin_entries WHERE user_id = $1 AND installment_id IS NOT NULL',
      [userId],
    ),
  ]);
  const parcelsTaken = new Map<string, Set<number>>();
  for (const row of taken) {
    const set = parcelsTaken.get(row.installment_id) ?? new Set<number>();
    set.add(row.parcel);
    parcelsTaken.set(row.installment_id, set);
  }
  return { plans, parcelsTaken };
}

export async function applyImport(
  db: Db,
  userId: string,
  settings: FinSettings,
  parsed: ParsedFile,
  opts: { fileName?: string; invoiceMonth?: unknown } = {},
): Promise<ImportResult> {
  const rows = prepare(parsed);
  const known = await existingKeys(db, userId);
  const ctx = await loadCategorizer(db, userId);
  const invoiceMonth = parsed.kind === 'fatura' ? resolveInvoiceMonth(parsed, settings, opts.invoiceMonth) : null;

  // Até que dia o arquivo dá notícia: a fatura fechada vai até o fechamento; a aberta, até o dia
  // em que foi gerada; o extrato, até a última movimentação.
  const closing = invoiceMonth ? dateIn(invoiceMonth, settings.closingDay) : null;
  const knownUntil =
    parsed.kind === 'extrato'
      ? (rows.map((r) => r.postedOn as string).sort().pop() ?? null)
      : parsed.closed && closing && (!parsed.generatedOn || closing < parsed.generatedOn)
        ? closing
        : parsed.generatedOn;

  const importId = randomUUID();
  await db.query(
    `INSERT INTO fin_imports (id, user_id, kind, format, file_name, known_until) VALUES ($1, $2, $3, $4, $5, $6)`,
    [importId, userId, parsed.kind, parsed.format, (opts.fileName ?? '').slice(0, 200), knownUntil],
  );

  if (parsed.kind === 'fatura' && invoiceMonth) {
    // A fatura fechada manda: o vencimento e o total dela valem mais que o palpite da aberta.
    await db.query(
      `INSERT INTO fin_invoices (id, user_id, month, due_date, closed, stated_total)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, month) DO UPDATE
         SET closed = fin_invoices.closed OR EXCLUDED.closed,
             due_date = CASE WHEN EXCLUDED.closed THEN EXCLUDED.due_date ELSE fin_invoices.due_date END,
             stated_total = CASE WHEN EXCLUDED.closed THEN EXCLUDED.stated_total ELSE fin_invoices.stated_total END`,
      [
        randomUUID(),
        userId,
        invoiceMonth,
        parsed.dueDate ?? dateIn(invoiceMonth, settings.dueDay),
        parsed.closed,
        parsed.closed ? parsed.statedTotal : null,
      ],
    );
  }

  const { plans, parcelsTaken } = await loadPlans(db, userId);
  let added = 0;
  let duplicates = 0;
  let uncategorized = 0;
  const addedCategories: (string | null)[] = [];
  /** O que chegou agora, para conferir com as anotações feitas à mão. */
  const fresh: FreshEntry[] = [];

  for (const row of rows) {
    if (known.has(row.dedupKey)) {
      duplicates++;
      // Lançamento que estava sem categoria ganha uma se o arquivo novo ajudar: na fatura
      // fechada o banco agrupa as compras de um jeito mais específico que na aberta.
      if (parsed.kind === 'fatura') {
        const better = categorize(ctx, row.matchKey, 'cartao', row.section);
        if (better) {
          await db.query(
            `UPDATE fin_entries SET category_id = $3, bank_section = $4
              WHERE user_id = $1 AND dedup_key = $2 AND category_id IS NULL AND NOT category_manual`,
            [userId, row.dedupKey, better, row.section],
          );
        }
      }
      // A mesma compra vista de novo numa fatura fechada: vale o mês que a fechada informa.
      if (parsed.kind === 'fatura' && parsed.closed && invoiceMonth) {
        const updated = await db.query<{ installment_id: string | null; parcel: number | null }>(
          `UPDATE fin_entries SET invoice_month = $3
            WHERE user_id = $1 AND dedup_key = $2 AND invoice_month IS DISTINCT FROM $3
            RETURNING installment_id, parcel`,
          [userId, row.dedupKey, invoiceMonth],
        );
        const moved = updated[0];
        if (moved?.installment_id && moved.parcel) {
          await db.query('UPDATE fin_installments SET first_invoice = $3 WHERE id = $1 AND user_id = $2', [
            moved.installment_id,
            userId,
            addMonths(invoiceMonth, -(moved.parcel - 1)),
          ]);
        }
      }
      continue;
    }
    known.add(row.dedupKey);

    let installmentId: string | null = null;
    let planCategory: string | null = null;
    let newPlan: FreshEntry['newPlan'] = null;
    if (row.parcel && invoiceMonth) {
      const { n, of, purchaseDate } = row.parcel;
      const value = -row.amount;
      // Mesma loja, mesmo dia, mesmo número de parcelas e valor quase igual: é a mesma compra,
      // desde que ela ainda não tenha esta parcela (duas compras gêmeas viram dois planos).
      let plan = plans.find(
        (p) =>
          p.match_key === row.matchKey &&
          p.purchase_date === purchaseDate &&
          p.parcels === of &&
          Math.abs(p.parcel_amount - value) <= PARCEL_TOLERANCE &&
          !parcelsTaken.get(p.id)?.has(n),
      );
      if (!plan && value > 0) {
        plan = {
          id: randomUUID(),
          match_key: row.matchKey,
          purchase_date: purchaseDate,
          parcels: of,
          parcel_amount: value,
          category_id: categorize(ctx, row.matchKey, 'cartao', row.section),
        };
        await db.query(
          `INSERT INTO fin_installments (id, user_id, description, match_key, purchase_date, parcels,
                                         parcel_amount, first_invoice, category_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            plan.id,
            userId,
            row.description.replace(/\s+PARC \d{2}\/\d{2}.*$/, ''),
            plan.match_key,
            plan.purchase_date,
            plan.parcels,
            plan.parcel_amount,
            addMonths(invoiceMonth, -(n - 1)),
            plan.category_id,
          ],
        );
        plans.push(plan);
        newPlan = { id: plan.id, purchaseDate, parcels: of, parcelAmount: value };
      }
      if (plan) {
        installmentId = plan.id;
        planCategory = plan.category_id;
        const set = parcelsTaken.get(plan.id) ?? new Set<number>();
        set.add(n);
        parcelsTaken.set(plan.id, set);
      }
    }

    const categoryId = planCategory ?? categorize(ctx, row.matchKey, row.source, row.section);
    const entryId = randomUUID();
    await db.query(
      `INSERT INTO fin_entries (id, user_id, source, date, posted_on, invoice_month, description, match_key,
                                amount, category_id, installment_id, parcel, bank_section, dedup_key, import_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (user_id, dedup_key) DO NOTHING`,
      [
        entryId,
        userId,
        row.source,
        row.date,
        row.postedOn,
        row.source === 'cartao' ? invoiceMonth : null,
        row.description.slice(0, 300),
        row.matchKey.slice(0, 300),
        row.amount,
        categoryId,
        installmentId,
        installmentId ? (row.parcel?.n ?? null) : null,
        row.section,
        row.dedupKey,
        importId,
      ],
    );
    added++;
    addedCategories.push(categoryId);
    if (!categoryId) uncategorized++;
    fresh.push({
      id: entryId,
      source: row.source,
      date: row.parcel ? row.parcel.purchaseDate : row.date,
      amount: row.amount,
      categoryId,
      newPlan,
      isParcel: Boolean(row.parcel),
    });
  }

  // O que a pessoa tinha anotado à mão e o arquivo confirmou: fica o lançamento do banco.
  const notesMatched = await reconcileNotes(db, userId, parsed.kind === 'fatura' ? 'cartao' : 'conta', fresh);
  let notesDropped = 0;
  if (parsed.kind === 'extrato') {
    const days = rows.map((r) => r.postedOn as string).sort();
    if (days.length) notesDropped = await dropCoveredNotes(db, userId, days[0], days[days.length - 1]);
  }

  // A fatura fechada é a palavra final do banco sobre aquele mês. O que tinha vindo da fatura
  // aberta e não está nela (lançamento que mudou de nome ou não se confirmou) sai, para não
  // contar duas vezes. Só vale quando a soma do arquivo fecha: aí é certo que nada ficou sem ler.
  let replaced = 0;
  if (parsed.kind === 'fatura' && parsed.closed && parsed.totalsMatch === true && invoiceMonth) {
    const inFile = new Set(rows.map((r) => r.dedupKey));
    const current = await db.query<{
      id: string;
      dedup_key: string;
      manual: boolean;
      date: string;
      installment_id: string | null;
      parcel: number | null;
    }>(
      `SELECT id, dedup_key, manual, date, installment_id, parcel FROM fin_entries
        WHERE user_id = $1 AND source = 'cartao' AND invoice_month = $2`,
      [userId, invoiceMonth],
    );
    for (const entry of current) {
      if (inFile.has(entry.dedup_key)) continue;
      // Anotação de compra feita em cima do fechamento pode ter ficado para a fatura seguinte.
      if (entry.manual && (await keepForNextInvoice(db, userId, entry, invoiceMonth, settings.closingDay))) continue;
      await db.query('DELETE FROM fin_entries WHERE id = $1 AND user_id = $2', [entry.id, userId]);
      if (entry.manual) notesDropped++;
      else replaced++;
    }
    if (replaced || notesDropped) await dropEmptyPlans(db, userId);
  }

  await db.query('UPDATE fin_imports SET added = $2, duplicates = $3 WHERE id = $1', [importId, added, duplicates]);

  const categories = await listCategories(db, userId);
  const salaryId = categories.find((c) => c.system === 'salario')?.id;
  return {
    id: importId,
    kind: parsed.kind,
    added,
    duplicates,
    replaced,
    uncategorized,
    billsPaid: 0,
    salaryFound: salaryId ? addedCategories.filter((id) => id === salaryId).length : 0,
    invoiceMonth,
    closingBalance: parsed.kind === 'extrato' ? parsed.closingBalance : null,
    notesMatched,
    notesDropped,
  };
}

/** Toda compra parcelada nasce de um lançamento (importado ou anotado); sem nenhum, ela deixa de existir. */
async function dropEmptyPlans(db: Db, userId: string): Promise<void> {
  await db.query(
    `DELETE FROM fin_installments i
      WHERE i.user_id = $1 AND NOT EXISTS (SELECT 1 FROM fin_entries e WHERE e.installment_id = i.id)`,
    [userId],
  );
}

/** Desfaz uma importação: apaga os lançamentos que ela trouxe e as compras parceladas que ficarem vazias. */
export async function undoImport(db: Db, userId: string, importId: string): Promise<number> {
  const removed = await db.query('DELETE FROM fin_entries WHERE user_id = $1 AND import_id = $2 RETURNING id', [
    userId,
    importId,
  ]);
  await dropEmptyPlans(db, userId);
  await db.query('DELETE FROM fin_imports WHERE id = $1 AND user_id = $2', [importId, userId]);
  return removed.length;
}

// ---------- Reconhecimento automático de pagamentos ----------

/** Até quantos dias do vencimento um pagamento ainda é reconhecido como sendo daquela conta. */
const BILL_WINDOW = { pattern: 20, amount: 6 };

interface OpenEntry {
  id: string;
  source: EntrySource;
  date: string;
  match_key: string;
  amount: number;
  category_manual: boolean;
}

/**
 * Liga os pagamentos vistos no extrato (ou na fatura) às contas a pagar, sem baixa manual.
 * Reconhece pelo texto ensinado à conta; na conta fixa sem texto, pelo valor exato perto do vencimento.
 */
export async function matchBills(db: Db, userId: string): Promise<number> {
  const bills = (await listBills(db, userId)).filter((b) => b.active);
  if (!bills.length) return 0;
  const [entries, months] = await Promise.all([
    db.query<OpenEntry>(
      `SELECT id, source, date, match_key, amount, category_manual FROM fin_entries
        WHERE user_id = $1 AND amount < 0 AND bill_month_id IS NULL AND installment_id IS NULL
          AND no_bill = FALSE
        ORDER BY date, id`,
      [userId],
    ),
    db.query<{ id: string; bill_id: string; due_date: string; amount: number | null; taken: boolean }>(
      `SELECT bm.id, bm.bill_id, bm.due_date, bm.amount,
              EXISTS (SELECT 1 FROM fin_entries e WHERE e.bill_month_id = bm.id) AS taken
         FROM fin_bill_months bm
        WHERE bm.user_id = $1 AND bm.skipped = FALSE`,
      [userId],
    ),
  ]);

  let linked = 0;
  const used = new Set<string>();
  for (const bill of bills) {
    const open = months.filter((m) => m.bill_id === bill.id && !m.taken);
    if (!open.length) continue;
    for (const entry of entries) {
      if (used.has(entry.id) || entry.source !== bill.payWith) continue;
      const byPattern = bill.pattern !== '' && entry.match_key.includes(bill.pattern);
      const window = byPattern ? BILL_WINDOW.pattern : BILL_WINDOW.amount;
      const candidates = open
        .filter((m) => !m.taken)
        .filter((m) => byPattern || (bill.pattern === '' && bill.kind === 'fixa' && -entry.amount === (m.amount ?? bill.amount)))
        .map((m) => ({ m, gap: Math.abs(daysBetween(m.due_date, entry.date)) }))
        .filter((c) => c.gap <= window)
        .sort((a, b) => a.gap - b.gap || a.m.due_date.localeCompare(b.m.due_date));
      const target = candidates[0]?.m;
      if (!target || (!byPattern && bill.amount === 0)) continue;

      target.taken = true;
      used.add(entry.id);
      linked++;
      // O lançamento ligado a uma conta herda a categoria dela, se a pessoa não escolheu outra.
      await db.query(
        `UPDATE fin_entries
            SET bill_month_id = $3,
                category_id = CASE WHEN $4::text IS NOT NULL AND NOT category_manual THEN $4 ELSE category_id END
          WHERE id = $1 AND user_id = $2`,
        [entry.id, userId, target.id, bill.categoryId],
      );
    }
  }
  return linked;
}

/** Liga cada pagamento de fatura visto no extrato à fatura que ele quitou. */
export async function matchInvoicePayments(db: Db, userId: string, settings: FinSettings): Promise<number> {
  const payments = await db.query<{ id: string; date: string }>(
    `SELECT e.id, e.date FROM fin_entries e JOIN fin_categories c ON c.id = e.category_id
      WHERE e.user_id = $1 AND e.source = 'conta' AND e.amount < 0 AND e.invoice_paid IS NULL
        AND c.system = 'fatura'
      ORDER BY e.date`,
    [userId],
  );
  if (!payments.length) return 0;
  const [records, paid] = await Promise.all([
    db.query<{ month: Month; due_date: string }>('SELECT month, due_date FROM fin_invoices WHERE user_id = $1', [
      userId,
    ]),
    db.query<{ invoice_paid: Month }>(
      'SELECT DISTINCT invoice_paid FROM fin_entries WHERE user_id = $1 AND invoice_paid IS NOT NULL',
      [userId],
    ),
  ]);
  const dueOf = new Map(records.map((r) => [r.month, r.due_date]));
  const settled = new Set(paid.map((r) => r.invoice_paid));

  let linked = 0;
  for (const payment of payments) {
    // A fatura é paga entre o fechamento e alguns dias depois do vencimento.
    const candidates = [-1, 0, 1]
      .map((shift) => addMonths(monthOf(payment.date), shift))
      .map((month) => ({
        month,
        due: dueOf.get(month) ?? dateIn(month, settings.dueDay),
        closing: dateIn(month, settings.closingDay),
      }))
      .filter((c) => daysBetween(c.closing, payment.date) >= -3 && daysBetween(c.due, payment.date) <= 25)
      .sort((a, b) => Number(settled.has(a.month)) - Number(settled.has(b.month)) || a.month.localeCompare(b.month));
    const target = candidates[0];
    if (!target) continue;

    settled.add(target.month);
    linked++;
    await db.query('UPDATE fin_entries SET invoice_paid = $3 WHERE id = $1 AND user_id = $2', [
      payment.id,
      userId,
      target.month,
    ]);
    await db.query(
      `INSERT INTO fin_invoices (id, user_id, month, due_date) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, month) DO NOTHING`,
      [randomUUID(), userId, target.month, target.due],
    );
  }
  return linked;
}
