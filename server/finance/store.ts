import { randomUUID } from 'node:crypto';
import { isValidDate } from '../../shared/agenda';
import {
  addMonths,
  dateIn,
  dayMonth,
  isValidMonth,
  monthOf,
  startDateLimits,
  type CategoryKind,
  type CategorySystem,
  type EntrySource,
  type FinBill,
  type FinCategory,
  type FinRule,
  type FinSettings,
  type Month,
} from '../../shared/finance';
import type { Db } from '../db';
import { bad, conflict, notFound } from '../http';
import type { CalcBillMonth, CalcEntry, CalcInstallment, CalcInvoice, FinanceData } from './calc';
import { loadGoals } from './goals';
import { normalize } from './import/text';

// Leitura e gravação dos dados do módulo financeiro. Toda consulta filtra por user_id:
// uma conta nunca enxerga os dados de outra.

/** Teto de qualquer valor digitado, em centavos (R$ 20 milhões): cabe com folga numa coluna INTEGER. */
export const MAX_CENTS = 2_000_000_000;

export function centsFrom(value: unknown, label: string, opts: { negative?: boolean } = {}): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw bad(`${label}: valor inválido.`);
  if (Math.abs(value) > MAX_CENTS) throw bad(`${label}: valor alto demais.`);
  if (value < 0 && !opts.negative) throw bad(`${label}: o valor não pode ser negativo.`);
  return value;
}

function dayFrom(value: unknown, label: string, max = 28): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw bad(`${label}: escolha um dia de 1 a ${max}.`);
  }
  return value;
}

// ---------- Configuração ----------

interface SettingsRow {
  start_date: string;
  opening_balance: number;
  opening_set: boolean;
  setup_done: boolean;
  closing_day: number;
  due_day: number;
  salary_day: number;
  everyday_estimate: number | null;
  project_id: string | null;
}

const SETTINGS_COLS =
  'start_date, opening_balance, opening_set, setup_done, closing_day, due_day, salary_day, everyday_estimate, project_id';

function toSettings(r: SettingsRow): FinSettings {
  return {
    startDate: r.start_date,
    openingBalance: r.opening_balance,
    openingSet: r.opening_set,
    setupDone: r.setup_done,
    closingDay: r.closing_day,
    dueDay: r.due_day,
    salaryDay: r.salary_day,
    everydayEstimate: r.everyday_estimate,
  };
}

/** Quem começa no fim do mês começa a contar no mês seguinte; senão, no mês atual. */
export function defaultStartDate(today: string): string {
  const month = monthOf(today);
  return `${Number(today.slice(8, 10)) >= 20 ? addMonths(month, 1) : month}-01`;
}

const DEFAULT_CATEGORIES: { name: string; kind: CategoryKind; system?: CategorySystem }[] = [
  { name: 'Alimentação', kind: 'despesa' },
  { name: 'Mercado', kind: 'despesa' },
  { name: 'Moradia', kind: 'despesa' },
  { name: 'Transporte', kind: 'despesa' },
  { name: 'Carro', kind: 'despesa' },
  { name: 'Saúde', kind: 'despesa' },
  { name: 'Educação', kind: 'despesa' },
  { name: 'Lazer', kind: 'despesa' },
  { name: 'Compras', kind: 'despesa' },
  { name: 'Assinaturas', kind: 'despesa' },
  { name: 'Viagem', kind: 'despesa' },
  { name: 'Tarifas e juros', kind: 'despesa' },
  { name: 'Outros gastos', kind: 'despesa' },
  { name: 'Salário', kind: 'receita', system: 'salario' },
  { name: 'Outras receitas', kind: 'receita' },
  { name: 'Pagamento de fatura', kind: 'transferencia', system: 'fatura' },
  { name: 'Aplicação automática', kind: 'transferencia', system: 'aplicacao' },
  { name: 'Transferências', kind: 'transferencia', system: 'transferencia' },
];

