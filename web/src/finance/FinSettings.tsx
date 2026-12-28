import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatMoney, startDateLimits, type FinCategory, type FinRule } from '../../../shared/finance';
import { messageOf } from '../api';
import { Icon } from '../components/Icon';
import { fin, type SettingsInput } from './api';
import type { FinanceData } from './Finance';
import { MoneyInput } from './ui';

// Ajustes de finanças: o começo do controle, os dias do cartão e do salário, a estimativa do
// dia a dia, as categorias e as regras que o sistema aprendeu.

const KIND_LABEL: Record<FinCategory['kind'], string> = {
  despesa: 'Gastos',
  receita: 'Entradas',
  transferencia: 'Não contam (transferências)',
};

function SettingsForm({ data }: { data: FinanceData }) {
  const { settings, cash, today } = data.summary;
  const limits = startDateLimits(today);
  const [startDate, setStartDate] = useState(settings.startDate);
  const [opening, setOpening] = useState<number | null>(settings.openingSet ? settings.openingBalance : null);
  const [closingDay, setClosingDay] = useState(String(settings.closingDay));
  const [dueDay, setDueDay] = useState(String(settings.dueDay));
  const [salaryDay, setSalaryDay] = useState(String(settings.salaryDay));
  const [ownEstimate, setOwnEstimate] = useState(settings.everydayEstimate !== null);
  const [estimate, setEstimate] = useState<number | null>(settings.everydayEstimate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (ownEstimate && estimate === null) {
      setError('Informe o gasto do dia a dia por mês, ou escolha usar a média.');
      return;
    }
    const body: SettingsInput = {
      startDate,
      closingDay: Number(closingDay),
      dueDay: Number(dueDay),
      salaryDay: Number(salaryDay),
      everydayEstimate: ownEstimate ? estimate : null,
    };
    // O saldo só vai quando foi preenchido: campo vazio não vira "saldo zero".
    if (opening !== null) body.openingBalance = opening;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await fin.updateSettings(body);
      await data.reload();
      setSaved(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  /** Volta para o começo guiado, com tudo o que já foi informado no lugar. */
  const redo = async () => {
    setBusy(true);
    setError(null);
    try {
      await fin.updateSettings({ setupDone: false });
      window.location.hash = '#/financas/comeco/1';
      await data.reload();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const average = cash.everyday.auto
    ? cash.everyday.monthly
    : null;

  return (
    <form className="card" onSubmit={(e) => void submit(e)}>
      <h2>Começo do controle</h2>
      <div className="field-row">
        <label className="field">
          <span>Dia em que o controle começa</span>
          <input
            className="input"
            type="date"
            value={startDate}
            min={limits.min < settings.startDate ? limits.min : settings.startDate}
            max={limits.max}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Saldo da conta nesse dia</span>
          <MoneyInput value={opening} onChange={setOpening} />
        </label>
      </div>
      <p className="card-text">
        Nada de antes desse dia entra nos gráficos. No saldo, use o valor do começo do dia e some o que estiver na
        aplicação automática do banco (BB Rende Fácil): para o controle, é o mesmo dinheiro.
      </p>

      <h2>Cartão e salário</h2>
      <div className="field-row">
        <label className="field">
          <span>A fatura fecha no dia</span>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            value={closingDay}
            onChange={(e) => setClosingDay(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>A fatura vence no dia</span>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            value={dueDay}
            onChange={(e) => setDueDay(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>O salário cai no dia</span>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            value={salaryDay}
            onChange={(e) => setSalaryDay(e.target.value)}
            required
          />
        </label>
      </div>

      <h2>Gastos do dia a dia na projeção</h2>
      <p className="card-text">
        Mercado, restaurante, combustível: o que não é conta cadastrada nem parcela. A projeção do caixa desconta uma
        estimativa desses gastos nos dias que ainda vêm.
      </p>
      <div className="segmented" role="group" aria-label="De onde vem a estimativa">
        <button type="button" aria-pressed={!ownEstimate} onClick={() => setOwnEstimate(false)}>
          Usar a média dos últimos meses
        </button>
        <button type="button" aria-pressed={ownEstimate} onClick={() => setOwnEstimate(true)}>
          Informar um valor
        </button>
      </div>
      {ownEstimate ? (
        <label className="field">
          <span>Gasto do dia a dia por mês</span>
          <MoneyInput value={estimate} onChange={setEstimate} />
        </label>
      ) : (
        <p className="card-text">
          {cash.everyday.months > 0 && average !== null
            ? `Média de hoje: ${formatMoney(average)} por mês (${
                cash.everyday.months === 1 ? 'último mês importado' : `últimos ${cash.everyday.months} meses importados`
              }).`
            : cash.everyday.months > 0
              ? 'A média é calculada com os últimos meses importados.'
              : 'Ainda não há meses importados para calcular a média; por enquanto a projeção não desconta nada.'}
        </p>
      )}

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="alert ok" role="status">
          Ajustes salvos.
        </p>
      )}
      <div className="fin-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          Salvar ajustes
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void redo()}>
          Refazer o passo a passo do começo
        </button>
      </div>
    </form>
  );
}

function CategoryRow({ category, data }: { category: FinCategory; data: FinanceData }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(category.name);
  const [error, setError] = useState<string | null>(null);

  const send = async (body: { name?: string; archived?: boolean }) => {
    setError(null);
    try {
      await fin.updateCategory(category.id, body);
      await data.reload();
      setRenaming(false);
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <li className={category.archived ? 'done' : ''}>
      {renaming ? (
        <form
          className="fin-inline"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ name });
          }}
        >
          <input
            className="input compact"
            value={name}
            maxLength={40}
            aria-label="Nome da categoria"
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn small primary">
            Salvar
          </button>
          <button type="button" className="btn small ghost" onClick={() => setRenaming(false)}>
            Cancelar
          </button>
        </form>
      ) : (
        <>
          <span className="fin-row-main">
            {category.name}
            {category.system && <span className="tag">usada pelo sistema</span>}
            {category.archived && <span className="tag">arquivada</span>}
            {error && <small className="fin-error">{error}</small>}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Renomear ${category.name}`}
            onClick={() => {
              setName(category.name);
              setRenaming(true);
            }}
          >
            <Icon name="lapis" size={18} />
          </button>
          {!category.system && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => void send({ archived: !category.archived })}
            >
              {category.archived ? 'Reativar' : 'Arquivar'}
            </button>
          )}
        </>
      )}
    </li>
  );
}

function Categories({ data }: { data: FinanceData }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<FinCategory['kind']>('despesa');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fin.createCategory({ name, kind });
      setName('');
      await data.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Categorias</h2>
      {(Object.keys(KIND_LABEL) as FinCategory['kind'][]).map((k) => (
        <div key={k}>
          <h3>{KIND_LABEL[k]}</h3>
          <ul className="fin-rows">
            {data.categories
              .filter((c) => c.kind === k)
              .map((c) => (
                <CategoryRow key={c.id} category={c} data={data} />
              ))}
          </ul>
        </div>
      ))}
      <form className="fin-inline" onSubmit={(e) => void add(e)}>
        <input
          className="input compact"
          value={name}
          maxLength={40}
          placeholder="Nova categoria"
          aria-label="Nome da nova categoria"
          onChange={(e) => setName(e.target.value)}
          required
        />
        <select
          className="input compact"
          value={kind}
          aria-label="Tipo da nova categoria"
          onChange={(e) => setKind(e.target.value as FinCategory['kind'])}
        >
          <option value="despesa">Gasto</option>
          <option value="receita">Entrada</option>
          <option value="transferencia">Não conta</option>
        </select>
        <button type="submit" className="btn small" disabled={busy}>
          Criar
        </button>
      </form>
      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** "=IFOOD" -> igual a IFOOD; "^UBER" -> começa com UBER; "POSTO" -> contém POSTO. */
function describeRule(pattern: string): string {
  if (pattern.startsWith('=')) return `igual a "${pattern.slice(1)}"`;
  if (pattern.startsWith('^')) return `começa com "${pattern.slice(1)}"`;
  return `contém "${pattern}"`;
}

function Rules({ data }: { data: FinanceData }) {
  const [rules, setRules] = useState<FinRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = new Map(data.categories.map((c) => [c.id, c.name]));

  const load = useCallback(async () => {
    try {
      setRules((await fin.rules()).rules);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (id: string) => {
    setError(null);
    try {
      await fin.deleteRule(id);
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const learned = (rules ?? []).filter((r) => r.learned);
  const builtIn = (rules ?? []).filter((r) => !r.learned);

  const list = (items: FinRule[]) => (
    <ul className="fin-rows">
      {items.map((r) => (
        <li key={r.id}>
          <span className="fin-row-main">
            {describeRule(r.pattern)}
            <small>
              vira {names.get(r.categoryId) ?? 'categoria apagada'}
              {r.scope ? ` · só ${r.scope === 'cartao' ? 'no cartão' : 'na conta'}` : ''}
            </small>
          </span>
          <button type="button" className="btn small ghost" onClick={() => void remove(r.id)}>
            Esquecer
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="card">
      <h2>Regras de categoria</h2>
      <p className="card-text">
        Toda vez que você escolhe a categoria de um lançamento, o sistema guarda a regra para os próximos iguais.
      </p>
      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      {rules === null ? (
        <p className="card-text">Carregando…</p>
      ) : (
        <>
          <h3>Aprendidas com você ({learned.length})</h3>
          {learned.length === 0 ? <p className="card-text">Nenhuma ainda.</p> : list(learned)}
          <details className="fin-table">
            <summary>Regras que já vêm prontas ({builtIn.length})</summary>
            {list(builtIn)}
          </details>
        </>
      )}
    </section>
  );
}

export function FinSettingsPage({ data }: { data: FinanceData }) {
  return (
    <>
      <SettingsForm data={data} />
      <Categories data={data} />
      <Rules data={data} />
    </>
  );
}
