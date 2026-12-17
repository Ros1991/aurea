import { randomUUID } from 'node:crypto';
import { GROUP_ORDER } from '../shared/agenda';
import type { Group, Project } from '../shared/types';
import type { Db } from './db';
import { bad, conflict, notFound } from './http';

// Regras dos projetos, usadas tanto pelas rotas do site quanto pela conversa com a Áurea.

interface ProjectRow {
  id: string;
  name: string;
  grp: Group;
  color: string;
  description: string;
  notify: boolean;
  archived: boolean;
  position: number;
}

const COLS = 'id, name, grp, color, description, notify, archived, position';

function toProject(r: ProjectRow): Project {
  return {
    id: r.id,
    name: r.name,
    group: r.grp,
    color: r.color,
    description: r.description,
    notify: r.notify,
    archived: r.archived,
    position: r.position,
  };
}

type Fields = Omit<Project, 'id' | 'position'>;

const EMPTY: Fields = {
  name: '',
  group: 'trabalho',
  color: '#3B6EA8',
  description: '',
  notify: true,
  archived: false,
};

/** Cores para projetos novos criados pela Áurea: ela usa a primeira que ainda não está em uso. */
const PALETTE = ['#B4533C', '#2F8F9D', '#5B7F3A', '#A8763B', '#6A5ACD', '#C2577A', '#3B6EA8', '#7A5BA8', '#2E8B6E'];

function resolveFields(current: Fields, body: Record<string, unknown>): Fields {
  const next: Fields = { ...current };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('name')) next.name = body.name as string;
  if (has('group')) next.group = body.group as Group;
  if (has('color')) next.color = body.color as string;
  if (has('description')) next.description = body.description as string;
  if (has('notify')) next.notify = body.notify as boolean;
  if (has('archived')) next.archived = body.archived as boolean;

  if (typeof next.name !== 'string' || !next.name.trim()) throw bad('Dê um nome ao projeto.');
  next.name = next.name.trim();
  if (next.name.length > 60) throw bad('O nome do projeto pode ter no máximo 60 caracteres.');
  if (!GROUP_ORDER.includes(next.group)) throw bad('Escolha o grupo do projeto.');
  if (typeof next.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(next.color)) throw bad('Cor inválida.');
  if (typeof next.description !== 'string') throw bad('Descrição inválida.');
  next.description = next.description.trim();
  if (next.description.length > 500) throw bad('A descrição pode ter no máximo 500 caracteres.');
  if (typeof next.notify !== 'boolean' || typeof next.archived !== 'boolean') throw bad('Opção inválida.');
  return next;
}

async function assertNameFree(db: Db, userId: string, name: string, exceptId: string | null): Promise<void> {
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM projects WHERE user_id = $1 AND lower(name) = lower($2)',
    [userId, name],
  );
  if (rows.some((r) => r.id !== exceptId)) throw conflict(`Já existe um projeto chamado "${name}".`);
}

export async function listProjects(db: Db, userId: string): Promise<Project[]> {
  const rows = await db.query<ProjectRow>(
    `SELECT ${COLS} FROM projects WHERE user_id = $1 ORDER BY position, lower(name)`,
    [userId],
  );
  return rows.map(toProject);
}

export async function createProject(db: Db, userId: string, body: Record<string, unknown>): Promise<Project> {
  const f = resolveFields(EMPTY, body);
  await assertNameFree(db, userId, f.name, null);
  const rows = await db.query<ProjectRow>(
    `INSERT INTO projects (id, user_id, name, grp, color, description, notify, archived, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             (SELECT COALESCE(MAX(position), -1) + 1 FROM projects WHERE user_id = $2))
     RETURNING ${COLS}`,
    [randomUUID(), userId, f.name, f.group, f.color, f.description, f.notify, f.archived],
  );
  return toProject(rows[0]);
}

export async function updateProject(
  db: Db,
  userId: string,
  id: string,
  body: Record<string, unknown>,
): Promise<Project> {
  const existing = await db.query<ProjectRow>(`SELECT ${COLS} FROM projects WHERE id = $1 AND user_id = $2`, [
    id,
    userId,
  ]);
  if (!existing[0]) throw notFound('Esse projeto não existe mais.');
  const { id: _id, position: _position, ...current } = toProject(existing[0]);
  const f = resolveFields(current, body);
  await assertNameFree(db, userId, f.name, id);
  const rows = await db.query<ProjectRow>(
    `UPDATE projects SET name = $3, grp = $4, color = $5, description = $6, notify = $7, archived = $8
      WHERE id = $1 AND user_id = $2
      RETURNING ${COLS}`,
    [id, userId, f.name, f.group, f.color, f.description, f.notify, f.archived],
  );
  return toProject(rows[0]);
}

/** Apagar um projeto não apaga as tarefas: elas ficam sem projeto. */
export async function deleteProject(db: Db, userId: string, id: string): Promise<void> {
  const rows = await db.query('DELETE FROM projects WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (!rows.length) throw notFound('Esse projeto não existe mais.');
}

/** Primeira cor da paleta que nenhum projeto da pessoa usa ainda. */
export function freeColor(projects: Project[]): string {
  const used = new Set(projects.map((p) => p.color.toUpperCase()));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[projects.length % PALETTE.length];
}
