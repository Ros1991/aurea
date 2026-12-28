import { addDays, isValidTime } from '../shared/agenda';
import type { Db } from './db';
import { morningNote } from './finance/agenda';
import { financeSweep } from './finance/alerts';
import { sendToUser } from './push';
import { isValidTimeZone, localParts, zonedToUtc } from './time';

const TICK_MS = 30_000;
/** Um aviso atrasado além disso (servidor fora do ar, por exemplo) é descartado em vez de chegar tarde. */
const GRACE_MS = 10 * 60_000;
const DEFAULT_TZ = 'America/Sao_Paulo';

interface SchedUser {
  id: string;
  name: string;
  timezone: string;
  notify_lead_min: number;
  morning_enabled: boolean;
  morning_time: string;
}

interface DueTask {
  id: string;
  date: string;
  start_time: string;
  end_time: string | null;
  title: string;
  project_name: string | null;
}

/** Registra o aviso no banco; devolve false se ele já tinha sido enviado. */
async function claim(db: Db, key: string, userId: string): Promise<boolean> {
  const rows = await db.query(
    `INSERT INTO notification_log (key, user_id) VALUES ($1, $2)
     ON CONFLICT (key) DO NOTHING RETURNING key`,
    [key, userId],
  );
  return rows.length > 0;
}

function isDue(fireAt: number, now: number): boolean {
  const late = now - fireAt;
  return late >= 0 && late <= GRACE_MS;
}

async function notifyTasks(db: Db, user: SchedUser, tz: string, today: string, now: number): Promise<void> {
  // Ontem e amanhã entram por causa da tolerância e da antecedência em torno da meia-noite.
  const tasks = await db.query<DueTask>(
    `SELECT t.id, t.date, t.start_time, t.end_time, t.title, p.name AS project_name
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.user_id = $1 AND t.done = FALSE AND t.start_time IS NOT NULL
        AND t.date IN ($2, $3, $4)
        AND (p.id IS NULL OR p.notify = TRUE)`,
    [user.id, addDays(today, -1), today, addDays(today, 1)],
  );
  const lead = user.notify_lead_min;

  for (const task of tasks) {
    const fireAt = zonedToUtc(task.date, task.start_time, tz).getTime() - lead * 60_000;
    if (!isDue(fireAt, now)) continue;
    // A chave leva dia e horário: se a tarefa for remarcada, o novo horário avisa de novo.
    const key = `tarefa:${task.id}:${task.date}:${task.start_time}:${lead}`;
    if (!(await claim(db, key, user.id))) continue;

    const when = task.end_time ? `${task.start_time}–${task.end_time}` : task.start_time;
    const details = [lead > 0 ? `Começa em ${lead} min` : null, when, task.project_name].filter(Boolean);
    await sendToUser(
      db,
      user.id,
      { title: task.title, body: details.join(' · '), tag: `tarefa-${task.id}`, url: `/?d=${task.date}` },
      { ttlSeconds: 30 * 60 },
    );
  }
}

async function notifyMorning(db: Db, user: SchedUser, tz: string, today: string, now: number): Promise<void> {
  if (!user.morning_enabled || !isValidTime(user.morning_time)) return;
  if (!isDue(zonedToUtc(today, user.morning_time, tz).getTime(), now)) return;
  if (!(await claim(db, `bomdia:${user.id}:${today}`, user.id))) return;

  // Margem e pausa não contam como tarefa no resumo.
  const tasks = await db.query<{ title: string; start_time: string | null }>(
    `SELECT t.title, t.start_time
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.user_id = $1 AND t.done = FALSE AND t.date = $2 AND t.end_date IS NULL
        AND (p.id IS NULL OR p.grp <> 'tempo')
      ORDER BY t.start_time NULLS LAST`,
    [user.id, today],
  );
  const firstName = user.name.trim().split(/\s+/)[0] || '';
  const hello = firstName ? `Bom dia, ${firstName}!` : 'Bom dia!';
  let body: string;
  if (tasks.length === 0) {
    body = `${hello} Sua agenda de hoje está livre.`;
  } else {
    const count = tasks.length === 1 ? 'Hoje você tem 1 tarefa.' : `Hoje você tem ${tasks.length} tarefas.`;
    const first = tasks[0];
    const next = first.start_time ? ` A primeira é às ${first.start_time}: ${first.title}` : '';
    body = `${hello} ${count}${next}`;
  }
  // Contas que vencem hoje e amanhã (vazio para quem não usa o módulo financeiro).
  body += await morningNote(db, user.id, today);
  await sendToUser(
    db,
    user.id,
    { title: 'Áurea', body, tag: 'bom-dia', url: `/?d=${today}` },
    { ttlSeconds: 4 * 60 * 60 },
  );
}

/** Uma passada do agendador: envia os avisos de tarefa e o bom-dia que venceram agora. */
export async function runTick(db: Db, now: Date): Promise<void> {
  // Só interessa quem tem ao menos um aparelho inscrito.
  const users = await db.query<SchedUser>(
    `SELECT u.id, u.name, u.timezone, u.notify_lead_min, u.morning_enabled, u.morning_time
       FROM users u
      WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`,
  );
  for (const user of users) {
    try {
      const tz = isValidTimeZone(user.timezone) ? user.timezone : DEFAULT_TZ;
      const { date: today } = localParts(now, tz);
      await notifyTasks(db, user, tz, today, now.getTime());
      await notifyMorning(db, user, tz, today, now.getTime());
    } catch (err) {
      console.error(`[agendador] falha ao avisar ${user.id}:`, err);
    }
  }
  // Contas a pagar e avisos do módulo financeiro (só para quem usa o módulo).
  await financeSweep(db, now);
}

async function cleanup(db: Db): Promise<void> {
  await db.query(`DELETE FROM notification_log WHERE sent_at < now() - interval '7 days'`);
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
}

export function startScheduler(db: Db): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runTick(db, new Date());
    } catch (err) {
      console.error('[agendador] falha na passada:', err);
    } finally {
      running = false;
    }
  };
  const tickTimer = setInterval(() => void tick(), TICK_MS);
  const cleanupTimer = setInterval(
    () => void cleanup(db).catch((err) => console.error('[agendador] falha na limpeza:', err)),
    60 * 60_000,
  );
  void tick();
  return () => {
    clearInterval(tickTimer);
    clearInterval(cleanupTimer);
  };
}
