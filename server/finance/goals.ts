import { randomUUID } from 'node:crypto';
import { isValidDate } from '../../shared/agenda';
import { isValidMonth, type GoalKind, type GoalMove, type Month } from '../../shared/finance';
import type { Db } from '../db';
import { bad, conflict, notFound } from '../http';
import type { CalcGoal, CalcGoalMove } from './calc';
import { centsFrom } from './store';

// Metas e reserva: quanto a pessoa quer juntar, quanto decidiu guardar por mês e o que já guardou.
// O dinheiro guardado fica fora da conta do dia a dia; aqui só se registra o que entrou e saiu dele.

interface GoalRow {
  id: string;
  kind: GoalKind;
  name: string;
  target: number;
  months: number | null;
  target_month: Month | null;
  monthly: number;
  archived: boolean;
}

const GOAL_COLS = 'id, kind, name, target, months, target_month, monthly, archived';

const toGoal = (r: GoalRow): CalcGoal => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  target: r.target,
  months: r.months,
  targetMonth: r.target_month,
  monthly: r.monthly,
  archived: r.archived,
});

interface MoveRow {
  id: string;
  goal_id: string;
  date: string;
  amount: number;
  note: string;
  opening: boolean;
}

const MOVE_COLS = 'id, goal_id, date, amount, note, opening';

const toMove = (r: MoveRow): GoalMove => ({
  id: r.id,
  goalId: r.goal_id,
  date: r.date,
  amount: r.amount,
  note: r.note,
  opening: r.opening,
});

/** Metas e movimentos, no formato que as contas usam. */
export async function loadGoals(db: Db, userId: string): Promise<{ goals: CalcGoal[]; moves: CalcGoalMove[] }> {
  const [goals, moves] = await Promise.all([
    db.query<GoalRow>(`SELECT ${GOAL_COLS} FROM fin_goals WHERE user_id = $1 ORDER BY kind DESC, created_at, id`, [
      userId,
    ]),
    db.query<MoveRow>(`SELECT ${MOVE_COLS} FROM fin_goal_moves WHERE user_id = $1`, [userId]),
  ]);
  return { goals: goals.map(toGoal), moves: moves.map(toMove) };
}

type Fields = Omit<CalcGoal, 'id'>;

function resolve(current: Fields, body: Record<string, unknown>): Fields {
  const next: Fields = { ...current };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('name')) next.name = body.name as string;
  if (has('target')) next.target = body.target as number;
  if (has('months')) next.months = body.months as number | null;
  if (has('targetMonth')) next.targetMonth = (body.targetMonth === '' ? null : body.targetMonth) as Month | null;
  if (has('monthly')) next.monthly = body.monthly as number;
  if (has('archived')) next.archived = body.archived as boolean;

  if (typeof next.name !== 'string' || !next.name.trim()) throw bad('Dê um nome à meta.');
  next.name = next.name.trim();
  if (next.name.length > 60) throw bad('O nome pode ter no máximo 60 caracteres.');
  next.monthly = centsFrom(next.monthly, 'Guardar por mês');
  if (typeof next.archived !== 'boolean') throw bad('Opção inválida.');

  if (next.kind === 'reserva') {
    next.targetMonth = null;
    if (next.months !== null) {
      if (!Number.isInteger(next.months) || next.months < 1 || next.months > 36) {
        throw bad('A reserva pode cobrir de 1 a 36 meses.');
      }
      // Medida em meses, o valor é calculado a cada mês pelo custo de vida.
      next.target = 0;
    } else {
      next.target = centsFrom(next.target, 'Valor da reserva');
      if (next.target === 0) throw bad('Diga quantos meses a reserva deve cobrir, ou um valor.');
    }
  } else {
    next.months = null;
    next.target = centsFrom(next.target, 'Valor da meta');
    if (next.target === 0) throw bad('Diga quanto você quer juntar.');
    if (next.targetMonth !== null && !isValidMonth(next.targetMonth)) throw bad('Mês da meta inválido.');
  }
  return next;
}

async function findGoal(db: Db, userId: string, id: unknown): Promise<CalcGoal> {
  if (typeof id !== 'string' || !id) throw bad('Meta inválida.');
  const rows = await db.query<GoalRow>(`SELECT ${GOAL_COLS} FROM fin_goals WHERE id = $1 AND user_id = $2`, [
    id,
    userId,
  ]);
  if (!rows[0]) throw notFound('Essa meta não existe mais.');
  return toGoal(rows[0]);
}

