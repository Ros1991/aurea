import { useEffect, useState } from 'react';
import { formatMoney, monthName, monthShort, type CategoryReport, type CategoryReportRow } from '../../../shared/finance';
import { messageOf } from '../api';
import { fin } from './api';
import { BarList, ColumnChart, type BarRow, type Column } from './charts';
import type { FinanceData } from './Finance';
import { MonthNav, monthTitle } from './ui';

// Relatórios: para onde foi o dinheiro do mês, por categoria, o gasto mês a mês e o que já se
// sabe dos próximos meses.

/** "à vista R$ 300,00 · contas R$ 850,00": só quando a categoria não é feita apenas de compras à vista. */
function partsOf(row: CategoryReportRow): string | undefined {
  if (row.installments === 0 && row.bills === 0) return undefined;
  return [
    row.spot !== 0 && `à vista ${formatMoney(row.spot)}`,
    row.installments !== 0 && `compras parceladas ${formatMoney(row.installments)}`,
    row.bills !== 0 && `contas ${formatMoney(row.bills)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function CategoriesCard({ report }: { report: CategoryReport }) {
  const name = monthName(report.month);
  const before = report.totals.slice(0, -1).slice(-3);
  const average = before.length ? Math.round(before.reduce((a, b) => a + b, 0) / before.length) : null;
  const rows: BarRow[] = report.rows
    .filter((r) => r.amount > 0 || (r.average ?? 0) > 0)
    .map((r) => ({
      key: r.key,
      name: r.name,
      value: r.amount,
      share: r.share > 0 ? `${r.share}%` : undefined,
      reference: r.average,
      detail: partsOf(r),
    }));
  const hasReference = rows.some((r) => r.reference != null && r.reference > 0);
  const loose = report.rows.find((r) => r.key === '' && r.amount > 0);

  return (
    <section className="card">
      <h2>Para onde foi o dinheiro em {name}</h2>
      <div className="fin-stats">
        <div className="fin-stat">
          <p className="fin-stat-label">Gasto no mês</p>
          <p className="fin-stat-value big">{formatMoney(report.total)}</p>
          {report.income > 0 && (
            <p className="fin-stat-note">
              {Math.round((report.total * 100) / report.income)}% do ganho de {formatMoney(report.income)}
            </p>
          )}
        </div>
        {average !== null && (
          <div className="fin-stat">
            <p className="fin-stat-label">
              {before.length === 1 ? 'Mês anterior' : `Média dos ${before.length} meses anteriores`}
            </p>
            <p className="fin-stat-value">{formatMoney(average)}</p>
            <p className="fin-stat-note">
              {report.total === average
                ? 'igual a este mês'
                : report.total > average
                  ? `este mês está ${formatMoney(report.total - average)} acima`
                  : `este mês está ${formatMoney(average - report.total)} abaixo`}
            </p>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="card-text">Nenhum gasto em {name} até agora.</p>
      ) : (
        <>
          <h3>Por categoria</h3>
          <BarList rows={rows} referenceLabel={hasReference ? 'média' : undefined} />
          {hasReference && (
            <p className="fin-legend">
              <span className="fin-key pos" /> este mês <span className="fin-key mark" /> média dos meses anteriores
            </p>
          )}
        </>
      )}
      {loose && (
        <p className="card-text">
          {formatMoney(loose.amount)} ainda estão sem categoria.{' '}
          <a href="#/financas/lancamentos/sem-categoria">Classificar</a>
        </p>
      )}
      <p className="card-text">
        Pela data da compra: a compra parcelada entra inteira no mês em que foi feita, e as contas entram no mês a
        que pertencem. A soma é o gasto do mês que aparece no Resumo.
      </p>
    </section>
  );
}

function HistoryCard({ report }: { report: CategoryReport }) {
  const columns: Column[] = report.months.map((m, i) => ({
    key: m,
    label: monthShort(m),
    title: `${monthName(m)} de ${m.slice(0, 4)}`,
    value: report.totals[i],
    rows: [{ label: 'gasto no mês', value: report.totals[i], strong: true }],
  }));
  return (
    <section className="card">
      <h2>Gasto mês a mês</h2>
      {columns.length >= 2 ? (
        <>
          <ColumnChart columns={columns} label="Gasto total de cada mês" height={200} plain />
          <details className="fin-table">
            <summary>Ver em tabela</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Mês</th>
                  <th scope="col">Gasto</th>
                </tr>
              </thead>
              <tbody>
                {report.months.map((m, i) => (
                  <tr key={m}>
                    <th scope="row">{monthShort(m)}</th>
                    <td>{formatMoney(report.totals[i])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <p className="card-text">O gráfico aparece quando houver dois meses para comparar.</p>
      )}
    </section>
  );
}

/** Reais inteiros, para a tabela dos próximos meses caber no celular: é previsão, os centavos não ajudam. */
const whole = (cents: number) => Math.round(cents / 100).toLocaleString('pt-BR');

function OutlookCard({ data }: { data: FinanceData }) {
  const { outlook } = data.summary;
  const hasSaving = outlook.some((o) => o.saving !== 0);
  const columns: Column[] = outlook.map((o) => ({
    key: o.month,
    label: monthShort(o.month),
    title: `${monthName(o.month)} de ${o.month.slice(0, 4)}`,
    value: o.budget,
    rows: [
      { label: 'para o dia a dia', value: o.budget, strong: true },
      { label: 'ganho previsto', value: o.income },
      { label: 'contas', value: o.bills },
      { label: 'parcelas', value: o.parcels },
      ...(hasSaving ? [{ label: 'guardar', value: o.saving }] : []),
    ],
  }));
  return (
    <section className="card">
      <h2>Os próximos meses</h2>
      <p className="card-text">
        Quanto sobra para o dia a dia em cada mês, pelo que já se sabe hoje: o salário previsto, as contas
        cadastradas, as parcelas já compradas{hasSaving ? ' e o que você decidiu guardar' : ''}.
      </p>
      <ColumnChart columns={columns} label="Quanto sobra para o dia a dia em cada um dos próximos meses" height={200} plain />
      <div className="fin-scroll">
        <table className="fin-grid-table">
          <thead>
            <tr>
              <th scope="col">Mês</th>
              <th scope="col">Dia a dia</th>
              <th scope="col">Ganho</th>
              <th scope="col">Contas</th>
              <th scope="col">Parcelas</th>
              {hasSaving && <th scope="col">Guardar</th>}
            </tr>
          </thead>
          <tbody>
            {outlook.map((o) => (
              <tr key={o.month}>
                <th scope="row">{monthShort(o.month)}</th>
                <td className={o.budget < 0 ? 'strong neg' : 'strong'}>{whole(o.budget)}</td>
                <td>{whole(o.income)}</td>
                <td>{whole(o.bills)}</td>
                <td>{whole(o.parcels)}</td>
                {hasSaving && <td>{whole(o.saving)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="card-text">
        Em reais, sem os centavos. O que sobra para o dia a dia é o ganho menos as contas, as parcelas
        {hasSaving ? ' e o que vai ser guardado' : ''}. Uma compra parcelada nova diminui o que sobra nos meses das
        parcelas; para testar antes de comprar, pergunte à Áurea: "posso comprar uma TV de 3 mil em 10 vezes?".
      </p>
    </section>
  );
}

export function Reports({ data }: { data: FinanceData }) {
  const { month, rev } = data;
  const [report, setReport] = useState<CategoryReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fin
      .report(month)
      .then((r) => {
        if (!alive) return;
        setReport(r.report);
        setError(null);
      })
      .catch((err) => alive && setError(messageOf(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [month, rev]);

  return (
    <>
      <div className="fin-filter">
        <MonthNav month={month} min={data.minMonth} max={data.maxMonth} onChange={data.setMonth} />
        <span className="card-text">{monthTitle(month)} por categoria</span>
      </div>
      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      {report === null ? (
        !error && (
          <section className="card">
            <p className="card-text">Carregando…</p>
          </section>
        )
      ) : (
        <div className={loading ? 'fin-grid fin-busy' : 'fin-grid'}>
          <CategoriesCard report={report} />
          <div className="fin-stack">
            <HistoryCard report={report} />
            <OutlookCard data={data} />
          </div>
        </div>
      )}
    </>
  );
}
