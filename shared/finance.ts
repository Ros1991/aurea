// Tipos e contas de calendário do módulo financeiro, usados pelo servidor e pelo site.
// Todo valor em dinheiro é um número inteiro de centavos. Negativo é saída, positivo é entrada.

/** Mês no formato AAAA-MM. */
export type Month = string;

export type CategoryKind = 'despesa' | 'receita' | 'transferencia';

/** Papel fixo de algumas categorias: é por ele que o sistema reconhece salário e pagamento de fatura. */
export type CategorySystem = 'salario' | 'fatura' | 'aplicacao' | 'transferencia';

export interface FinCategory {
  id: string;
  name: string;
  kind: CategoryKind;
  system: CategorySystem | null;
  archived: boolean;
  position: number;
}

export type EntrySource = 'conta' | 'cartao';

export interface FinEntry {
  id: string;
  source: EntrySource;
  /** Dia da compra. Numa parcela, o mesmo dia no mês em que ela conta. */
  date: string;
  /** Conta: dia em que entrou no extrato. */
  postedOn: string | null;
  /** Cartão: mês de vencimento da fatura em que veio. */
  invoiceMonth: Month | null;
  description: string;
  amount: number;
  categoryId: string | null;
  /** A categoria foi escolhida pela pessoa (e não por uma regra). */
  categoryManual: boolean;
  installmentId: string | null;
  parcel: number | null;
  /** Total de parcelas da compra, quando é parcela. */
  parcelOf: number | null;
  /** Conta a pagar que este lançamento quitou. */
  billMonthId: string | null;
  billName: string | null;
  /** Anotado à mão (pela tela ou pela conversa), antes de aparecer num arquivo do banco. */
  manual: boolean;
}

export type BillKind = 'fixa' | 'variavel' | 'anual';
export type PayWith = 'conta' | 'cartao';

export interface FinBill {
  id: string;
  name: string;
  kind: BillKind;
  /** Valor de cada mês. Na conta variável, é o palpite inicial até existir histórico. */
  amount: number;
  dueDay: number;
  /** Só na conta anual: mês em que vence (1 a 12). */
  dueMonth: number | null;
  firstMonth: Month;
  /** Último mês em que a conta existe; nulo quando não tem fim. */
  lastMonth: Month | null;
  payWith: PayWith;
  /** Trecho do texto do extrato ou da fatura que identifica o pagamento. */
  pattern: string;
  categoryId: string | null;
  active: boolean;
}

export interface BillInput {
  name: string;
  kind: BillKind;
  amount: number;
  dueDay: number;
  dueMonth?: number | null;
  firstMonth?: Month;
  /** Quantas parcelas faltam, contando a do primeiro mês. Vazio = sem fim. */
  remaining?: number | null;
  payWith?: PayWith;
  pattern?: string;
  categoryId?: string | null;
  active?: boolean;
}

/** Uma conta a pagar num mês específico. */
export interface BillMonthView {
  id: string;
  billId: string;
  name: string;
  kind: BillKind;
  payWith: PayWith;
  month: Month;
  dueDate: string;
  amount: number;
  /** O valor é uma estimativa (média dos meses anteriores ou palpite inicial). */
  estimated: boolean;
  paid: boolean;
  paidOn: string | null;
  /** Como o sistema soube do pagamento. */
  paidBy: 'extrato' | 'fatura' | 'manual' | null;
  skipped: boolean;
}

export interface FinSettings {
  /** Dia em que o controle começa. Nada antes dele entra nos gráficos. */
  startDate: string;
  /** Saldo da conta no começo desse dia (somando o que estiver em aplicação automática). */
  openingBalance: number;
  openingSet: boolean;
  /** A pessoa já passou pelo começo guiado. Antes disso, o módulo não manda aviso nenhum. */
  setupDone: boolean;
  closingDay: number;
  dueDay: number;
  salaryDay: number;
  /** Gasto do dia a dia por mês, informado pela pessoa. Nulo = média calculada. */
  everydayEstimate: number | null;
}

export interface SalaryView {
  /** Mês a que o salário se refere (ele cai no mês seguinte). */
  month: Month;
  amount: number;
  /** O depósito já apareceu no extrato. */
  real: boolean;
  /** Previsão digitada para este mês; nulo quando o valor veio do mês anterior. */
  forecast: number | null;
  payDate: string;
}

