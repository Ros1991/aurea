import {
  addMonths,
  dateIn,
  daysBetween,
  daysInMonth,
  monthOf,
  monthsBetween,
  plusDays,
  shiftMonths,
  type BillMonthView,
  type CashEvent,
  type CashView,
  type CategoryKind,
  type CategoryReport,
  type CategoryReportRow,
  type CategorySystem,
  type EntrySource,
  type FinBill,
  type FinCategory,
  type FinSettings,
  type GoalKind,
  type GoalMove,
  type GoalsView,
  type GoalView,
  type InstallmentView,
  type InvoiceView,
  type Month,
  type MonthPoint,
  type MonthSummary,
  type OutlookMonth,
  type SalaryView,
} from '../../shared/finance';

// As contas do módulo financeiro. Tudo aqui é cálculo puro sobre os dados já carregados:
// não lê nem grava nada, o que deixa cada regra fácil de testar.
//
// Duas visões sobre os mesmos lançamentos:
//  - Resultado do mês (mês calendário): ganho do mês menos o que foi gasto nele. Compra parcelada
//    entra inteira no mês da compra.
//  - Caixa (datas reais): o dinheiro entra e sai da conta no dia em que entra e sai.
// O "livre" e a dívida parcelada ligam as duas: no livre, a compra parcelada pesa uma parcela por
// mês, a partir do mês da compra.

export interface CalcEntry {
  id: string;
  source: EntrySource;
  date: string;
  postedOn: string | null;
  invoiceMonth: Month | null;
  matchKey: string;
  amount: number;
  categoryId: string | null;
  installmentId: string | null;
  parcel: number | null;
  billMonthId: string | null;
  /** Conta: mês da fatura que este lançamento pagou. */
  invoicePaid: Month | null;
  /** Anotado à mão: ainda não veio num arquivo do banco. */
  manual?: boolean;
}

export interface CalcInstallment {
  id: string;
  description: string;
  purchaseDate: string;
  parcels: number;
  parcelAmount: number;
  /** Fatura em que veio (ou viria) a primeira parcela. */
  firstInvoice: Month;
  categoryId?: string | null;
}

export interface CalcGoal {
  id: string;
  kind: GoalKind;
  name: string;
  /** Valor a alcançar; na reserva medida em meses fica zero e o alvo é calculado. */
  target: number;
  months: number | null;
  targetMonth: Month | null;
  monthly: number;
  archived: boolean;
}

export type CalcGoalMove = GoalMove;

export interface CalcBillMonth {
  id: string;
  billId: string;
  month: Month;
  dueDate: string;
  /** Valor digitado para este mês; nulo = usa o da conta. */
  amount: number | null;
  paidManual: boolean;
  skipped: boolean;
  /** A tarefa da agenda ligada a esta conta foi marcada como feita. */
  taskDone: boolean;
}

export interface CalcInvoice {
  month: Month;
  dueDate: string;
  closed: boolean;
  statedTotal: number | null;
  paidManual: boolean;
  taskDone: boolean;
}

export interface FinanceData {
  settings: FinSettings;
  categories: FinCategory[];
  entries: CalcEntry[];
  installments: CalcInstallment[];
  bills: FinBill[];
  billMonths: CalcBillMonth[];
  invoices: CalcInvoice[];
  /** Previsões de salário digitadas, por mês de referência. */
  salaries: Map<Month, number>;
  /** Até que dia as faturas importadas cobrem as compras no cartão. */
  cardKnownUntil: string | null;
  goals?: CalcGoal[];
  goalMoves?: CalcGoalMove[];
}

interface Parcel {
  n: number;
  /** Mês em que a parcela conta no livre: o mês da compra para a primeira, e assim por diante. */
  month: Month;
  /** Fatura em que a parcela é cobrada. */
  invoiceMonth: Month;
  amount: number;
  /** A parcela já veio numa fatura importada. */
  imported: boolean;
}

/** Quantos meses de histórico entram na média do gasto do dia a dia. */
const EVERYDAY_MONTHS = 3;
/** Até quantos dias de atraso algo previsto ainda é esperado na projeção do caixa. */
const LATE_DAYS = 31;

const sumOf = <T>(list: T[], value: (item: T) => number) => list.reduce((total, item) => total + value(item), 0);

function group<T>(list: T[], key: (item: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    if (k === null) continue;
    const bucket = map.get(k);
    if (bucket) bucket.push(item);
    else map.set(k, [item]);
  }
  return map;
}