// Regras iniciais. O texto já está na forma normalizada (maiúsculas, sem acento).
// "^" no começo = o lançamento começa com o texto; sem nada = contém o texto.
const DEFAULT_RULES: { pattern: string; scope: '' | EntrySource; category: string }[] = [
  // O que não é gasto nem ganho: dinheiro mudando de lugar.
  { pattern: '^PAGTO CARTAO CREDITO', scope: 'conta', category: 'Pagamento de fatura' },
  { pattern: '^PAGAMENTO CARTAO CREDITO', scope: 'conta', category: 'Pagamento de fatura' },
  { pattern: '^PGTO', scope: 'cartao', category: 'Pagamento de fatura' },
  { pattern: '^BB RENDE FACIL', scope: 'conta', category: 'Aplicação automática' },
  // Pix pago com o cartão: o valor entra na conta e sai em seguida; o gasto é o Pix enviado.
  { pattern: '^PAGAMENTO PIX CARTAO CRED', scope: 'conta', category: 'Transferências' },
  { pattern: '^PIX -', scope: 'cartao', category: 'Transferências' },
  { pattern: 'POUPANCA', scope: 'conta', category: 'Transferências' },
  // Custos do banco.
  { pattern: 'IOF', scope: '', category: 'Tarifas e juros' },
  { pattern: 'I.O.F', scope: '', category: 'Tarifas e juros' },
  { pattern: 'JUROS', scope: '', category: 'Tarifas e juros' },
  { pattern: 'ENCARGOS', scope: '', category: 'Tarifas e juros' },
  { pattern: 'TARIFA', scope: '', category: 'Tarifas e juros' },
  { pattern: 'ANUIDADE', scope: 'cartao', category: 'Tarifas e juros' },
  { pattern: 'DESC AUTOMATICO ANUD', scope: 'cartao', category: 'Tarifas e juros' },
  // Nomes comuns.
  { pattern: 'IFOOD', scope: '', category: 'Alimentação' },
  { pattern: '^IFD ', scope: 'cartao', category: 'Alimentação' },
  { pattern: 'UBER', scope: '', category: 'Transporte' },
  { pattern: '99APP', scope: '', category: 'Transporte' },
  { pattern: 'SPOTIFY', scope: '', category: 'Assinaturas' },
  { pattern: 'NETFLIX', scope: '', category: 'Assinaturas' },
  { pattern: 'GOOGLE', scope: 'cartao', category: 'Assinaturas' },
  { pattern: 'DROGA', scope: '', category: 'Saúde' },
  { pattern: '^DROG ', scope: 'cartao', category: 'Saúde' },
  { pattern: 'SUPERMERC', scope: '', category: 'Mercado' },
  { pattern: 'ATACAD', scope: '', category: 'Mercado' },
  { pattern: 'CARREFOUR', scope: '', category: 'Mercado' },
  { pattern: 'PAO DE ACUCAR', scope: '', category: 'Mercado' },
  { pattern: '^POSTO ', scope: '', category: 'Carro' },
  { pattern: 'SEMPARAR', scope: '', category: 'Carro' },
];

// Seções em que o banco agrupa a fatura. Servem de palpite quando nenhuma regra se aplica.
const SECTION_HINTS: Record<string, string> = {
  RESTAURANTES: 'Alimentação',
  SUPERMERCADOS: 'Mercado',
  TRANSPORTE: 'Transporte',
  'POSTOS DE COMBUSTIVEL': 'Carro',
  SAUDE: 'Saúde',
  EDUCACAO: 'Educação',
  LAZER: 'Lazer',
  VESTUARIO: 'Compras',
  VIAGENS: 'Viagem',
  'AGENCIAS DE VIAGENS': 'Viagem',
  'ALUGUEL DE CARROS': 'Viagem',
  'CIAS AEREAS': 'Viagem',
  HOTEIS: 'Viagem',
  ENCARGOS: 'Tarifas e juros',
};