export interface MonthSummary {
  month: Month;
  state: 'passado' | 'atual' | 'futuro';
  /**
   * Preenchido só no mês do início, quando o controle não começa no dia 1º: os gastos e as contas
   * do mês contam a partir deste dia.
   */
  partialFrom: string | null;
  salary: SalaryView;
  otherIncome: number;
  income: number;
  bills: BillMonthView[];
  billsTotal: number;
  /** Parcelas que contam neste mês (compras novas e antigas). */
  parcels: number;
  /** Gasto à vista: tudo o que não é parcela nem conta cadastrada. */
  spot: number;
  /** Ganho menos contas e parcelas: o que sobra para o dia a dia. */
  budget: number;
  /**
   * Guardar para metas e reserva: no mês atual e nos próximos, o planejado (ou o que já foi guardado,
   * se for mais); nos meses passados, o que foi guardado de fato. Retirada entra com sinal contrário.
   */
  saving: number;
  /** Livre para gastar: budget menos o que já foi gasto à vista. */
  free: number;
  daysLeft: number;
  perDay: number | null;
  /** Valor cheio das compras parceladas feitas no mês. */
  newInstallments: number;
  spending: number;
  result: number;
  debtStart: number;
  debtEnd: number;
  /** Lançamentos do mês sem categoria. */
  uncategorized: number;
  byCategory: { categoryId: string | null; name: string; amount: number }[];
}

export interface MonthPoint {
  month: Month;
  income: number;
  spending: number;
  result: number;
  free: number;
  debtEnd: number;
  /** O mês ainda depende de previsão (salário não caiu ou o mês não acabou). */
  open: boolean;
}

export interface InstallmentView {
  id: string;
  description: string;
  purchaseDate: string;
  parcels: number;
  parcelAmount: number;
  total: number;
  /** Parcelas que ainda vão contar depois do mês atual. */
  remaining: number;
  remainingAmount: number;
  lastMonth: Month;
  /** Comprada antes do início: entra só como dívida inicial. */
  beforeStart: boolean;
}

export type CashEventKind = 'salario' | 'conta' | 'fatura';

export interface CashEvent {
  date: string;
  kind: CashEventKind;
  label: string;
  amount: number;
  /** Estava previsto para antes de hoje e ainda não apareceu no extrato. */
  late: boolean;
  /** Parte do valor é estimativa. */
  estimated: boolean;
}

export interface InvoiceView {
  month: Month;
  dueDate: string;
  closingDate: string;
  closed: boolean;
  /** Valor a pagar: o informado na fatura fechada, ou a soma do que já se sabe. */
  total: number;
  known: number;
  futureParcels: number;
  cardBills: number;
  everyday: number;
  paid: boolean;
  paidOn: string | null;
}

export interface CashView {
  /** Saldo calculado: saldo inicial mais tudo o que passou pelo extrato importado. */
  balance: number;
  /** Último dia coberto por extrato importado; nulo quando ainda não há extrato depois do início. */
  balanceAsOf: string | null;
  from: string;
  to: string;
  points: { date: string; balance: number }[];
  events: CashEvent[];
  invoices: InvoiceView[];
  lowest: { date: string; balance: number };
  /** Primeiro dia em que o saldo projetado fica abaixo de zero. */
  negativeOn: string | null;
  everyday: { card: number; account: number; monthly: number; auto: boolean; months: number };
}

export interface FinSummary {
  today: string;
  settings: FinSettings;
  month: MonthSummary;
  series: MonthPoint[];
  debt: {
    now: number;
    atStart: number;
    schedule: { month: Month; amount: number }[];
    plans: InstallmentView[];
  };
  cash: CashView;
  salaries: SalaryView[];
  pending: {
    uncategorized: number;
    /** Sem categoria de antes do dia de início: não entram nas contas, mas classificá-los ensina as regras. */
    uncategorizedBefore: number;
    lastImportAt: string | null;
    daysSinceImport: number | null;
    hasData: boolean;
  };
  goals: GoalsView;
  /** O mês atual e os próximos, pelo que já se sabe: quanto sobra para o dia a dia em cada um. */
  outlook: OutlookMonth[];
}