export function createCalc(data: FinanceData, today: string) {
  const { settings } = data;
  const startDate = settings.startDate;
  const startMonth = monthOf(startDate);
  const currentMonth = monthOf(today);

  const categoryById = new Map(data.categories.map((c) => [c.id, c]));
  const billById = new Map(data.bills.map((b) => [b.id, b]));

  const systemOf = (e: CalcEntry): CategorySystem | null =>
    (e.categoryId ? categoryById.get(e.categoryId)?.system : null) ?? null;

  /** Sem categoria, vale o sinal: no cartão é gasto (ou estorno); na conta, entrada é receita. */
  const natureOf = (e: CalcEntry): CategoryKind => {
    const category = e.categoryId ? categoryById.get(e.categoryId) : undefined;
    if (category) return category.kind;
    return e.source === 'conta' && e.amount > 0 ? 'receita' : 'despesa';
  };

  // ---------- Salário ----------

  // O salário que cai num mês é o do mês anterior.
  const salaryReal = new Map<Month, number>();
  for (const e of data.entries) {
    if (systemOf(e) !== 'salario') continue;
    const reference = addMonths(monthOf(e.date), -1);
    salaryReal.set(reference, (salaryReal.get(reference) ?? 0) + e.amount);
  }

  /** Sem previsão digitada para o mês, vale o último valor conhecido (real ou previsto). */
  function carriedSalary(month: Month): number {
    for (let i = 1; i <= 24; i++) {
      const previous = addMonths(month, -i);
      const real = salaryReal.get(previous);
      if (real !== undefined) return real;
      const forecast = data.salaries.get(previous);
      if (forecast !== undefined) return forecast;
    }
    return 0;
  }

  function salary(month: Month): SalaryView {
    const real = salaryReal.get(month);
    const forecast = data.salaries.get(month) ?? null;
    return {
      month,
      amount: real ?? forecast ?? carriedSalary(month),
      real: real !== undefined,
      forecast,
      payDate: dateIn(addMonths(month, 1), settings.salaryDay),
    };
  }

  // ---------- Compras parceladas ----------

  const parcelEntries = group(
    data.entries.filter((e) => e.installmentId && e.parcel),
    (e) => e.installmentId,
  );
  const parcelCache = new Map<string, Parcel[]>();

  function parcelsOf(plan: CalcInstallment): Parcel[] {
    const cached = parcelCache.get(plan.id);
    if (cached) return cached;
    const imported = new Map((parcelEntries.get(plan.id) ?? []).map((e) => [e.parcel as number, e]));
    const purchaseMonth = monthOf(plan.purchaseDate);
    const list: Parcel[] = [];
    for (let n = 1; n <= plan.parcels; n++) {
      const entry = imported.get(n);
      list.push({
        n,
        month: addMonths(purchaseMonth, n - 1),
        invoiceMonth: entry?.invoiceMonth ?? addMonths(plan.firstInvoice, n - 1),
        amount: entry ? -entry.amount : plan.parcelAmount,
        imported: Boolean(entry),
      });
    }
    parcelCache.set(plan.id, list);
    return list;
  }

  const planTotal = (plan: CalcInstallment) => sumOf(parcelsOf(plan), (p) => p.amount);

  /** Parcelas que contam no mês, de compras novas e antigas. */
  const parcelsIn = (month: Month) =>
    sumOf(data.installments, (plan) => sumOf(parcelsOf(plan).filter((p) => p.month === month), (p) => p.amount));

  /** Valor cheio das compras parceladas feitas no mês (só as feitas depois do início). */
  const newInstallments = (month: Month) =>
    sumOf(
      data.installments.filter((plan) => monthOf(plan.purchaseDate) === month && plan.purchaseDate >= startDate),
      planTotal,
    );

  /** Dívida parcelada no fim do mês: as parcelas que ainda vão contar nos meses seguintes. */
  const debtAfter = (month: Month) =>
    sumOf(
      data.installments.filter((plan) => monthOf(plan.purchaseDate) <= month),
      (plan) => sumOf(parcelsOf(plan).filter((p) => p.month > month), (p) => p.amount),
    );

  /**
   * Dívida parcelada no dia do início: o que ainda ia contar das compras feitas antes dele.
   * Com o início no dia 1º é a dívida do fim do mês anterior; com o início no meio do mês, entram
   * também as compras parceladas feitas no mesmo mês, antes do corte.
   */
  const debtAtStart = sumOf(
    data.installments.filter((plan) => plan.purchaseDate < startDate),
    (plan) => sumOf(parcelsOf(plan).filter((p) => p.month >= startMonth), (p) => p.amount),
  );
  const debtBefore = (month: Month) => (month === startMonth ? debtAtStart : debtAfter(addMonths(month, -1)));

  /** Dia do corte, quando o controle começa no meio do mês; nulo quando começa no dia 1º. */
  const partialFrom = startDate.slice(8, 10) === '01' ? null : startDate;

  // ---------- Contas a pagar ----------

  const entriesByBillMonth = group(data.entries, (e) => e.billMonthId);
  const monthsByBill = group(data.billMonths, (bm) => bm.billId);

  const paidAmount = (billMonthId: string): number | null => {
    const linked = entriesByBillMonth.get(billMonthId);
    if (!linked?.length) return null;
    const paid = 0 - sumOf(linked, (e) => e.amount);
    return paid > 0 ? paid : null;
  };

  /** Conta variável: média dos últimos meses já pagos; sem histórico, o palpite inicial. */
  function variableEstimate(bill: FinBill, before: Month): number {
    const history = (monthsByBill.get(bill.id) ?? [])
      .filter((bm) => bm.month < before)
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((bm) => paidAmount(bm.id))
      .filter((v): v is number => v !== null)
      .slice(0, 3);
    return history.length ? Math.round(sumOf(history, (v) => v) / history.length) : bill.amount;
  }

  function billMonth(bm: CalcBillMonth): BillMonthView | null {
    const bill = billById.get(bm.billId);
    if (!bill) return null;
    const estimated = bm.amount === null && bill.kind === 'variavel';
    const forecast = bm.amount ?? (bill.kind === 'variavel' ? variableEstimate(bill, bm.month) : bill.amount);
    const linked = entriesByBillMonth.get(bm.id) ?? [];
    const paid = paidAmount(bm.id);
    const byHand = paid === null && (bm.paidManual || bm.taskDone);
    return {
      id: bm.id,
      billId: bill.id,
      name: bill.name,
      kind: bill.kind,
      payWith: bill.payWith,
      month: bm.month,
      dueDate: bm.dueDate,
      amount: paid ?? forecast,
      estimated: paid === null && estimated,
      paid: paid !== null || byHand,
      paidOn: paid !== null ? linked.map((e) => e.postedOn ?? e.date).sort().pop() ?? null : null,
      paidBy: paid !== null ? (linked[0].source === 'cartao' ? 'fatura' : 'extrato') : byHand ? 'manual' : null,
      skipped: bm.skipped,
    };
  }

  const billMonthsByMonth = group(data.billMonths, (bm) => bm.month);

  function billsOf(month: Month): BillMonthView[] {
    return (billMonthsByMonth.get(month) ?? [])
      // Conta que venceu antes do dia do início fica de fora, a não ser que o pagamento tenha
      // aparecido depois: aí ela conta, porque o dinheiro saiu já dentro do controle.
      .filter((bm) => bm.dueDate >= startDate || entriesByBillMonth.has(bm.id))
      .map(billMonth)
      .filter((v): v is BillMonthView => v !== null)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.name.localeCompare(b.name, 'pt-BR'));
  }

  // ---------- Gasto à vista e outras receitas ----------

  /** Gasto que não é parcela nem conta cadastrada. */
  const isSpot = (e: CalcEntry) => natureOf(e) === 'despesa' && !e.installmentId && !e.billMonthId;

  const spotIn = (month: Month) =>
    data.entries.filter((e) => isSpot(e) && monthOf(e.date) === month && e.date >= startDate);

  const otherIncome = (month: Month) =>
    sumOf(
      data.entries.filter(
        (e) =>
          natureOf(e) === 'receita' && systemOf(e) !== 'salario' && monthOf(e.date) === month && e.date >= startDate,
      ),
      (e) => e.amount,
    );

  // ---------- Metas e reserva ----------

  const goals = data.goals ?? [];
  const movesByGoal = group(data.goalMoves ?? [], (m) => m.goalId);

  /** Custo de um mês: contas, parcelas e gasto do dia a dia. */
  const costOf = (month: Month) =>
    sumOf(billsOf(month).filter((b) => !b.skipped), (b) => b.amount) +
    parcelsIn(month) -
    sumOf(spotIn(month), (e) => e.amount);

  let costMemo: { amount: number; months: number } | null = null;
  /** Custo médio dos últimos meses fechados; sem nenhum, uma estimativa pelo mês atual. */
  function monthlyCost(): { amount: number; months: number } {
    if (costMemo) return costMemo;
    const closed: number[] = [];
    for (let m = addMonths(currentMonth, -1); m >= startMonth && closed.length < 3; m = addMonths(m, -1)) {
      // O mês do início, quando é parcial, puxaria a média para baixo.
      if (m === startMonth && partialFrom) continue;
      closed.push(costOf(m));
    }
    if (closed.length) {
      costMemo = { amount: Math.round(sumOf(closed, (v) => v) / closed.length), months: closed.length };
    } else {
      const m = currentMonth < startMonth ? startMonth : currentMonth;
      const fixed = sumOf(billsOf(m).filter((b) => !b.skipped), (b) => b.amount) + parcelsIn(m);
      costMemo = { amount: fixed + everyday().monthly, months: 0 };
    }
    return costMemo;
  }

  const targetOf = (goal: CalcGoal) =>
    goal.kind === 'reserva' && goal.months !== null ? goal.months * monthlyCost().amount : goal.target;

  const savedOf = (goalId: string) => sumOf(movesByGoal.get(goalId) ?? [], (m) => m.amount);

  /** Depósitos e retiradas de um mês, sem contar o que já estava guardado quando a meta foi criada. */
  function movedIn(goalId: string, month: Month): { deposits: number; withdrawals: number } {
    let deposits = 0;
    let withdrawals = 0;
    for (const move of movesByGoal.get(goalId) ?? []) {
      if (move.opening || monthOf(move.date) !== month) continue;
      if (move.amount > 0) deposits += move.amount;
      else withdrawals -= move.amount;
    }
    return { deposits, withdrawals };
  }

  const planCache = new Map<string, Map<Month, number>>();

  /**
   * Quanto a meta separa num mês, do atual em diante: o plano mensal (até alcançar o alvo) ou o que
   * já foi guardado no mês, se for mais. O que foi retirado volta para o livre.
   */
  function plannedSaving(goal: CalcGoal, month: Month): number {
    let cache = planCache.get(goal.id);
    if (!cache) {
      cache = new Map();
      planCache.set(goal.id, cache);
    }
    const hit = cache.get(month);
    if (hit !== undefined) return hit;

    const target = targetOf(goal);
    const now = movedIn(goal.id, currentMonth);
    // O que estava guardado antes de este mês começar a contar.
    let saved = savedOf(goal.id) - now.deposits + now.withdrawals;
    let value = 0;
    for (let m = currentMonth; m <= month; m = addMonths(m, 1)) {
      const moved = m === currentMonth ? now : { deposits: 0, withdrawals: 0 };
      const room = target > 0 ? Math.max(0, target - saved) : Number.POSITIVE_INFINITY;
      const plan = goal.archived ? 0 : Math.min(goal.monthly, room);
      value = Math.max(plan, moved.deposits) - moved.withdrawals;
      cache.set(m, value);
      saved += value;
    }
    return value;
  }

  /** Guardar para metas e reserva no mês: o que já aconteceu (mês passado) ou o planejado. */
  function savingIn(month: Month): number {
    if (!goals.length) return 0;
    if (month < currentMonth) {
      return sumOf(goals, (goal) => {
        const moved = movedIn(goal.id, month);
        return moved.deposits - moved.withdrawals;
      });
    }
    return sumOf(goals, (goal) => plannedSaving(goal, month));
  }

  function goalsView(): GoalsView {
    const cost = monthlyCost();
    const list = goals.map((goal): GoalView => {
      const target = targetOf(goal);
      const saved = savedOf(goal.id);
      const now = movedIn(goal.id, currentMonth);
      const missing = Math.max(0, target - saved);

      let suggested: number | null = null;
      if (goal.kind === 'meta' && goal.targetMonth && missing > 0) {
        const monthsLeft = Math.max(1, monthsBetween(currentMonth, goal.targetMonth) + 1);
        suggested = Math.ceil(missing / monthsLeft);
      }

      let reachMonth: Month | null = null;
      if (target > 0 && missing > 0 && goal.monthly > 0 && !goal.archived) {
        // Neste mês ainda cabe o que falta do plano; depois, um plano inteiro por mês.
        const after = missing - Math.max(0, goal.monthly - now.deposits);
        const more = after <= 0 ? 0 : Math.ceil(after / goal.monthly);
        reachMonth = more <= 600 ? addMonths(currentMonth, more) : null;
      }

      return {
        id: goal.id,
        kind: goal.kind,
        name: goal.name,
        target,
        months: goal.months,
        targetMonth: goal.targetMonth,
        monthly: goal.monthly,
        saved,
        missing,
        percent: target > 0 ? Math.min(100, Math.floor((saved * 100) / target)) : 0,
        savedThisMonth: now.deposits - now.withdrawals,
        suggested,
        reachMonth,
        done: target > 0 && saved >= target,
        archived: goal.archived,
      };
    });
    return {
      goals: list,
      monthlyCost: cost.amount,
      monthlyCostMonths: cost.months,
      totalSaved: sumOf(list.filter((g) => !g.archived), (g) => g.saved),
    };
  }

  // ---------- Resumo do mês ----------

  function monthSummary(month: Month): MonthSummary {
    const pay = salary(month);
    const other = otherIncome(month);
    const income = pay.amount + other;
    const bills = billsOf(month);
    const billsTotal = sumOf(bills.filter((b) => !b.skipped), (b) => b.amount);
    const parcels = parcelsIn(month);
    const spotEntries = spotIn(month);
    const spot = 0 - sumOf(spotEntries, (e) => e.amount);
    const saving = savingIn(month);
    const budget = income - billsTotal - parcels - saving;
    const free = budget - spot;
    const bought = newInstallments(month);
    const spending = spot + bought + billsTotal;

    const state = month < currentMonth ? 'passado' : month === currentMonth ? 'atual' : 'futuro';
    // Os dias que faltam contam de hoje ou, antes do início, do dia do início.
    const countFrom = month === startMonth && startDate > today ? startDate : today;
    const daysLeft =
      state === 'passado'
        ? 0
        : monthOf(countFrom) === month
          ? daysInMonth(month) - Number(countFrom.slice(8, 10)) + 1
          : daysInMonth(month);

    const byCategory = new Map<string, number>();
    for (const e of spotEntries) {
      const key = e.categoryId ?? '';
      byCategory.set(key, (byCategory.get(key) ?? 0) - e.amount);
    }

    return {
      month,
      state,
      partialFrom: month === startMonth ? partialFrom : null,
      salary: pay,
      otherIncome: other,
      income,
      bills,
      billsTotal,
      parcels,
      spot,
      budget,
      saving,
      free,
      daysLeft,
      perDay: daysLeft > 0 ? Math.trunc(free / daysLeft) : null,
      newInstallments: bought,
      spending,
      result: income - spending,
      debtStart: debtBefore(month),
      debtEnd: debtAfter(month),
      // Lançamento que pagou uma conta cadastrada já está classificado por ela.
      uncategorized: data.entries.filter(
        (e) => !e.categoryId && !e.billMonthId && monthOf(e.date) === month && e.date >= startDate,
      ).length,
      byCategory: [...byCategory.entries()]
        .map(([id, amount]) => ({
          categoryId: id || null,
          name: id ? (categoryById.get(id)?.name ?? 'Sem categoria') : 'Sem categoria',
          amount,
        }))
        .sort((a, b) => b.amount - a.amount),
    };
  }

  /** Um ponto por mês, do início até o mês atual, para o gráfico de ganho menos gasto. */
  function series(): MonthPoint[] {
    const last = currentMonth < startMonth ? startMonth : currentMonth;
    const points: MonthPoint[] = [];
    for (let m = startMonth; m <= last; m = addMonths(m, 1)) {
      const s = monthSummary(m);
      points.push({
        month: m,
        income: s.income,
        spending: s.spending,
        result: s.result,
        free: s.free,
        debtEnd: s.debtEnd,
        open: s.state !== 'passado' || !s.salary.real,
      });
    }
    return points;
  }

  // ---------- Relatório por categoria ----------

  const planCategory = (plan: CalcInstallment): string | null =>
    plan.categoryId ?? (parcelEntries.get(plan.id) ?? []).find((e) => e.categoryId)?.categoryId ?? null;

  type Parts = { name: string; categoryId: string | null; spot: number; installments: number; bills: number };

  /**
   * O gasto de um mês repartido por categoria, pela data da compra: o que foi à vista, o valor cheio
   * das compras parceladas feitas no mês e as contas do mês. A soma é o gasto do mês.
   */
  function spendingByCategory(month: Month): Map<string, Parts> {
    const map = new Map<string, Parts>();
    const row = (key: string, name: string, categoryId: string | null): Parts => {
      let parts = map.get(key);
      if (!parts) {
        parts = { name, categoryId, spot: 0, installments: 0, bills: 0 };
        map.set(key, parts);
      }
      return parts;
    };
    const ofCategory = (id: string | null) =>
      id && categoryById.has(id)
        ? row(id, (categoryById.get(id) as FinCategory).name, id)
        : row('', 'Sem categoria', null);

    for (const e of spotIn(month)) ofCategory(e.categoryId).spot -= e.amount;
    for (const plan of data.installments) {
      if (monthOf(plan.purchaseDate) !== month || plan.purchaseDate < startDate) continue;
      ofCategory(planCategory(plan)).installments += planTotal(plan);
    }
    for (const b of billsOf(month)) {
      if (b.skipped) continue;
      const categoryId = billById.get(b.billId)?.categoryId ?? null;
      // Conta sem categoria aparece com o próprio nome: diz mais do que "sem categoria".
      const parts = categoryId && categoryById.has(categoryId) ? ofCategory(categoryId) : row(`conta:${b.billId}`, b.name, null);
      parts.bills += b.amount;
    }
    return map;
  }

  function report(month: Month, span = 6): CategoryReport {
    const earliest = addMonths(month, -(span - 1));
    const months: Month[] = [];
    for (let m = earliest < startMonth ? startMonth : earliest; m <= month; m = addMonths(m, 1)) months.push(m);
    if (!months.length) months.push(month);
    const perMonth = months.map(spendingByCategory);
    const amountOf = (parts: Parts | undefined) => (parts ? parts.spot + parts.installments + parts.bills : 0);
    const shown = perMonth[perMonth.length - 1];
    const total = sumOf([...shown.values()], amountOf);

    const keys = new Set<string>();
    for (const map of perMonth) for (const key of map.keys()) keys.add(key);

    const rows: CategoryReportRow[] = [...keys].map((key) => {
      const history = perMonth.map((map) => amountOf(map.get(key)));
      const now = shown.get(key);
      const named = now ?? perMonth.map((map) => map.get(key)).find(Boolean);
      const before = history.slice(0, -1).slice(-3);
      const amount = amountOf(now);
      return {
        key,
        categoryId: named?.categoryId ?? null,
        name: named?.name ?? 'Sem categoria',
        amount,
        share: total > 0 && amount > 0 ? Math.round((amount * 100) / total) : 0,
        average: before.length ? Math.round(sumOf(before, (v) => v) / before.length) : null,
        history,
        spot: now?.spot ?? 0,
        installments: now?.installments ?? 0,
        bills: now?.bills ?? 0,
      };
    });
    rows.sort((a, b) => b.amount - a.amount || (b.average ?? 0) - (a.average ?? 0) || a.name.localeCompare(b.name, 'pt-BR'));

    return {
      month,
      months,
      total,
      totals: perMonth.map((map) => sumOf([...map.values()], amountOf)),
      income: monthSummary(month).income,
      rows: rows.filter((r) => r.amount !== 0 || r.history.some((v) => v !== 0)),
    };
  }

  // ---------- Próximos meses ----------

  /** O que sobra para o dia a dia em cada mês, do atual em diante, pelo que já se sabe. */
  function outlook(count = 6): OutlookMonth[] {
    const first = currentMonth < startMonth ? startMonth : currentMonth;
    return Array.from({ length: count }, (_, i) => {
      const s = monthSummary(addMonths(first, i));
      return {
        month: s.month,
        income: s.income,
        bills: s.billsTotal,
        parcels: s.parcels,
        saving: s.saving,
        budget: s.budget,
        spot: s.spot,
        free: s.free,
      };
    });
  }

  // ---------- Dívida parcelada ----------

  function debt() {
    const plans: InstallmentView[] = data.installments
      .map((plan) => {
        const parcels = parcelsOf(plan);
        const ahead = parcels.filter((p) => p.month > currentMonth);
        return {
          id: plan.id,
          description: plan.description,
          purchaseDate: plan.purchaseDate,
          parcels: plan.parcels,
          parcelAmount: plan.parcelAmount,
          total: planTotal(plan),
          remaining: ahead.length,
          remainingAmount: sumOf(ahead, (p) => p.amount),
          lastMonth: parcels[parcels.length - 1].month,
          beforeStart: plan.purchaseDate < startDate,
        };
      })
      .filter((plan) => plan.remaining > 0)
      .sort((a, b) => b.remainingAmount - a.remainingAmount);

    const schedule: { month: Month; amount: number }[] = [];
    for (let i = 1; i <= 12; i++) {
      const m = addMonths(currentMonth, i);
      schedule.push({ month: m, amount: parcelsIn(m) });
    }
    while (schedule.length > 1 && schedule[schedule.length - 1].amount === 0) schedule.pop();

    return {
      now: debtAfter(currentMonth),
      atStart: debtAtStart,
      schedule,
      plans,
    };
  }

  // ---------- Gasto do dia a dia (estimativa para a projeção) ----------

  /** Lançamento que parece pagamento de uma conta cadastrada, mesmo sem estar ligado a ela. */
  const looksLikeBill = (e: CalcEntry) =>
    data.bills.some((b) => b.pattern && b.payWith === e.source && e.matchKey.includes(b.pattern));

  function everyday(): CashView['everyday'] {
    const history: { card: number; account: number }[] = [];
    for (let i = 1; i <= 6 && history.length < EVERYDAY_MONTHS; i++) {
      const month = addMonths(currentMonth, -i);
      // Aqui o histórico de antes do início também vale: ele só serve para estimar.
      const spent = data.entries.filter((e) => isSpot(e) && monthOf(e.date) === month && !looksLikeBill(e));
      const card = 0 - sumOf(spent.filter((e) => e.source === 'cartao'), (e) => e.amount);
      const account = 0 - sumOf(spent.filter((e) => e.source === 'conta'), (e) => e.amount);
      if (card + account > 0) history.push({ card: Math.max(card, 0), account: Math.max(account, 0) });
    }
    const months = history.length;
    const avgCard = months ? Math.round(sumOf(history, (h) => h.card) / months) : 0;
    const avgAccount = months ? Math.round(sumOf(history, (h) => h.account) / months) : 0;

    if (settings.everydayEstimate === null) {
      return { card: avgCard, account: avgAccount, monthly: avgCard + avgAccount, auto: true, months };
    }
    // Valor digitado: reparte entre cartão e conta na proporção do histórico (70% no cartão, sem histórico).
    const share = avgCard + avgAccount > 0 ? avgCard / (avgCard + avgAccount) : 0.7;
    const card = Math.round(settings.everydayEstimate * share);
    return { card, account: settings.everydayEstimate - card, monthly: settings.everydayEstimate, auto: false, months };
  }

  // ---------- Faturas ----------

  const invoiceRecords = new Map(data.invoices.map((i) => [i.month, i]));
  const cardEntries = data.entries.filter((e) => e.source === 'cartao');
  const cardByInvoice = group(cardEntries, (e) => e.invoiceMonth);
  const paymentsByInvoice = group(data.entries, (e) => e.invoicePaid);
  /**
   * Último dia do cartão de que se tem notícia: o dia da última fatura importada ou o da compra
   * mais recente. Depois dele, o gasto do dia a dia é estimado.
   */
  const cardKnownUntil =
    [
      data.cardKnownUntil,
      // Uma anotação feita à mão não diz que o resto do cartão já é conhecido até aquele dia.
      ...cardEntries.filter((e) => !e.installmentId && !e.manual && systemOf(e) !== 'fatura').map((e) => e.date),
    ]
      .filter((d): d is string => d !== null)
      .sort()
      .pop() ?? null;

  /** Fatura em que cai uma cobrança no cartão feita nesse dia. */
  const invoiceOfCharge = (date: string): Month =>
    Number(date.slice(8, 10)) > settings.closingDay ? addMonths(monthOf(date), 1) : monthOf(date);

  function invoice(month: Month, estimate = everyday()): InvoiceView {
    const record = invoiceRecords.get(month);
    const dueDate = record?.dueDate ?? dateIn(month, settings.dueDay);
    const closingDate = dateIn(month, settings.closingDay);
    const closed = Boolean(record?.closed);

    // Tudo o que veio nesta fatura, menos o pagamento da fatura anterior.
    const known = 0 - sumOf(
      (cardByInvoice.get(month) ?? []).filter((e) => systemOf(e) !== 'fatura'),
      (e) => e.amount,
    );
    const futureParcels = sumOf(data.installments, (plan) =>
      sumOf(parcelsOf(plan).filter((p) => !p.imported && p.invoiceMonth === month), (p) => p.amount),
    );
    const cardBills = sumOf(
      data.billMonths
        .map(billMonth)
        .filter((b): b is BillMonthView => b !== null)
        .filter((b) => b.payWith === 'cartao' && !b.paid && !b.skipped && invoiceOfCharge(b.dueDate) === month),
      (b) => b.amount,
    );

    // Estimativa do dia a dia só para os dias da fatura de que ainda não se tem notícia.
    let everydayPart = 0;
    if (!closed && estimate.card > 0) {
      const periodStart = plusDays(dateIn(addMonths(month, -1), settings.closingDay), 1);
      const firstUnknown = cardKnownUntil && cardKnownUntil >= periodStart ? plusDays(cardKnownUntil, 1) : periodStart;
      const unknownDays = Math.max(0, daysBetween(firstUnknown, closingDate) + 1);
      const periodDays = daysBetween(periodStart, closingDate) + 1;
      everydayPart = Math.round((estimate.card * unknownDays) / periodDays);
    }

    const payments = paymentsByInvoice.get(month) ?? [];
    const paid = payments.length > 0 || Boolean(record?.paidManual) || Boolean(record?.taskDone);
    return {
      month,
      dueDate,
      closingDate,
      closed,
      total:
        closed && record?.statedTotal != null
          ? Math.max(record.statedTotal, 0)
          : Math.max(known + futureParcels + cardBills + everydayPart, 0),
      known,
      futureParcels,
      cardBills,
      everyday: everydayPart,
      paid,
      paidOn: payments.map((e) => e.postedOn ?? e.date).sort().pop() ?? null,
    };
  }

  // ---------- Caixa ----------

  function cash(horizonMonths = 3): CashView {
    const from = today < startDate ? startDate : today;
    const to = dateIn(addMonths(monthOf(from), horizonMonths), 31);
    const estimate = everyday();

    // Aplicação automática (o dinheiro que o banco aplica e resgata sozinho) não muda o que a
    // pessoa tem: fica fora da soma, e o saldo passa a ser conta + aplicação.
    const posted = data.entries.filter(
      (e) => e.source === 'conta' && e.postedOn !== null && e.postedOn >= startDate && e.postedOn <= today,
    );
    const balance =
      settings.openingBalance + sumOf(posted.filter((e) => systemOf(e) !== 'aplicacao'), (e) => e.amount);
    const balanceAsOf = posted.map((e) => e.postedOn as string).sort().pop() ?? null;

    const events: CashEvent[] = [];
    /** Algo previsto para antes de hoje e que ainda não apareceu é esperado para hoje. */
    const place = (date: string): { date: string; late: boolean } | null => {
      if (date < startDate || date > to) return null;
      if (date >= from) return { date, late: false };
      return daysBetween(date, from) <= LATE_DAYS ? { date: from, late: true } : null;
    };

    const firstMonth = addMonths(monthOf(from), -1);
    const lastMonth = monthOf(to);
    for (let m = firstMonth; m <= lastMonth; m = addMonths(m, 1)) {
      // Salário do mês m: cai no mês seguinte.
      const pay = salary(m);
      const payAt = place(pay.payDate);
      if (!pay.real && pay.amount > 0 && payAt) {
        events.push({
          date: payAt.date,
          kind: 'salario',
          label: `Salário de ${monthLabel(m)}`,
          amount: pay.amount,
          late: payAt.late,
          estimated: true,
        });
      }

      for (const bill of billsOf(m)) {
        if (bill.payWith !== 'conta' || bill.paid || bill.skipped) continue;
        const at = place(bill.dueDate);
        if (!at) continue;
        events.push({
          date: at.date,
          kind: 'conta',
          label: bill.name,
          amount: -bill.amount,
          late: at.late,
          estimated: bill.estimated,
        });
      }

      const inv = invoice(m, estimate);
      const at = place(inv.dueDate);
      if (!inv.paid && inv.total > 0 && at) {
        events.push({
          date: at.date,
          kind: 'fatura',
          label: `Fatura do cartão de ${monthLabel(m)}`,
          amount: -inv.total,
          late: at.late,
          estimated: !inv.closed,
        });
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);

    const byDay = group(events, (e) => e.date);
    const points: { date: string; balance: number }[] = [];
    let running = balance;
    for (let day = from; day <= to; day = plusDays(day, 1)) {
      running += sumOf(byDay.get(day) ?? [], (e) => e.amount);
      // O gasto do dia a dia na conta sai um pouco por dia, a partir de amanhã.
      if (day > from) running -= estimate.account / daysInMonth(monthOf(day));
      points.push({ date: day, balance: Math.round(running) });
    }

    const lowest = points.reduce((min, p) => (p.balance < min.balance ? p : min), points[0]);
    const invoices: InvoiceView[] = [];
    for (let m = firstMonth; m <= lastMonth; m = addMonths(m, 1)) {
      const inv = invoice(m, estimate);
      if (inv.dueDate >= startDate) invoices.push(inv);
    }

    return {
      balance,
      balanceAsOf,
      from,
      to,
      points,
      events,
      invoices,
      lowest,
      negativeOn: points.find((p) => p.balance < 0)?.date ?? null,
      everyday: estimate,
    };
  }

  /** Meses em que dá para editar a previsão de salário: do mês anterior ao início até alguns à frente. */
  function salaries(ahead = 3): SalaryView[] {
    const first = addMonths(startMonth, -1);
    const last = addMonths(currentMonth < startMonth ? startMonth : currentMonth, ahead);
    // Meses antigos demais só poluem a lista: ficam os oito mais recentes.
    const from = monthsBetween(first, last) > 7 ? addMonths(last, -7) : first;
    const list: SalaryView[] = [];
    for (let m = from; m <= last; m = addMonths(m, 1)) list.push(salary(m));
    return list;
  }

  return {
    startMonth,
    currentMonth,
    /** Mês que a tela mostra por padrão: o atual ou, antes do início, o primeiro. */
    defaultMonth: currentMonth < startMonth ? startMonth : currentMonth,
    salary,
    monthSummary,
    series,
    debt,
    debtAfter,
    parcelsIn,
    billsOf,
    billMonth,
    invoice,
    cash,
    everyday,
    salaries,
    systemOf,
    natureOf,
    goalsView,
    report,
    outlook,
  };
}

export type Calc = ReturnType<typeof createCalc>;

const MONTH_LABELS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function monthLabel(month: Month): string {
  return MONTH_LABELS[Number(month.slice(5, 7)) - 1];
}

/** Mês em que a parcela `n` de uma compra conta, pela regra do mês da compra. */
export function parcelMonth(purchaseDate: string, n: number): Month {
  return addMonths(monthOf(purchaseDate), n - 1);
}

/** Dia que representa a parcela `n` nos lançamentos: o dia da compra, no mês em que a parcela conta. */
export function parcelDate(purchaseDate: string, n: number): string {
  return shiftMonths(purchaseDate, n - 1);
}
