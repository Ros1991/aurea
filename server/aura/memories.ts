import { randomBytes } from 'node:crypto';
import type { Memory } from '../../shared/types';
import type { Db } from '../db';
import { bad, notFound } from '../http';

// Lembranças: regras e preferências que a pessoa contou à Áurea e que valem nas próximas conversas.

const MAX_MEMORIES = 80;
const MAX_LENGTH = 500;

interface MemoryRow {
  id: string;
  content: string;
  created_at: Date | string;
}

function toMemory(r: MemoryRow): Memory {
  return { id: r.id, content: r.content, createdAt: new Date(r.created_at).toISOString() };
}

export async function listMemories(db: Db, userId: string): Promise<Memory[]> {
  const rows = await db.query<MemoryRow>(
    'SELECT id, content, created_at FROM memories WHERE user_id = $1 ORDER BY created_at, id',
    [userId],
  );
  return rows.map(toMemory);
}

export async function saveMemory(db: Db, userId: string, content: unknown): Promise<Memory> {
  if (typeof content !== 'string' || !content.trim()) throw bad('Escreva o que é para guardar.');
  const text = content.trim().replace(/\s+/g, ' ');
  if (text.length > MAX_LENGTH) throw bad(`Uma lembrança pode ter no máximo ${MAX_LENGTH} caracteres. Resuma.`);

  const existing = await listMemories(db, userId);
  const same = existing.find((m) => m.content.toLowerCase() === text.toLowerCase());
  if (same) return same;
  if (existing.length >= MAX_MEMORIES) {
    throw bad(`Já são ${MAX_MEMORIES} lembranças guardadas. Esqueça alguma que não vale mais antes de guardar outra.`);
  }
  // Identificador curto: é a Áurea quem o copia de volta na hora de esquecer.
  const rows = await db.query<MemoryRow>(
    'INSERT INTO memories (id, user_id, content) VALUES ($1, $2, $3) RETURNING id, content, created_at',
    [randomBytes(5).toString('hex'), userId, text],
  );
  return toMemory(rows[0]);
}

export async function deleteMemory(db: Db, userId: string, id: unknown): Promise<Memory> {
  if (typeof id !== 'string' || !id) throw bad('Informe o id da lembrança.');
  const rows = await db.query<MemoryRow>(
    'DELETE FROM memories WHERE id = $1 AND user_id = $2 RETURNING id, content, created_at',
    [id, userId],
  );
  if (!rows[0]) throw notFound('Essa lembrança não existe mais.');
  return toMemory(rows[0]);
}