// ---------- Metas e reserva ----------

export type GoalKind = 'reserva' | 'meta';

export interface GoalView {
  id: string;
  kind: GoalKind;
  name: string;
  /** Valor a alcançar. Na reserva medida em meses, é calculado pelo custo de um mês. */
  target: number;
  /** Só na reserva: quantos meses de custo ela deve cobrir; nulo quando o alvo é um valor fixo. */
  months: number | null;
  /** Só na meta: mês em que a pessoa quer chegar lá. */
  targetMonth: Month | null;
  /** Quanto a pessoa decidiu guardar por mês. Zero = sem plano mensal. */
  monthly: number;
  saved: number;
  missing: number;
  /** De 0 a 100. */
  percent: number;
  /** Guardado neste mês (depósitos menos retiradas). */
  savedThisMonth: number;
  /** Meta com data: quanto guardar por mês, a partir deste, para chegar a tempo. */
  suggested: number | null;
  /** Mês em que o alvo é alcançado no ritmo do plano mensal; nulo sem plano ou sem alvo. */
  reachMonth: Month | null;
  done: boolean;
  archived: boolean;
}

export interface GoalMove {
  id: string;
  goalId: string;
  date: string;
  /** Positivo = guardou; negativo = retirou. */
  amount: number;
  note: string;
  /** O que já estava guardado quando a meta foi criada: não conta como depósito do mês. */
  opening: boolean;
}

export interface GoalsView {
  goals: GoalView[];
  /** Custo de um mês (contas, parcelas e dia a dia): a base da reserva medida em meses. */
  monthlyCost: number;
  /** Quantos meses fechados entraram nessa média; zero = estimativa pelo mês atual. */
  monthlyCostMonths: number;
  totalSaved: number;
}

export interface GoalInput {
  kind: GoalKind;
  name: string;
  target?: number;
  months?: number | null;
  targetMonth?: Month | null;
  monthly?: number;
  /** Só ao criar: quanto já está guardado. */
  saved?: number;
  archived?: boolean;
}

// ---------- Relatório por categoria ----------

export interface CategoryReportRow {
  /** Identifica a linha: o id da categoria, vazio para "sem categoria" ou "conta:<id>" para uma conta sem categoria. */
  key: string;
  categoryId: string | null;
  name: string;
  /** Gasto da categoria no mês, pela data da compra (compra parcelada entra inteira). */
  amount: number;
  /** Parte do gasto do mês, de 0 a 100. */
  share: number;
  /** Média dos meses anteriores mostrados (até três); nulo sem histórico. */
  average: number | null;
  /** Um valor por mês do histórico, na mesma ordem de `months`. */
  history: number[];
  spot: number;
  installments: number;
  bills: number;
}

export interface CategoryReport {
  month: Month;
  /** Meses do histórico, do mais antigo até o mês mostrado (no máximo seis). */
  months: Month[];
  total: number;
  totals: number[];
  income: number;
  rows: CategoryReportRow[];
}

// ---------- Próximos meses e simulação de compra ----------

export interface OutlookMonth {
  month: Month;
  income: number;
  bills: number;
  parcels: number;
  saving: number;
  /** O que sobra para o dia a dia depois de contas, parcelas e do que vai ser guardado. */
  budget: number;
  /** Gasto já feito no dia a dia (só no mês atual). */
  spot: number;
  free: number;
}

export interface NoteInput {
  /** Dia da compra. */
  date: string;
  description: string;
  /** Centavos, sempre positivo. */
  amount: number;
  kind?: 'gasto' | 'receita';
  source?: EntrySource;
  /** Compra parcelada no cartão: em quantas vezes. */
  parcels?: number;
  categoryId?: string | null;
}

export interface FinRule {
  id: string;
  pattern: string;
  scope: EntrySource | null;
  categoryId: string;
  learned: boolean;
}

export type ImportKind = 'fatura' | 'extrato';

