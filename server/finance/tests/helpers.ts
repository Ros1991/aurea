import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import type { FinEntry, ImportResult } from '../../../shared/finance';
import type { Db } from '../../db';
import { migrate } from '../../migrations';
import { listEntries } from '../entries';
import { parseBankFile } from '../import';
import { applyImport } from '../importer';
import { afterChange } from '../routes';
import { ensureSetup, listCategories } from '../store';

// Apoio dos testes do módulo financeiro. Os arquivos em fixtures/ são inventados
// (ver gerar-exemplos.mjs): nenhum dado real de banco entra no repositório.

export function fixture(name: string): Uint8Array {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
}

/** Banco em memória, com as migrações da agenda e das finanças aplicadas. */
export async function testDb(): Promise<Db> {
  const lite = new PGlite();
  await lite.waitReady;
  const db: Db = {
    kind: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await lite.query(sql, params);
      return result.rows as T[];
    },
    async exec(sql: string) {
      await lite.exec(sql);
    },
    async close() {
      await lite.close();
    },
  };
  // As migrações avisam no console a cada passo; nos testes isso é só ruído.
  const log = console.log;
  console.log = () => undefined;
  try {
    await migrate(db);
  } finally {
    console.log = log;
  }
  return db;
}

export async function addUser(db: Db, email: string): Promise<string> {
  const id = randomUUID();
  await db.query('INSERT INTO users (id, email, name) VALUES ($1, $2, $3)', [id, email, 'Pessoa de Teste']);
  return id;
}

export async function categoryId(db: Db, userId: string, name: string): Promise<string> {
  const found = (await listCategories(db, userId)).find((c) => c.name === name);
  if (!found) throw new Error(`categoria não encontrada: ${name}`);
  return found.id;
}

/** Importa um arquivo de exemplo como a tela faz: lê, grava e reconhece os pagamentos. */
export async function importFixture(
  db: Db,
  userId: string,
  name: string,
  today: string,
  invoiceMonth?: string,
): Promise<ImportResult> {
  const settings = await ensureSetup(db, userId, today);
  const result = await applyImport(db, userId, settings, parseBankFile(fixture(name)), { fileName: name, invoiceMonth });
  result.billsPaid = await afterChange(db, userId, settings, today);
  return result;
}

/** Todos os lançamentos de alguns meses, para os testes procurarem um pelo texto. */
export async function entriesOf(db: Db, userId: string, ...months: string[]): Promise<FinEntry[]> {
  const lists = await Promise.all(months.map((month) => listEntries(db, userId, { month })));
  return lists.flat();
}

export function find(entries: FinEntry[], text: string): FinEntry {
  const found = entries.filter((e) => e.description.includes(text));
  if (found.length !== 1) throw new Error(`esperava um lançamento com "${text}", achei ${found.length}`);
  return found[0];
}
