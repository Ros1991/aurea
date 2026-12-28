import {
  addMonths,
  dateIn,
  dayMonth,
  daysBetween,
  formatMoney,
  monthName,
  monthOf,
  plusDays,
} from '../../shared/finance';
import type { Db } from '../db';
import { sendToUser } from '../push';
import { isValidTimeZone, localParts } from '../time';
import { financeAllowed } from './access';
import { syncAgenda } from './agenda';
import { createCalc, type Calc } from './calc';
import { ensureBillMonths, loadData } from './store';

// Avisos do módulo financeiro. Saem como notificação do projeto "Finanças": se o sino dele
// estiver desligado, não saem.

const URL = '/#/financas';
/** O agendador passa aqui a cada 30 segundos; as contas financeiras não precisam disso tudo. */
const CHECK_EVERY_MS = 15 * 60_000;
/** Nada de aviso financeiro de madrugada. */
const QUIET_BEFORE = '08:00';
const QUIET_AFTER = '21:00';
const DAYS_WITHOUT_IMPORT = 5;

let lastSweep = 0;

/** Registra o aviso; devolve false se ele já saiu. Cada aviso tem uma chave e sai uma vez só. */
async function claim(db: Db, userId: string, key: string): Promise<boolean> {
  const rows = await db.query(
    `INSERT INTO fin_alerts (user_id, key) VALUES ($1, $2) ON CONFLICT (user_id, key) DO NOTHING RETURNING key`,
    [userId, key],
  );
  return rows.length > 0;
}

/** O sino do projeto "Finanças". Sem projeto ainda, os avisos saem. */
async function bellOn(db: Db, userId: string): Promise<boolean> {
  const rows = await db.query<{ notify: boolean }>(
    `SELECT p.notify FROM fin_settings s JOIN projects p ON p.id = s.project_id WHERE s.user_id = $1`,
    [userId],
  );
  return rows[0]?.notify ?? true;
}

async function push(db: Db, userId: string, key: string, body: string): Promise<void> {
  if (!(await bellOn(db, userId))) return;
  if (!(await claim(db, userId, key))) return;
  try {
    await sendToUser(db, userId, { title: 'Áurea · Finanças', body, tag: `financas-${key}`, url: URL }, {
      ttlSeconds: 12 * 60 * 60,
    });
  } catch (err) {
    console.error('[finanças] falha ao enviar aviso:', err instanceof Error ? err.message : err);
  }
}

/** Texto do livre do mês, usado em mais de um aviso. */
function freeText(calc: Calc): string {
  const month = calc.monthSummary(calc.defaultMonth);
  const perDay = month.perDay !== null && month.free > 0 ? ` (${formatMoney(month.perDay)} por dia)` : '';
  return `Livre de ${monthName(month.month)}: ${formatMoney(month.free)}${perDay}.`;
}

/** Aviso de que o salário apareceu no extrato, com o livre já refeito. Chamado logo depois de importar. */
export async function notifySalary(db: Db, userId: string, today: string): Promise<void> {
  const data = await loadData(db, userId);
  // Enquanto a pessoa não concluiu o começo guiado, o módulo não manda aviso nenhum.
  if (!data || !data.settings.setupDone) return;
  const calc = createCalc(data, today);
  // O salário que cai neste mês é o do mês anterior.
  const reference = addMonths(calc.currentMonth, -1);
  const salary = calc.salary(reference);
  if (!salary.real) return;
  await push(
    db,
    userId,
    `salario:${reference}`,
    `O salário de ${monthName(reference)} caiu: ${formatMoney(salary.amount)}. ${freeText(calc)}`,
  );
}