export async function createGoal(
  db: Db,
  userId: string,
  body: Record<string, unknown>,
  today: string,
): Promise<CalcGoal> {
  const kind = body.kind as GoalKind;
  if (kind !== 'reserva' && kind !== 'meta') throw bad('Escolha entre reserva e meta.');
  if (kind === 'reserva') {
    const existing = await db.query('SELECT 1 FROM fin_goals WHERE user_id = $1 AND kind = $2', [userId, 'reserva']);
    if (existing.length) throw conflict('Você já tem uma reserva. Altere a que existe.');
  }
  const empty: Fields = {
    kind,
    name: kind === 'reserva' ? 'Reserva de emergência' : '',
    target: 0,
    // Sem dizer nada, a reserva cobre seis meses.
    months: kind === 'reserva' && body.target === undefined && body.months === undefined ? 6 : null,
    targetMonth: null,
    monthly: 0,
    archived: false,
  };
  const f = resolve(empty, body);
  const saved =
    body.saved === undefined || body.saved === null ? 0 : centsFrom(body.saved, 'Quanto já está guardado');

  const rows = await db.query<GoalRow>(
    `INSERT INTO fin_goals (id, user_id, kind, name, target, months, target_month, monthly, archived)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${GOAL_COLS}`,
    [randomUUID(), userId, f.kind, f.name, f.target, f.months, f.targetMonth, f.monthly, f.archived],
  );
  const goal = toGoal(rows[0]);
  if (saved > 0) {
    await db.query(
      `INSERT INTO fin_goal_moves (id, user_id, goal_id, date, amount, note, opening)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
      [randomUUID(), userId, goal.id, today, saved, 'Já estava guardado'],
    );
  }
  return goal;
}

export async function updateGoal(db: Db, userId: string, id: string, body: Record<string, unknown>): Promise<CalcGoal> {
  const { id: _id, ...current } = await findGoal(db, userId, id);
  const f = resolve(current, body);
  const rows = await db.query<GoalRow>(
    `UPDATE fin_goals SET name = $3, target = $4, months = $5, target_month = $6, monthly = $7, archived = $8
      WHERE id = $1 AND user_id = $2
      RETURNING ${GOAL_COLS}`,
    [id, userId, f.name, f.target, f.months, f.targetMonth, f.monthly, f.archived],
  );
  return toGoal(rows[0]);
}

export async function deleteGoal(db: Db, userId: string, id: string): Promise<void> {
  const rows = await db.query('DELETE FROM fin_goals WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (!rows.length) throw notFound('Essa meta não existe mais.');
}

/** Registra que a pessoa guardou (valor positivo) ou retirou (negativo) dinheiro de uma meta. */
export async function addGoalMove(
  db: Db,
  userId: string,
  goalId: unknown,
  body: Record<string, unknown>,
  today: string,
): Promise<GoalMove> {
  const goal = await findGoal(db, userId, goalId);
  const amount = centsFrom(body.amount, 'Valor', { negative: true });
  if (amount === 0) throw bad('Informe o valor guardado ou retirado.');
  const date = body.date === undefined || body.date === null || body.date === '' ? today : body.date;
  if (!isValidDate(date)) throw bad('Dia inválido.');
  if (date > today) throw bad('O dia não pode estar no futuro.');
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 120) : '';

  if (amount < 0) {
    const rows = await db.query<{ saved: number }>(
      'SELECT COALESCE(sum(amount), 0)::int AS saved FROM fin_goal_moves WHERE goal_id = $1 AND user_id = $2',
      [goal.id, userId],
    );
    if (rows[0].saved + amount < 0) throw bad('Não dá para retirar mais do que está guardado.');
  }
  const rows = await db.query<MoveRow>(
    `INSERT INTO fin_goal_moves (id, user_id, goal_id, date, amount, note)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${MOVE_COLS}`,
    [randomUUID(), userId, goal.id, date, amount, note],
  );
  return toMove(rows[0]);
}

export async function listGoalMoves(db: Db, userId: string, goalId: string): Promise<GoalMove[]> {
  await findGoal(db, userId, goalId);
  const rows = await db.query<MoveRow>(
    `SELECT ${MOVE_COLS} FROM fin_goal_moves WHERE goal_id = $1 AND user_id = $2
      ORDER BY date DESC, created_at DESC LIMIT 200`,
    [goalId, userId],
  );
  return rows.map(toMove);
}

export async function deleteGoalMove(db: Db, userId: string, id: string): Promise<void> {
  const rows = await db.query('DELETE FROM fin_goal_moves WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (!rows.length) throw notFound('Esse registro não existe mais.');
}