/** Configuração da pessoa; cria a configuração, as categorias e as regras iniciais no primeiro uso. */
export async function ensureSetup(db: Db, userId: string, today: string): Promise<FinSettings> {
  const existing = await db.query<SettingsRow>(`SELECT ${SETTINGS_COLS} FROM fin_settings WHERE user_id = $1`, [
    userId,
  ]);
  if (existing[0]) return toSettings(existing[0]);

  const created = await db.query<SettingsRow>(
    `INSERT INTO fin_settings (user_id, start_date) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING ${SETTINGS_COLS}`,
    [userId, defaultStartDate(today)],
  );
  const ids = new Map<string, string>();
  for (const [position, c] of DEFAULT_CATEGORIES.entries()) {
    const id = randomUUID();
    const rows = await db.query<{ id: string }>(
      `INSERT INTO fin_categories (id, user_id, name, kind, system, position)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [id, userId, c.name, c.kind, c.system ?? null, position],
    );
    ids.set(c.name, rows[0].id);
  }
  for (const rule of DEFAULT_RULES) {
    await db.query(
      `INSERT INTO fin_rules (id, user_id, pattern, scope, category_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, pattern, scope) DO NOTHING`,
      [randomUUID(), userId, rule.pattern, rule.scope, ids.get(rule.category)],
    );
  }
  return toSettings(created[0]);
}

export async function getSettings(db: Db, userId: string): Promise<(FinSettings & { projectId: string | null }) | null> {
  const rows = await db.query<SettingsRow>(`SELECT ${SETTINGS_COLS} FROM fin_settings WHERE user_id = $1`, [userId]);
  return rows[0] ? { ...toSettings(rows[0]), projectId: rows[0].project_id } : null;
}

export async function updateSettings(
  db: Db,
  userId: string,
  body: Record<string, unknown>,
  today: string,
): Promise<FinSettings> {
  const current = await ensureSetup(db, userId, today);
  const next = { ...current };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('startDate')) {
    if (!isValidDate(body.startDate)) throw bad('Dia de início inválido.');
    // A pessoa escolhe o dia de corte que quiser, dentro de um limite que mantém as contas leves.
    if (body.startDate !== current.startDate) {
      const { min, max } = startDateLimits(today);
      if (body.startDate < min || body.startDate > max) {
        throw bad(`Escolha um dia de início entre ${dayMonth(min)}/${min.slice(0, 4)} e ${dayMonth(max)}/${max.slice(0, 4)}.`);
      }
    }
    next.startDate = body.startDate;
  }
  if (has('setupDone')) {
    if (typeof body.setupDone !== 'boolean') throw bad('Opção inválida.');
    next.setupDone = body.setupDone;
  }
  if (has('openingBalance')) {
    next.openingBalance = centsFrom(body.openingBalance, 'Saldo inicial', { negative: true });
    next.openingSet = true;
  }
  if (has('closingDay')) next.closingDay = dayFrom(body.closingDay, 'Fechamento da fatura');
  if (has('dueDay')) next.dueDay = dayFrom(body.dueDay, 'Vencimento da fatura');
  if (has('salaryDay')) next.salaryDay = dayFrom(body.salaryDay, 'Dia do salário');
  if (has('everydayEstimate')) {
    next.everydayEstimate =
      body.everydayEstimate === null ? null : centsFrom(body.everydayEstimate, 'Gasto do dia a dia');
  }

  const rows = await db.query<SettingsRow>(
    `UPDATE fin_settings
        SET start_date = $2, opening_balance = $3, opening_set = $4, closing_day = $5, due_day = $6,
            salary_day = $7, everyday_estimate = $8, setup_done = $9
      WHERE user_id = $1
      RETURNING ${SETTINGS_COLS}`,
    [
      userId,
      next.startDate,
      next.openingBalance,
      next.openingSet,
      next.closingDay,
      next.dueDay,
      next.salaryDay,
      next.everydayEstimate,
      next.setupDone,
    ],
  );
  return toSettings(rows[0]);
}

// ---------- Categorias ----------

interface CategoryRow {
  id: string;
  name: string;
  kind: CategoryKind;
  system: CategorySystem | null;
  position: number;
  archived: boolean;
}

const CATEGORY_COLS = 'id, name, kind, system, position, archived';
const KINDS: CategoryKind[] = ['despesa', 'receita', 'transferencia'];

export async function listCategories(db: Db, userId: string): Promise<FinCategory[]> {
  return db.query<CategoryRow>(
    `SELECT ${CATEGORY_COLS} FROM fin_categories WHERE user_id = $1 ORDER BY position, lower(name)`,
    [userId],
  );
}

function categoryName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw bad('Dê um nome à categoria.');
  const name = value.trim();
  if (name.length > 40) throw bad('O nome da categoria pode ter no máximo 40 caracteres.');
  return name;
}

async function assertCategoryNameFree(db: Db, userId: string, name: string, exceptId: string | null) {
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM fin_categories WHERE user_id = $1 AND lower(name) = lower($2)',
    [userId, name],
  );
  if (rows.some((r) => r.id !== exceptId)) throw conflict(`Já existe uma categoria chamada "${name}".`);
}

export async function createCategory(db: Db, userId: string, body: Record<string, unknown>): Promise<FinCategory> {
  const name = categoryName(body.name);
  const kind = body.kind as CategoryKind;
  if (!KINDS.includes(kind)) throw bad('Escolha o tipo da categoria.');
  await assertCategoryNameFree(db, userId, name, null);
  const rows = await db.query<CategoryRow>(
    `INSERT INTO fin_categories (id, user_id, name, kind, position)
     VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), -1) + 1 FROM fin_categories WHERE user_id = $2))
     RETURNING ${CATEGORY_COLS}`,
    [randomUUID(), userId, name, kind],
  );
  return rows[0];
}

export async function updateCategory(
  db: Db,
  userId: string,
  id: string,
  body: Record<string, unknown>,
): Promise<FinCategory> {
  const existing = await db.query<CategoryRow>(
    `SELECT ${CATEGORY_COLS} FROM fin_categories WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  if (!existing[0]) throw notFound('Essa categoria não existe mais.');
  const next = { ...existing[0] };
  if (Object.prototype.hasOwnProperty.call(body, 'name')) next.name = categoryName(body.name);
  if (Object.prototype.hasOwnProperty.call(body, 'archived')) {
    if (typeof body.archived !== 'boolean') throw bad('Opção inválida.');
    // As categorias com papel fixo (salário, pagamento de fatura) não podem sumir.
    if (body.archived && next.system) throw bad('Esta categoria é usada pelo sistema e não pode ser arquivada.');
    next.archived = body.archived;
  }
  await assertCategoryNameFree(db, userId, next.name, id);
  const rows = await db.query<CategoryRow>(
    `UPDATE fin_categories SET name = $3, archived = $4 WHERE id = $1 AND user_id = $2 RETURNING ${CATEGORY_COLS}`,
    [id, userId, next.name, next.archived],
  );
  return rows[0];
}