/** Avisos que dependem só dos números: fatura fechou, 80% do livre, saldo negativo à vista. */
export async function checkAlerts(db: Db, userId: string, today: string): Promise<void> {
  const data = await loadData(db, userId);
  if (!data || !data.settings.setupDone || (!data.entries.length && !data.bills.length)) return;
  if (today < data.settings.startDate) return;
  const calc = createCalc(data, today);
  const { settings } = data;

  // Fatura fechou: vale por três dias depois do fechamento.
  const month = monthOf(today);
  const closing = dateIn(month, settings.closingDay);
  const sinceClosing = daysBetween(closing, today);
  if (sinceClosing >= 0 && sinceClosing <= 3 && data.entries.some((e) => e.source === 'cartao')) {
    const invoice = calc.invoice(month);
    if (!invoice.paid && invoice.total > 0) {
      const due = `vence dia ${dayMonth(invoice.dueDate)}`;
      await push(
        db,
        userId,
        `fatura-fechou:${month}`,
        invoice.closed
          ? `A fatura de ${monthName(month)} fechou em ${formatMoney(invoice.total)} e ${due}.`
          : `A fatura de ${monthName(month)} fechou. Pelo que já importei, está em ${formatMoney(invoice.total)} e ${due}. Importe a fatura fechada para confirmar o valor.`,
      );
    }
  }

  // Livre do mês: aviso aos 80% e ao estourar.
  const summary = calc.monthSummary(month);
  if (summary.budget > 0 && summary.spot > 0) {
    const used = Math.floor((summary.spot / summary.budget) * 100);
    if (summary.free < 0) {
      await push(
        db,
        userId,
        `livre-estourou:${month}`,
        `Você passou do livre de ${monthName(month)} em ${formatMoney(-summary.free)}.`,
      );
    } else if (used >= 80) {
      await push(
        db,
        userId,
        `livre-80:${month}`,
        `Você já usou ${used}% do livre de ${monthName(month)}. Restam ${formatMoney(summary.free)}${
          summary.perDay ? ` (${formatMoney(summary.perDay)} por dia)` : ''
        }.`,
      );
    }
  }

  // Saldo projetado negativo nos próximos 30 dias (só quando hoje ainda está positivo).
  const cash = calc.cash();
  if (cash.balance >= 0 && cash.negativeOn && cash.negativeOn <= plusDays(today, 30)) {
    await push(
      db,
      userId,
      `negativo:${monthOf(cash.negativeOn)}`,
      `Pela projeção, o saldo da conta fica negativo em ${dayMonth(cash.negativeOn)}. No ponto mais baixo, chega a ${formatMoney(cash.lowest.balance)} em ${dayMonth(cash.lowest.date)}.`,
    );
  }

  // Faz dias que não importa: um lembrete a cada cinco dias parado.
  const imports = await db.query<{ last: string | null }>(
    `SELECT to_char(max(created_at), 'YYYY-MM-DD') AS last FROM fin_imports WHERE user_id = $1`,
    [userId],
  );
  const last = imports[0]?.last;
  if (last) {
    const idle = daysBetween(last, today);
    if (idle >= DAYS_WITHOUT_IMPORT) {
      await push(
        db,
        userId,
        `sem-importar:${last}:${Math.floor(idle / DAYS_WITHOUT_IMPORT)}`,
        `Faz ${idle} dias que você não importa o extrato e a fatura. Sem eles, o livre fica desatualizado.`,
      );
    }
  }
}

/**
 * Passada do agendador pelo módulo financeiro, para todas as contas que usam o módulo (com ou sem
 * aparelho inscrito): mantém as tarefas das contas em dia e solta os avisos. Roda no máximo a
 * cada 15 minutos e nunca lança erro para o agendador da agenda.
 */
export async function financeSweep(db: Db, now: Date): Promise<void> {
  if (now.getTime() - lastSweep < CHECK_EVERY_MS) return;
  lastSweep = now.getTime();
  try {
    // Quem nunca abriu o módulo não tem configuração e fica de fora.
    const users = await db.query<{ id: string; email: string; timezone: string; start_date: string }>(
      `SELECT u.id, u.email, u.timezone, s.start_date FROM fin_settings s JOIN users u ON u.id = s.user_id`,
    );
    for (const user of users) {
      if (!financeAllowed(user.email)) continue;
      try {
        const tz = isValidTimeZone(user.timezone) ? user.timezone : 'America/Sao_Paulo';
        const { date: today, time } = localParts(now, tz);
        const startMonth = monthOf(user.start_date);
        const current = monthOf(today) < startMonth ? startMonth : monthOf(today);
        await ensureBillMonths(db, user.id, startMonth, addMonths(current, 12));
        await syncAgenda(db, user.id, today);
        if (time >= QUIET_BEFORE && time <= QUIET_AFTER) await checkAlerts(db, user.id, today);
      } catch (err) {
        console.error(`[finanças] falha na passada de ${user.id}:`, err);
      }
    }
  } catch (err) {
    console.error('[finanças] falha na passada do agendador:', err);
  }
}
