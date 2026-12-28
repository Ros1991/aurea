import type { Db } from '../db';

// Tabelas do módulo financeiro. Todas começam com "fin_" e só fazem referência às tabelas da agenda;
// nenhuma tabela da agenda é alterada. Valores em dinheiro são centavos inteiros (negativo = saída).
//
// As migrações daqui têm numeração própria, a partir de 1001, na mesma tabela schema_migrations.
// Assim elas rodam sempre depois das migrações da agenda e não disputam número com elas.
// Nunca edite uma migração já aplicada: acrescente outra no fim.
const FIRST_VERSION = 1001;

const DATE = `'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;
const MONTH = `'^[0-9]{4}-[0-9]{2}$'`;

const FINANCE_MIGRATIONS: string[] = [
  `
  CREATE TABLE fin_settings (
    user_id           TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    start_date        TEXT NOT NULL CHECK (start_date ~ ${DATE}),
    opening_balance   INTEGER NOT NULL DEFAULT 0,
    opening_set       BOOLEAN NOT NULL DEFAULT FALSE,
    setup_done        BOOLEAN NOT NULL DEFAULT FALSE,
    closing_day       INTEGER NOT NULL DEFAULT 10 CHECK (closing_day BETWEEN 1 AND 28),
    due_day           INTEGER NOT NULL DEFAULT 20 CHECK (due_day BETWEEN 1 AND 28),
    salary_day        INTEGER NOT NULL DEFAULT 10 CHECK (salary_day BETWEEN 1 AND 28),
    everyday_estimate INTEGER CHECK (everyday_estimate >= 0),
    project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE fin_categories (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('despesa', 'receita', 'transferencia')),
    system     TEXT CHECK (system IN ('salario', 'fatura', 'aplicacao', 'transferencia')),
    position   INTEGER NOT NULL DEFAULT 0,
    archived   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX fin_categories_user_name ON fin_categories (user_id, lower(name));

  CREATE TABLE fin_rules (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pattern     TEXT NOT NULL,
    scope       TEXT NOT NULL DEFAULT '' CHECK (scope IN ('', 'conta', 'cartao')),
    category_id TEXT NOT NULL REFERENCES fin_categories(id) ON DELETE CASCADE,
    learned     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX fin_rules_user_pattern ON fin_rules (user_id, pattern, scope);

  CREATE TABLE fin_imports (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('fatura', 'extrato')),
    format     TEXT NOT NULL,
    file_name  TEXT NOT NULL DEFAULT '',
    added      INTEGER NOT NULL DEFAULT 0,
    duplicates INTEGER NOT NULL DEFAULT 0,
    known_until TEXT CHECK (known_until ~ ${DATE}),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX fin_imports_user ON fin_imports (user_id, created_at);

  CREATE TABLE fin_installments (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    description   TEXT NOT NULL,
    match_key     TEXT NOT NULL,
    purchase_date TEXT NOT NULL CHECK (purchase_date ~ ${DATE}),
    parcels       INTEGER NOT NULL CHECK (parcels BETWEEN 2 AND 240),
    parcel_amount INTEGER NOT NULL CHECK (parcel_amount > 0),
    first_invoice TEXT NOT NULL CHECK (first_invoice ~ ${MONTH}),
    category_id   TEXT REFERENCES fin_categories(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX fin_installments_user ON fin_installments (user_id, purchase_date);

  CREATE TABLE fin_bills (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('fixa', 'variavel', 'anual')),
    amount      INTEGER NOT NULL CHECK (amount >= 0),
    due_day     INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
    due_month   INTEGER CHECK (due_month BETWEEN 1 AND 12),
    first_month TEXT NOT NULL CHECK (first_month ~ ${MONTH}),
    last_month  TEXT CHECK (last_month ~ ${MONTH}),
    pay_with    TEXT NOT NULL DEFAULT 'conta' CHECK (pay_with IN ('conta', 'cartao')),
    pattern     TEXT NOT NULL DEFAULT '',
    category_id TEXT REFERENCES fin_categories(id) ON DELETE SET NULL,
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX fin_bills_user ON fin_bills (user_id);

  CREATE TABLE fin_bill_months (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bill_id     TEXT NOT NULL REFERENCES fin_bills(id) ON DELETE CASCADE,
    month       TEXT NOT NULL CHECK (month ~ ${MONTH}),
    due_date    TEXT NOT NULL CHECK (due_date ~ ${DATE}),
    amount      INTEGER CHECK (amount >= 0),
    paid_manual BOOLEAN NOT NULL DEFAULT FALSE,
    skipped     BOOLEAN NOT NULL DEFAULT FALSE,
    task_id     TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    task_made   BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (bill_id, month)
  );
  CREATE INDEX fin_bill_months_user ON fin_bill_months (user_id, month);

  CREATE TABLE fin_invoices (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month        TEXT NOT NULL CHECK (month ~ ${MONTH}),
    due_date     TEXT NOT NULL CHECK (due_date ~ ${DATE}),
    closed       BOOLEAN NOT NULL DEFAULT FALSE,
    stated_total INTEGER,
    paid_manual  BOOLEAN NOT NULL DEFAULT FALSE,
    task_id      TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    task_made    BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (user_id, month)
  );

  CREATE TABLE fin_entries (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source          TEXT NOT NULL CHECK (source IN ('conta', 'cartao')),
    date            TEXT NOT NULL CHECK (date ~ ${DATE}),
    posted_on       TEXT CHECK (posted_on ~ ${DATE}),
    invoice_month   TEXT CHECK (invoice_month ~ ${MONTH}),
    description     TEXT NOT NULL,
    match_key       TEXT NOT NULL,
    amount          INTEGER NOT NULL,
    category_id     TEXT REFERENCES fin_categories(id) ON DELETE SET NULL,
    category_manual BOOLEAN NOT NULL DEFAULT FALSE,
    installment_id  TEXT REFERENCES fin_installments(id) ON DELETE SET NULL,
    parcel          INTEGER,
    bill_month_id   TEXT REFERENCES fin_bill_months(id) ON DELETE SET NULL,
    no_bill         BOOLEAN NOT NULL DEFAULT FALSE,
    invoice_paid    TEXT CHECK (invoice_paid ~ ${MONTH}),
    bank_section    TEXT NOT NULL DEFAULT '',
    dedup_key       TEXT NOT NULL,
    import_id       TEXT REFERENCES fin_imports(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX fin_entries_dedup ON fin_entries (user_id, dedup_key);
  CREATE INDEX fin_entries_user_date ON fin_entries (user_id, date);

  CREATE TABLE fin_salaries (
    user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month    TEXT NOT NULL CHECK (month ~ ${MONTH}),
    forecast INTEGER NOT NULL CHECK (forecast >= 0),
    PRIMARY KEY (user_id, month)
  );

  CREATE TABLE fin_alerts (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key     TEXT NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
  )
  `,
  // 1002: anotações feitas à mão (antes de o banco mostrar a compra) e metas com reserva.
  `
  ALTER TABLE fin_entries ADD COLUMN manual BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE fin_installments ADD COLUMN manual BOOLEAN NOT NULL DEFAULT FALSE;

  CREATE TABLE fin_goals (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('reserva', 'meta')),
    name         TEXT NOT NULL,
    target       INTEGER NOT NULL DEFAULT 0 CHECK (target >= 0),
    months       INTEGER CHECK (months BETWEEN 1 AND 36),
    target_month TEXT CHECK (target_month ~ ${MONTH}),
    monthly      INTEGER NOT NULL DEFAULT 0 CHECK (monthly >= 0),
    archived     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX fin_goals_user ON fin_goals (user_id);
  CREATE UNIQUE INDEX fin_goals_reserva ON fin_goals (user_id) WHERE kind = 'reserva';

  CREATE TABLE fin_goal_moves (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    goal_id    TEXT NOT NULL REFERENCES fin_goals(id) ON DELETE CASCADE,
    date       TEXT NOT NULL CHECK (date ~ ${DATE}),
    amount     INTEGER NOT NULL CHECK (amount <> 0),
    note       TEXT NOT NULL DEFAULT '',
    opening    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX fin_goal_moves_user ON fin_goal_moves (user_id, date)
  `,
];

/** Aplica as migrações do módulo financeiro. Roda depois das migrações da agenda. */
export async function migrateFinance(db: Db): Promise<void> {
  const rows = await db.query<{ version: number }>('SELECT version FROM schema_migrations WHERE version >= $1', [
    FIRST_VERSION,
  ]);
  const applied = new Set(rows.map((r) => r.version));
  for (let i = 0; i < FINANCE_MIGRATIONS.length; i++) {
    const version = FIRST_VERSION + i;
    if (applied.has(version)) continue;
    await db.exec(`${FINANCE_MIGRATIONS[i]};\nINSERT INTO schema_migrations (version) VALUES (${version});`);
    console.log(`[banco] migração ${version} (finanças) aplicada`);
  }
}