export async function assertCategory(db: Db, userId: string, id: unknown): Promise<string> {
  if (typeof id !== 'string') throw bad('Categoria inválida.');
  const rows = await db.query('SELECT 1 FROM fin_categories WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!rows.length) throw bad('Essa categoria não existe mais.');
  return id;
}

// ---------- Regras de categoria ----------

interface RuleRow {
  id: string;
  pattern: string;
  scope: '' | EntrySource;
  category_id: string;
  learned: boolean;
}

export interface Categorizer {
  rules: RuleRow[];
  /** Nome da categoria (normalizado) -> id, para os palpites pela seção do banco. */
  byName: Map<string, string>;
}

export async function loadCategorizer(db: Db, userId: string): Promise<Categorizer> {
  const [rules, categories] = await Promise.all([
    db.query<RuleRow>('SELECT id, pattern, scope, category_id, learned FROM fin_rules WHERE user_id = $1', [userId]),
    listCategories(db, userId),
  ]);
  return { rules, byName: new Map(categories.map((c) => [normalize(c.name), c.id])) };
}

/**
 * Força de uma regra: a que a pessoa ensinou vale mais que a inicial; depois, texto exato vale
 * mais que "começa com", que vale mais que "contém"; por fim, o texto mais comprido.
 */
function ruleScore(rule: RuleRow): number {
  const shape = rule.pattern.startsWith('=') ? 3 : rule.pattern.startsWith('^') ? 2 : 1;
  return (rule.learned ? 100_000 : 0) + shape * 1000 + rule.pattern.length;
}

function ruleMatches(rule: RuleRow, key: string, source: EntrySource): boolean {
  if (rule.scope && rule.scope !== source) return false;
  const text = rule.pattern.replace(/^[=^]/, '');
  if (!text) return false;
  if (rule.pattern.startsWith('=')) return key === text;
  if (rule.pattern.startsWith('^')) return key.startsWith(text);
  // "Contém" só vale no começo de uma palavra: "IOF" não pode casar com "BIOFARMA".
  for (let at = key.indexOf(text); at >= 0; at = key.indexOf(text, at + 1)) {
    if (at === 0 || !/[A-Z0-9]/.test(key[at - 1])) return true;
  }
  return false;
}

/** Categoria de um lançamento pelas regras; sem regra, pelo palpite da seção do banco. */
export function categorize(ctx: Categorizer, key: string, source: EntrySource, section = ''): string | null {
  let best: RuleRow | null = null;
  for (const rule of ctx.rules) {
    if (ruleMatches(rule, key, source) && (!best || ruleScore(rule) > ruleScore(best))) best = rule;
  }
  if (best) return best.category_id;
  const hint = SECTION_HINTS[normalize(section)];
  return hint ? (ctx.byName.get(normalize(hint)) ?? null) : null;
}

export async function listRules(db: Db, userId: string): Promise<FinRule[]> {
  const rows = await db.query<RuleRow>(
    'SELECT id, pattern, scope, category_id, learned FROM fin_rules WHERE user_id = $1 ORDER BY learned DESC, pattern',
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    pattern: r.pattern,
    scope: r.scope || null,
    categoryId: r.category_id,
    learned: r.learned,
  }));
}

