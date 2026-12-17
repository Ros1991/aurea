import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { config } from './config';

/**
 * Acesso ao banco. Em produção é o PostgreSQL do Railway; no desenvolvimento, sem DATABASE_URL,
 * é um Postgres embutido (PGlite) salvo em .data/, para não exigir instalação nenhuma.
 */
export interface Db {
  kind: 'postgres' | 'pglite';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Executa vários comandos de uma vez, sem parâmetros (usado nas migrações). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function openDb(): Promise<Db> {
  if (config.databaseUrl) {
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
    pool.on('error', (err) => console.error('[banco] erro em conexão ociosa:', err.message));
    await pool.query('SELECT 1');
    return {
      kind: 'postgres',
      async query<T>(sql: string, params: unknown[] = []) {
        const result = await pool.query(sql, params);
        return result.rows as T[];
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
      },
    };
  }

  if (config.isProd) {
    throw new Error('DATABASE_URL não está definida. Em produção o servidor precisa de um PostgreSQL.');
  }

  const { PGlite } = await import('@electric-sql/pglite');
  mkdirSync('.data', { recursive: true });
  const lite = new PGlite('.data/pglite');
  await lite.waitReady;
  return {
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
}
