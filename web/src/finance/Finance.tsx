import { useCallback, useEffect, useState } from 'react';
import { addMonths, monthOf, type FinBill, type FinCategory, type FinSummary, type Month } from '../../../shared/finance';
import { messageOf } from '../api';
import { fin } from './api';
import { Bills } from './Bills';
import { Entries } from './Entries';
import { FinSettingsPage } from './FinSettings';
import { ImportPage } from './ImportPage';
import { Overview } from './Overview';
import { Start, StartSteps, startStep } from './Start';
import './finance.css';

// Página de finanças: resumo (livre, resultado, dívida e caixa), contas a pagar, lançamentos,
// importação e ajustes. Quem ainda não começou vê o começo guiado no lugar das abas.
// Tudo o que é de finanças mora nesta pasta.

type Tab = 'resumo' | 'contas' | 'lancamentos' | 'importar' | 'ajustes';

const TABS: { id: Tab; label: string }[] = [
  { id: 'resumo', label: 'Resumo' },
  { id: 'contas', label: 'Contas' },
  { id: 'lancamentos', label: 'Lançamentos' },
  { id: 'importar', label: 'Importar' },
  { id: 'ajustes', label: 'Ajustes' },
];

/** "#/financas/lancamentos/sem-categoria" -> aba "lancamentos", detalhe "sem-categoria". */
function routeFromHash(): { tab: Tab; part: string; detail: string } {
  const [, , part = '', detail = ''] = window.location.hash.split('/');
  return { tab: TABS.some((t) => t.id === part) ? (part as Tab) : 'resumo', part, detail };
}

/**
 * O módulo existe para esta conta? Nulo enquanto a resposta não chega. Para quem não tem acesso,
 * o servidor responde como rota inexistente.
 */
export function useFinanceEnabled(active: boolean): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    if (!active) {
      setEnabled(null);
      return;
    }
    let alive = true;
    fin
      .enabled()
      .then((r) => alive && setEnabled(r.enabled))
      .catch(() => alive && setEnabled(false));
    return () => {
      alive = false;
    };
  }, [active]);
  return enabled;
}

export interface FinanceData {
  summary: FinSummary;
  categories: FinCategory[];
  bills: FinBill[];
  /** Mês mostrado nas telas que têm navegação por mês. */
  month: Month;
  minMonth: Month;
  maxMonth: Month;
  setMonth: (month: Month) => void;
  /** Busca tudo de novo depois de uma mudança. */
  reload: () => Promise<void>;
}

export function Finance() {
  const [route, setRoute] = useState(routeFromHash);
  const [month, setMonth] = useState<Month | undefined>(undefined);
  const [summary, setSummary] = useState<FinSummary | null>(null);
  const [categories, setCategories] = useState<FinCategory[]>([]);
  const [bills, setBills] = useState<FinBill[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const load = useCallback(async (m: Month | undefined) => {
    setLoading(true);
    try {
      const [s, c, b] = await Promise.all([fin.summary(m), fin.categories(), fin.bills()]);
      setSummary(s);
      setCategories(c.categories);
      setBills(b.bills);
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(month);
  }, [load, month]);

  const reload = useCallback(() => load(month), [load, month]);

  if (!summary) {
    return (
      <div className="page fin-root">
        <header className="page-head">
          <h1>Finanças</h1>
        </header>
        <div className="state" role="status">
          {error ? (
            <>
              <p>{error}</p>
              <button type="button" className="btn primary" onClick={() => void reload()}>
                Tentar de novo
              </button>
            </>
          ) : (
            <p>Abrindo as suas finanças…</p>
          )}
        </div>
      </div>
    );
  }

  const startMonth = monthOf(summary.settings.startDate);
  const current = monthOf(summary.today) < startMonth ? startMonth : monthOf(summary.today);
  const data: FinanceData = {
    summary,
    categories,
    bills,
    month: summary.month.month,
    minMonth: startMonth,
    maxMonth: addMonths(current, 12),
    setMonth,
    reload,
  };

  // Quem ainda não concluiu o começo guiado vê os passos no lugar das abas.
  if (!summary.settings.setupDone) {
    return (
      <div className={`page fin-root${loading ? ' fin-loading' : ''}`}>
        <header className="page-head fin-head">
          <h1>Finanças</h1>
          <StartSteps step={startStep(route.part, route.detail)} />
        </header>
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        <Start data={data} part={route.part} detail={route.detail} />
      </div>
    );
  }

  return (
    <div className={`page fin-root${route.tab === 'resumo' ? ' wide' : ''}${loading ? ' fin-loading' : ''}`}>
      <header className="page-head fin-head">
        <h1>Finanças</h1>
        <nav className="fin-tabs" aria-label="Partes de Finanças">
          {TABS.map((t) => (
            <a
              key={t.id}
              href={t.id === 'resumo' ? '#/financas' : `#/financas/${t.id}`}
              className={route.tab === t.id ? 'active' : ''}
              aria-current={route.tab === t.id ? 'page' : undefined}
            >
              {t.label}
              {t.id === 'lancamentos' && summary.pending.uncategorized > 0 && (
                <span className="fin-count" aria-label={`${summary.pending.uncategorized} sem categoria`}>
                  {summary.pending.uncategorized}
                </span>
              )}
            </a>
          ))}
        </nav>
      </header>

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}

      {route.tab === 'resumo' && <Overview data={data} />}
      {route.tab === 'contas' && <Bills data={data} />}
      {route.tab === 'lancamentos' && <Entries data={data} onlyUncategorized={route.detail === 'sem-categoria'} />}
      {route.tab === 'importar' && <ImportPage data={data} />}
      {route.tab === 'ajustes' && <FinSettingsPage data={data} />}
    </div>
  );
}