export async function deleteRule(db: Db, userId: string, id: string): Promise<void> {
  const rows = await db.query('DELETE FROM fin_rules WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (!rows.length) throw notFound('Essa regra não existe mais.');
}

/** Guarda o que a pessoa ensinou: lançamentos com este texto exato passam a ter esta categoria. */
export async function learnRule(
  db: Db,
  userId: string,
  key: string,
  source: EntrySource,
  categoryId: string,
): Promise<void> {
  if (!key) return;
  await db.query(
    `INSERT INTO fin_rules (id, user_id, pattern, scope, category_id, learned)
     VALUES ($1, $2, $3, $4, $5, TRUE)
     ON CONFLICT (user_id, pattern, scope) DO UPDATE SET category_id = EXCLUDED.category_id, learned = TRUE`,
    [randomUUID(), userId, `=${key}`, source, categoryId],
  );
}

// ---------- Salário previsto ----------

export async function setSalaryForecast(db: Db, userId: string, month: unknown, forecast: unknown): Promise<void> {
  if (!isValidMonth(month)) throw bad('Mês inválido.');
  if (forecast === null) {
    await db.query('DELETE FROM fin_salaries WHERE user_id = $1 AND month = $2', [userId, month]);
    return;
  }
  const value = centsFrom(forecast, 'Salário previsto');
  await db.query(
    `INSERT INTO fin_salaries (user_id, month, forecast) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, month) DO UPDATE SET forecast = EXCLUDED.forecast`,
    [userId, month, value],
  );
}

// ---------- Contas a pagar (leitura) ----------

interface BillRow {
  id: string;
  name: string;
  kind: FinBill['kind'];
  amount: number;
  due_day: number;
  due_month: number | null;
  first_month: Month;
  last_month: Month | null;
  pay_with: FinBill['payWith'];
  pattern: string;
  category_id: string | null;
  active: boolean;
}

export const BILL_COLS =
  'id, name, kind, amount, due_day, due_month, first_month, last_month, pay_with, pattern, category_id, active';

export function toBill(r: BillRow): FinBill {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    amount: r.amount,
    dueDay: r.due_day,
    dueMonth: r.due_month,
    firstMonth: r.first_month,
    lastMonth: r.last_month,
    payWith: r.pay_with,
    pattern: r.pattern,
    categoryId: r.category_id,
    active: r.active,
  };
}

export async function listBills(db: Db, userId: string): Promise<FinBill[]> {
  const rows = await db.query<BillRow>(
    `SELECT ${BILL_COLS} FROM fin_bills WHERE user_id = $1 ORDER BY active DESC, due_day, lower(name)`,
    [userId],
  );
  return rows.map(toBill);
}

/** Meses em que a conta existe, dentro de um intervalo. A conta anual só existe no mês dela. */
export function billMonthsIn(bill: FinBill, from: Month, until: Month): Month[] {
  const first = bill.firstMonth > from ? bill.firstMonth : from;
  const last = bill.lastMonth && bill.lastMonth < until ? bill.lastMonth : until;
  const months: Month[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) {
    if (bill.kind === 'anual' && Number(m.slice(5, 7)) !== bill.dueMonth) continue;
    months.push(m);
  }
  return months;
}

/** Cria as linhas "conta do mês" que ainda faltam, do início até o horizonte. */
export async function ensureBillMonths(db: Db, userId: string, startMonth: Month, until: Month): Promise<void> {
  const bills = (await listBills(db, userId)).filter((b) => b.active);
  if (!bills.length) return;
  const existing = await db.query<{ bill_id: string; month: Month }>(
    'SELECT bill_id, month FROM fin_bill_months WHERE user_id = $1',
    [userId],
  );
  const have = new Set(existing.map((r) => `${r.bill_id}|${r.month}`));
  for (const bill of bills) {
    for (const month of billMonthsIn(bill, startMonth, until)) {
      if (have.has(`${bill.id}|${month}`)) continue;
      await db.query(
        `INSERT INTO fin_bill_months (id, user_id, bill_id, month, due_date)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (bill_id, month) DO NOTHING`,
        [randomUUID(), userId, bill.id, month, dateIn(month, bill.dueDay)],
      );
    }
  }
}

// ---------- Tudo de uma vez, para os cálculos ----------

