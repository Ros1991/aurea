import { randomUUID } from 'node:crypto';
import { compareTasks, isValidDate, isValidTime, SHIFTS } from '../shared/agenda';
import type { Shift, Task } from '../shared/types';
import type { Db } from './db';
import { bad, notFound } from './http';

// Regras das tarefas, usadas tanto pelas rotas do site quanto pela conversa com a Áurea.

interface TaskRow {
  id: string;
  date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  shift: Shift | null;
  title: string;
  project_id: string | null;
  done: boolean;
  note: string;
}

const COLS = 'id, date, end_date, start_time, end_time, shift, title, project_id, done, note';

function toTask(r: TaskRow): Task {
  return {
    id: r.id,
    date: r.date,
    endDate: r.end_date,
    startTime: r.start_time,
    endTime: r.end_time,
    shift: r.shift,
    title: r.title,
    projectId: r.project_id,
    done: r.done,
    note: r.note,
  };
}

type Fields = Omit<Task, 'id'>;

const EMPTY: Fields = {
  date: '',
  endDate: null,
  startTime: null,
  endTime: null,
  shift: null,
  title: '',
  projectId: null,
  done: false,
  note: '',
};

/** Junta o que foi pedido com o estado atual e devolve a tarefa validada e normalizada. */
async function resolveFields(db: Db, userId: string, current: Fields, body: Record<string, unknown>): Promise<Fields> {
  const next: Fields = { ...current };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const nullable = (key: string) => (body[key] === '' ? null : body[key]);

  if (has('date')) next.date = body.date as string;
  if (has('endDate')) next.endDate = nullable('endDate') as string | null;
  if (has('startTime')) next.startTime = nullable('startTime') as string | null;
  if (has('endTime')) next.endTime = nullable('endTime') as string | null;
  if (has('shift')) next.shift = nullable('shift') as Shift | null;
  if (has('title')) next.title = body.title as string;
  if (has('projectId')) next.projectId = nullable('projectId') as string | null;
  if (has('done')) next.done = body.done as boolean;
  if (has('note')) next.note = body.note as string;

  if (!isValidDate(next.date)) throw bad('Informe o dia da tarefa.');
  if (next.endDate !== null && !isValidDate(next.endDate)) throw bad('O último dia do período é inválido.');
  if (next.endDate !== null && next.endDate < next.date) {
    throw bad('O último dia do período não pode vir antes do primeiro.');
  }
  if (next.endDate === next.date) next.endDate = null;

  if (next.startTime !== null && !isValidTime(next.startTime)) throw bad('O horário de início é inválido.');
  if (next.endTime !== null && !isValidTime(next.endTime)) throw bad('O horário de término é inválido.');
  if (next.endTime !== null && next.startTime === null) {
    throw bad('Informe o horário de início ou deixe a tarefa sem horário.');
  }
  if (next.startTime !== null && next.endTime !== null && next.endTime <= next.startTime) {
    throw bad('O término precisa ser depois do início.');
  }
  if (next.shift !== null && !SHIFTS.includes(next.shift)) throw bad('Turno inválido.');
  // Com horário, o turno vem do relógio; o turno escolhido à mão só vale para tarefas sem horário.
  if (next.startTime !== null) next.shift = null;

  if (typeof next.title !== 'string' || !next.title.trim()) throw bad('Escreva a tarefa.');
  next.title = next.title.trim();
  if (next.title.length > 300) throw bad('A tarefa pode ter no máximo 300 caracteres.');

  if (typeof next.note !== 'string') throw bad('Observação inválida.');
  next.note = next.note.trim();
  if (next.note.length > 2000) throw bad('A observação pode ter no máximo 2000 caracteres.');

  if (typeof next.done !== 'boolean') throw bad('O campo "feito" precisa ser verdadeiro ou falso.');

  if (next.projectId !== null) {
    if (typeof next.projectId !== 'string') throw bad('Projeto inválido.');
    const owned = await db.query('SELECT 1 FROM projects WHERE id = $1 AND user_id = $2', [
      next.projectId,
      userId,
    ]);
    if (!owned.length) throw bad('Esse projeto não existe mais.');
  }
  return next;
}

/** Tarefas que tocam o intervalo. Um período (ex.: férias) aparece em todo intervalo que ele cruza. */
export async function listTasks(db: Db, userId: string, from: string, to: string): Promise<Task[]> {
  if (!isValidDate(from) || !isValidDate(to) || from > to) throw bad('Período inválido.');
  const rows = await db.query<TaskRow>(
    `SELECT ${COLS} FROM tasks
      WHERE user_id = $1 AND date <= $3 AND COALESCE(end_date, date) >= $2`,
    [userId, from, to],
  );
  return rows.map(toTask).sort(compareTasks);
}

export async function getTask(db: Db, userId: string, id: string): Promise<Task | null> {
  const rows = await db.query<TaskRow>(`SELECT ${COLS} FROM tasks WHERE id = $1 AND user_id = $2`, [id, userId]);
  return rows[0] ? toTask(rows[0]) : null;
}

export async function createTask(db: Db, userId: string, body: Record<string, unknown>): Promise<Task> {
  const f = await resolveFields(db, userId, EMPTY, body);
  const rows = await db.query<TaskRow>(
    `INSERT INTO tasks (id, user_id, date, end_date, start_time, end_time, shift, title, project_id, done, done_at, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10 THEN now() END, $11)
     RETURNING ${COLS}`,
    [randomUUID(), userId, f.date, f.endDate, f.startTime, f.endTime, f.shift, f.title, f.projectId, f.done, f.note],
  );
  return toTask(rows[0]);
}

/** Altera só os campos enviados. Devolve a tarefa como ficou e como estava antes. */
export async function updateTask(
  db: Db,
  userId: string,
  id: string,
  body: Record<string, unknown>,
): Promise<{ task: Task; before: Task }> {
  const existing = await db.query<TaskRow>(`SELECT ${COLS} FROM tasks WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!existing[0]) throw notFound('Essa tarefa não existe mais.');
  const before = toTask(existing[0]);
  const { id: _id, ...current } = before;
  const f = await resolveFields(db, userId, current, body);
  const rows = await db.query<TaskRow>(
    `UPDATE tasks
        SET date = $3, end_date = $4, start_time = $5, end_time = $6, shift = $7, title = $8,
            project_id = $9, done = $10, note = $11, updated_at = now(),
            done_at = CASE WHEN NOT $10 THEN NULL WHEN done THEN done_at ELSE now() END
      WHERE id = $1 AND user_id = $2
      RETURNING ${COLS}`,
    [id, userId, f.date, f.endDate, f.startTime, f.endTime, f.shift, f.title, f.projectId, f.done, f.note],
  );
  return { task: toTask(rows[0]), before };
}

export async function deleteTask(db: Db, userId: string, id: string): Promise<Task> {
  const rows = await db.query<TaskRow>(`DELETE FROM tasks WHERE id = $1 AND user_id = $2 RETURNING ${COLS}`, [
    id,
    userId,
  ]);
  if (!rows[0]) throw notFound('Essa tarefa não existe mais.');
  return toTask(rows[0]);
}
