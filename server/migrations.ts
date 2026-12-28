import type { Db } from './db';
import { migrateFinance } from './finance/schema';

// Cada item é uma migração. Nunca edite uma migração já aplicada: acrescente outra no fim.
// Datas ficam como texto AAAA-MM-DD e horários como HH:MM: é a hora "de parede" da agenda,
// que não muda com o fuso. O fuso de cada pessoa entra só na hora de calcular os avisos.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id              TEXT PRIMARY KEY,
    google_sub      TEXT UNIQUE,
    email           TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    picture         TEXT,
    timezone        TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    notify_lead_min INTEGER NOT NULL DEFAULT 0,
    morning_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    morning_time    TEXT NOT NULL DEFAULT '07:00',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE projects (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    grp         TEXT NOT NULL CHECK (grp IN ('trabalho', 'pessoal', 'tempo')),
    color       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    notify      BOOLEAN NOT NULL DEFAULT TRUE,
    archived    BOOLEAN NOT NULL DEFAULT FALSE,
    position    INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX projects_user_name ON projects (user_id, lower(name));

  CREATE TABLE tasks (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date       TEXT NOT NULL CHECK (date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    end_date   TEXT CHECK (end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    start_time TEXT CHECK (start_time ~ '^[0-9]{2}:[0-9]{2}$'),
    end_time   TEXT CHECK (end_time ~ '^[0-9]{2}:[0-9]{2}$'),
    shift      TEXT CHECK (shift IN ('manha', 'tarde', 'noite')),
    title      TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    done       BOOLEAN NOT NULL DEFAULT FALSE,
    done_at    TIMESTAMPTZ,
    note       TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX tasks_user_date ON tasks (user_id, date);

  CREATE TABLE push_subscriptions (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint        TEXT NOT NULL UNIQUE,
    p256dh          TEXT NOT NULL,
    auth            TEXT NOT NULL,
    user_agent      TEXT NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_success_at TIMESTAMPTZ,
    last_error      TEXT
  );
  CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);

  CREATE TABLE notification_log (
    key     TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE app_config (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )
  `,
  `
  CREATE TABLE chat_messages (
    seq           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id            TEXT NOT NULL UNIQUE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role          TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content       TEXT NOT NULL,
    actions       TEXT NOT NULL DEFAULT '[]',
    model         TEXT,
    input_tokens  INTEGER,
    output_tokens INTEGER,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX chat_messages_user ON chat_messages (user_id, seq);

  CREATE TABLE memories (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content    TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX memories_user ON memories (user_id, created_at)
  `,

  // 3: contagem de mensagens para o limite diário. Fica fora de chat_messages de propósito:
  // apagar a conversa (ou uma resposta que falhou) não devolve o que já foi gasto com o modelo.
  `
  CREATE TABLE chat_usage (
    seq        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX chat_usage_user ON chat_usage (user_id, created_at)
  `,
];

export async function migrate(db: Db): Promise<void> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version    INTEGER PRIMARY KEY,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
  );
  const rows = await db.query<{ version: number }>('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.version));

  for (let i = 0; i < MIGRATIONS.length; i++) {
    const version = i + 1;
    if (applied.has(version)) continue;
    // Sem BEGIN explícito: vários comandos numa mesma chamada já rodam como uma transação só.
    await db.exec(`${MIGRATIONS[i]};\nINSERT INTO schema_migrations (version) VALUES (${version});`);
    console.log(`[banco] migração ${version} aplicada`);
  }

  // O módulo financeiro tem as próprias migrações, que rodam sempre depois das da agenda.
  // Uma falha nelas não pode impedir a agenda de abrir: fica registrada e só as finanças param.
  try {
    await migrateFinance(db);
  } catch (err) {
    console.error('[banco] falha nas migrações de finanças; a agenda segue funcionando:', err);
  }
}