interface EntryRow {
  id: string;
  source: EntrySource;
  date: string;
  posted_on: string | null;
  invoice_month: Month | null;
  match_key: string;
  amount: number;
  category_id: string | null;
  installment_id: string | null;
  parcel: number | null;
  bill_month_id: string | null;
  invoice_paid: Month | null;
  manual: boolean;
}

/** Carrega os dados financeiros da pessoa. Nulo se ela ainda não abriu o módulo. */
export async function loadData(db: Db, userId: string): Promise<FinanceData | null> {
  const settings = await getSettings(db, userId);
  if (!settings) return null;
  const [categories, entries, installments, bills, billMonths, invoices, salaries, imports, saved] = await Promise.all([
    listCategories(db, userId),
    db.query<EntryRow>(
      `SELECT id, source, date, posted_on, invoice_month, match_key, amount, category_id, installment_id,
              parcel, bill_month_id, invoice_paid, manual
         FROM fin_entries WHERE user_id = $1`,
      [userId],
    ),
    db.query<{
      id: string;
      description: string;
      purchase_date: string;
      parcels: number;
      parcel_amount: number;
      first_invoice: Month;
      category_id: string | null;
    }>(
      `SELECT id, description, purchase_date, parcels, parcel_amount, first_invoice, category_id
         FROM fin_installments WHERE user_id = $1`,
      [userId],
    ),
    listBills(db, userId),
    db.query<{
      id: string;
      bill_id: string;
      month: Month;
      due_date: string;
      amount: number | null;
      paid_manual: boolean;
      skipped: boolean;
      task_done: boolean | null;
    }>(
      `SELECT bm.id, bm.bill_id, bm.month, bm.due_date, bm.amount, bm.paid_manual, bm.skipped, t.done AS task_done
         FROM fin_bill_months bm LEFT JOIN tasks t ON t.id = bm.task_id
        WHERE bm.user_id = $1`,
      [userId],
    ),
    db.query<{
      month: Month;
      due_date: string;
      closed: boolean;
      stated_total: number | null;
      paid_manual: boolean;
      task_done: boolean | null;
    }>(
      `SELECT i.month, i.due_date, i.closed, i.stated_total, i.paid_manual, t.done AS task_done
         FROM fin_invoices i LEFT JOIN tasks t ON t.id = i.task_id
        WHERE i.user_id = $1`,
      [userId],
    ),
    db.query<{ month: Month; forecast: number }>('SELECT month, forecast FROM fin_salaries WHERE user_id = $1', [
      userId,
    ]),
    db.query<{ known_until: string | null }>(
      `SELECT max(known_until) AS known_until FROM fin_imports WHERE user_id = $1 AND kind = 'fatura'`,
      [userId],
    ),
    loadGoals(db, userId),
  ]);

  return {
    settings,
    categories,
    entries: entries.map(
      (r): CalcEntry => ({
        id: r.id,
        source: r.source,
        date: r.date,
        postedOn: r.posted_on,
        invoiceMonth: r.invoice_month,
        matchKey: r.match_key,
        amount: r.amount,
        categoryId: r.category_id,
        installmentId: r.installment_id,
        parcel: r.parcel,
        billMonthId: r.bill_month_id,
        invoicePaid: r.invoice_paid,
        manual: r.manual,
      }),
    ),
    installments: installments.map(
      (r): CalcInstallment => ({
        id: r.id,
        description: r.description,
        purchaseDate: r.purchase_date,
        parcels: r.parcels,
        parcelAmount: r.parcel_amount,
        firstInvoice: r.first_invoice,
        categoryId: r.category_id,
      }),
    ),
    bills,
    billMonths: billMonths.map(
      (r): CalcBillMonth => ({
        id: r.id,
        billId: r.bill_id,
        month: r.month,
        dueDate: r.due_date,
        amount: r.amount,
        paidManual: r.paid_manual,
        skipped: r.skipped,
        taskDone: Boolean(r.task_done),
      }),
    ),
    invoices: invoices.map(
      (r): CalcInvoice => ({
        month: r.month,
        dueDate: r.due_date,
        closed: r.closed,
        statedTotal: r.stated_total,
        paidManual: r.paid_manual,
        taskDone: Boolean(r.task_done),
      }),
    ),
    salaries: new Map(salaries.map((r) => [r.month, r.forecast])),
    cardKnownUntil: imports[0]?.known_until ?? null,
    goals: saved.goals,
    goalMoves: saved.moves,
  };
}