export interface ImportPreview {
  kind: ImportKind;
  format: string;
  /** Quantos lançamentos o arquivo traz. */
  lines: number;
  /** Quantos deles ainda não estão guardados. */
  fresh: number;
  from: string | null;
  to: string | null;
  /** Soma dos lançamentos (fatura: total a pagar informado no arquivo). */
  total: number | null;
  /** Fatura: mês de vencimento. Na fatura aberta é um palpite que a pessoa confirma. */
  invoiceMonth: Month | null;
  invoiceClosed: boolean;
  /** A soma dos lançamentos lidos bate com o total impresso no arquivo. */
  totalsMatch: boolean | null;
  warnings: string[];
}

export interface ImportResult {
  id: string;
  kind: ImportKind;
  added: number;
  duplicates: number;
  /** Lançamentos da fatura aberta que não vieram na fechada e foram retirados. */
  replaced: number;
  uncategorized: number;
  billsPaid: number;
  salaryFound: number;
  invoiceMonth: Month | null;
  closingBalance: { date: string; amount: number } | null;
  /** Anotações feitas à mão que o arquivo confirmou (o lançamento do banco ficou no lugar). */
  notesMatched: number;
  /** Anotações do período do arquivo que não apareceram nele e foram retiradas. */
  notesDropped: number;
}

export interface ImportRecord {
  id: string;
  kind: ImportKind;
  format: string;
  fileName: string;
  added: number;
  duplicates: number;
  createdAt: string;
}

// ---------- Calendário ----------

const pad = (n: number) => String(n).padStart(2, '0');

export function isValidMonth(v: unknown): v is Month {
  return typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

export function monthOf(date: string): Month {
  return date.slice(0, 7);
}

export function addMonths(month: Month, n: number): Month {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/** Quantos meses de `a` até `b` (positivo quando `b` vem depois). */
export function monthsBetween(a: Month, b: Month): number {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

export function daysInMonth(month: Month): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Dia dentro do mês; um dia que não existe (31 em fevereiro) vira o último dia do mês. */
export function dateIn(month: Month, day: number): string {
  return `${month}-${pad(Math.min(Math.max(day, 1), daysInMonth(month)))}`;
}

/** A mesma data alguns meses depois (ou antes), respeitando o tamanho de cada mês. */
export function shiftMonths(date: string, n: number): string {
  return dateIn(addMonths(monthOf(date), n), Number(date.slice(8, 10)));
}

/** Até onde o dia de início pode ir: dois anos para trás e um ano para a frente. */
export function startDateLimits(today: string): { min: string; max: string } {
  return { min: shiftMonths(today, -24), max: shiftMonths(today, 12) };
}

function toUtc(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Dias de `a` até `b` (positivo quando `b` vem depois). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

export function plusDays(date: string, n: number): string {
  return new Date(toUtc(date) + n * 86_400_000).toISOString().slice(0, 10);
}

const MONTH_NAMES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/** "janeiro". */
export function monthName(month: Month): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1];
}

/** "jan/27". */
export function monthShort(month: Month): string {
  return `${monthName(month).slice(0, 3)}/${month.slice(2, 4)}`;
}

/** "20/01". */
export function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

// ---------- Dinheiro ----------

/** "R$ 1.234,56" a partir de centavos. Usa espaço comum, para o texto caber em títulos e avisos. */
export function formatMoney(cents: number, opts: { sign?: boolean; symbol?: boolean } = {}): string {
  const abs = Math.abs(Math.round(cents));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sign = cents < 0 ? '-' : opts.sign && cents > 0 ? '+' : '';
  return `${sign}${opts.symbol === false ? '' : 'R$ '}${whole},${pad(abs % 100)}`;
}

/** Lê "1.234,56", "1234,56", "1234.56" ou "1234" e devolve centavos; nulo se não for um valor. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/R\$/gi, '').replace(/\s/g, '');
  if (!/^-?[\d.,]+$/.test(clean) || !/\d/.test(clean)) return null;
  // Com vírgula, ela é o separador de centavos e os pontos são de milhar. Sem vírgula, "1.234"
  // é milhar e "117.14" é o formato com ponto decimal que o banco usa em alguns arquivos.
  const normalized = clean.includes(',')
    ? clean.replace(/\./g, '').replace(',', '.')
    : /^-?\d{1,3}(\.\d{3})+$/.test(clean)
      ? clean.replace(/\./g, '')
      : clean;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}
