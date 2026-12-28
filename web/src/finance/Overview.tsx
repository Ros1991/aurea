import { useState, type ReactNode } from 'react';
import {
  dayMonth,
  formatMoney,
  monthName,
  monthOf,
  monthShort,
  type InvoiceView,
} from '../../../shared/finance';
import { messageOf } from '../api';
import { fin } from './api';
import { BalanceChart, ColumnChart, Meter, type Column } from './charts';
import type { FinanceData } from './Finance';
import { MonthNav, monthTitle } from './ui';

// Resumo: o livre para gastar e o resultado do mês escolhido, o caixa nas datas reais,
// as faturas do cartão e a dívida parcelada.

interface LineProps {
  label: string;
  hint?: ReactNode;
  value: number;
  strong?: boolean;
  /** Mostra o sinal de mais nas entradas. */
  sign?: boolean;
}

function Line({ label, hint, value, strong, sign = true }: LineProps) {
  return (
    <div className={strong ? 'fin-line strong' : 'fin-line'}>
      <dt>
        {label}
        {hint && <small>{hint}</small>}
      </dt>
      <dd>{formatMoney(value, { sign })}</dd>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="fin-stat">
      <p className="fin-stat-label">{label}</p>
      <p className="fin-stat-value">{value}</p>
      {note && <p className="fin-stat-note">{note}</p>}
    </div>
  );
}

function Notices({ data }: { data: FinanceData }) {
  const { settings, pending, cash, today, month } = data.summary;
  const started = today >= settings.startDate;
  return (
    <>
      {!pending.hasData && (
        <section className="card">
          <h2>Para começar</h2>
          <ol className="fin-steps">
            <li>
              Em <a href="#/financas/ajustes">Ajustes</a>, confira o dia em que o controle começa e informe o saldo da
              conta nesse dia.
            </li>
            <li>
              Em <a href="#/financas/contas">Contas</a>, cadastre o que você paga todo mês (condomínio, parcela do
              carro, água) e a previsão do salário.
            </li>
            <li>
              Em <a href="#/financas/importar">Importar</a>, envie a fatura do cartão e o extrato da conta. Os
              pagamentos são reconhecidos sozinhos.
            </li>
          </ol>
        </section>
      )}
      {!started && (
        <p className="alert">
          O controle começa em {dayMonth(settings.startDate)}/{settings.startDate.slice(0, 4)}. Até lá você já pode
          cadastrar as contas e importar os arquivos: nada de antes desse dia entra nos gráficos.
        </p>
      )}
      {month.partialFrom && (
        <p className="alert">
          {monthTitle(month.month)} é um mês parcial: o controle começou em {dayMonth(month.partialFrom)}, e só entram
          os gastos e as contas desse dia em diante. Por isso o livre e o resultado deste mês ficam maiores do que num
          mês inteiro.
        </p>
      )}
      {pending.hasData && !settings.openingSet && (
        <p className="alert">
          Falta informar o saldo da conta em {dayMonth(settings.startDate)}. Sem ele, o caixa parte de zero.{' '}
          <a href="#/financas/ajustes">Informar o saldo</a>
        </p>
      )}
      {cash.negativeOn && (
        <p className="alert erro" role="alert">
          <strong>Atenção:</strong> pela projeção, o saldo da conta fica negativo em {dayMonth(cash.negativeOn)} e
          chega a {formatMoney(cash.lowest.balance)} em {dayMonth(cash.lowest.date)}.
        </p>
      )}
      {pending.uncategorized > 0 && (
        <p className="alert">
          {pending.uncategorized === 1
            ? 'Há 1 lançamento sem categoria.'
            : `Há ${pending.uncategorized} lançamentos sem categoria.`}{' '}
          <a href="#/financas/lancamentos/sem-categoria">Classificar</a>
        </p>
      )}
      {started && pending.daysSinceImport !== null && pending.daysSinceImport >= 7 && (
        <p className="alert">
          Faz {pending.daysSinceImport} dias que você não importa o extrato nem a fatura.{' '}
          <a href="#/financas/importar">Importar agora</a>
        </p>
      )}
    </>
  );
}

function FreeCard({ data }: { data: FinanceData }) {
  const m = data.summary.month;
  const name = monthName(m.month);
  const used = m.budget > 0 ? Math.round((m.spot / m.budget) * 100) : null;

  let sub: string;
  if (m.state === 'passado') sub = m.free >= 0 ? 'Sobrou no mês, já encerrado.' : 'Faltou no mês, já encerrado.';
  else if (m.free < 0) sub = `Você passou ${formatMoney(-m.free)} do que tinha para ${name}.`;
  else if (m.state === 'atual') {
    sub =
      m.daysLeft === 1
        ? 'Hoje é o último dia do mês.'
        : `${formatMoney(m.perDay ?? 0)} por dia nos ${m.daysLeft} dias que faltam.`;
  } else sub = `${formatMoney(m.perDay ?? 0)} por dia, se o mês correr como previsto.`;

  return (
    <section className="card fin-hero">
      <div className="card-head">
        <h2>Livre para gastar</h2>
        <span className="tag">{m.state === 'atual' ? 'mês atual' : m.state === 'futuro' ? 'previsão' : 'encerrado'}</span>
      </div>
      <p className={m.free < 0 ? 'fin-hero-value neg' : 'fin-hero-value'}>{formatMoney(m.free)}</p>
      <p className="fin-hero-sub">{sub}</p>

      <Meter used={m.spot} limit={m.budget} label="Quanto do dinheiro do dia a dia já foi gasto" />
      <p className="card-text">
        {m.budget > 0
          ? `Já gasto no dia a dia: ${formatMoney(m.spot)} de ${formatMoney(m.budget)}${used !== null ? ` (${used}%)` : ''}.`
          : m.income === 0
            ? 'Escreva a previsão do salário na aba Contas para o livre aparecer.'
            : m.saving > 0
              ? 'As contas, as parcelas e o que você decidiu guardar já passam do ganho previsto.'
              : 'As contas e as parcelas do mês já passam do ganho previsto.'}
      </p>

      <dl className="fin-lines">
        <Line
          label={`Salário de ${name}`}
          hint={
            m.salary.real ? (
              'já recebido'
            ) : (
              <>
                previsto para {dayMonth(m.salary.payDate)} · <a href="#/financas/contas">mudar</a>
              </>
            )
          }
          value={m.salary.amount}
        />
        {m.otherIncome !== 0 && <Line label="Outras entradas" value={m.otherIncome} />}
        <Line label="Contas do mês" value={-m.billsTotal} />
        <Line label="Parcelas que contam no mês" value={-m.parcels} />
        {m.saving !== 0 && (
          <Line
            label={m.saving > 0 ? 'Guardar para metas e reserva' : 'Retirado de metas e reserva'}
            hint={<a href="#/financas/metas">ver metas</a>}
            value={-m.saving}
          />
        )}
        <Line label="Para o dia a dia" value={m.budget} strong sign={false} />
        <Line label="Já gasto à vista" value={-m.spot} />
        <Line label="Livre" value={m.free} strong sign={false} />
      </dl>
    </section>
  );
}

function ResultCard({ data }: { data: FinanceData }) {
  const { month: m, series } = data.summary;
  const name = monthName(m.month);
  const delta = m.debtEnd - m.debtStart;

  let bridge: string | null = null;
  if (delta < 0 && m.result > 0 && m.free >= 0) {
    bridge = `Do resultado de ${formatMoney(m.result, { sign: true })}, ${formatMoney(-delta)} foram para parcelas de compras antigas (a dívida parcelada caiu de ${formatMoney(m.debtStart)} para ${formatMoney(m.debtEnd)}) e ${formatMoney(m.free)} ficaram livres.`;
  } else if (delta < 0) {
    bridge = `A diferença entre o livre (${formatMoney(m.free)}) e o resultado são ${formatMoney(-delta)} que foram para parcelas de compras antigas: a dívida parcelada caiu de ${formatMoney(m.debtStart)} para ${formatMoney(m.debtEnd)}.`;
  } else if (delta > 0) {
    bridge = `O livre (${formatMoney(m.free)}) é maior que o resultado porque houve compra parcelada: a dívida parcelada subiu ${formatMoney(delta)} (de ${formatMoney(m.debtStart)} para ${formatMoney(m.debtEnd)}), e isso sai do livre dos próximos meses.`;
  }

  // Guardar não é gasto: não muda o resultado, mas sai do livre.
  const savingNote =
    m.saving > 0
      ? `${formatMoney(m.saving)} ${m.state === 'passado' ? 'foram guardados' : 'estão separados'} para metas e reserva: não entram como gasto, mas saem do livre.`
      : m.saving < 0
        ? `${formatMoney(-m.saving)} foram retirados de metas ou da reserva e entraram no livre, sem contar como ganho.`
        : null;

  const columns: Column[] = series.map((p) => ({
    key: p.month,
    label: monthShort(p.month),
    title: `${monthName(p.month)} de ${p.month.slice(0, 4)}${p.open ? ' (em aberto)' : ''}`,
    value: p.result,
    open: p.open,
    rows: [
      { label: 'resultado', value: p.result, strong: true, sign: true },
      { label: 'ganho', value: p.income },
      { label: 'gasto', value: p.spending },
    ],
  }));

  return (
    <section className="card">
      <div className="card-head">
        <h2>Resultado de {name}</h2>
        {m.state !== 'passado' && <span className="tag">em aberto</span>}
      </div>
      <p className="fin-stat-value big">{formatMoney(m.result, { sign: true })}</p>
      <p className="card-text">
        {m.result >= 0 ? 'Ganho maior que o gasto: você está juntando.' : 'Gasto maior que o ganho no mês.'} Aqui a
        compra parcelada conta inteira no mês em que foi feita.
      </p>
      <dl className="fin-lines">
        <Line label="Ganho do mês" value={m.income} />
        <Line label="Gasto à vista" value={-m.spot} />
        <Line label="Compras parceladas do mês" hint="valor cheio" value={-m.newInstallments} />
        <Line label="Contas do mês" value={-m.billsTotal} />
        <Line label="Resultado" value={m.result} strong />
      </dl>
      {bridge && <p className="fin-note">{bridge}</p>}
      {savingNote && <p className="fin-note">{savingNote}</p>}

      <h3>Ganho menos gasto, mês a mês</h3>
      {columns.length >= 2 ? (
        <>
          <ColumnChart columns={columns} label="Resultado de cada mês: ganho menos gasto" />
          <p className="fin-legend">
            <span className="fin-key pos" /> sobrou <span className="fin-key neg" /> faltou
            <span className="fin-key pos open" /> mês em aberto
          </p>
          <details className="fin-table">
            <summary>Ver em tabela</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Mês</th>
                  <th scope="col">Ganho</th>
                  <th scope="col">Gasto</th>
                  <th scope="col">Resultado</th>
                </tr>
              </thead>
              <tbody>
                {series.map((p) => (
                  <tr key={p.month}>
                    <th scope="row">
                      {monthShort(p.month)}
                      {p.open ? ' (em aberto)' : ''}
                    </th>
                    <td>{formatMoney(p.income)}</td>
                    <td>{formatMoney(p.spending)}</td>
                    <td>{formatMoney(p.result, { sign: true })}</td>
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

function CashCard({ data }: { data: FinanceData }) {
  const { cash, settings } = data.summary;
  const [showAll, setShowAll] = useState(false);
  const balanceOn = new Map(cash.points.map((p) => [p.date, p.balance]));
  const events = showAll ? cash.events : cash.events.slice(0, 8);

  const everyday = cash.everyday;
  const everydayNote =
    everyday.monthly > 0
      ? `A linha já desconta ${formatMoney(everyday.monthly)} por mês de gastos do dia a dia (${
          everyday.auto
            ? `média ${everyday.months === 1 ? 'do último mês' : `dos últimos ${everyday.months} meses`}`
            : 'valor que você informou'
        }).`
      : 'Ainda não há histórico para estimar os gastos do dia a dia: a linha considera só salário, contas e fatura.';

  return (
    <section className="card">
      <h2>Caixa</h2>
      <p className="card-text">O dinheiro nas datas em que entra e sai de verdade.</p>
      <div className="fin-stats">
        <Stat
          label="Saldo em conta"
          value={formatMoney(cash.balance)}
          note={
            cash.balanceAsOf
              ? `pelo extrato até ${dayMonth(cash.balanceAsOf)}`
              : settings.openingSet
                ? `saldo informado para ${dayMonth(settings.startDate)}`
                : 'saldo inicial ainda não informado'
          }
        />
        <Stat
          label="Menor saldo previsto"
          value={formatMoney(cash.lowest.balance)}
          note={`em ${dayMonth(cash.lowest.date)}`}
        />
      </div>

      <h3>Saldo previsto até {dayMonth(cash.to)}</h3>
      <BalanceChart points={cash.points} events={cash.events} lowest={cash.lowest} />
      <p className="card-text">
        {everydayNote} <a href="#/financas/ajustes">Ajustar</a>
      </p>

      <h3>Próximas entradas e saídas</h3>
      {cash.events.length === 0 ? (
        <p className="card-text">Nada previsto: cadastre as contas e a previsão do salário na aba Contas.</p>
      ) : (
        <>
          <ul className="fin-rows">
            {events.map((ev, i) => (
              <li key={`${ev.date}-${ev.label}-${i}`}>
                <span className="fin-date">{dayMonth(ev.date)}</span>
                <span className="fin-row-main">
                  {ev.label}
                  {ev.late && <span className="tag late">atrasado</span>}
                  {ev.estimated && <span className="tag">estimativa</span>}
                  <small>saldo depois: {formatMoney(balanceOn.get(ev.date) ?? 0)}</small>
                </span>
                <span className="fin-amount">{formatMoney(ev.amount, { sign: true })}</span>
              </li>
            ))}
          </ul>
          {cash.events.length > 8 && (
            <button type="button" className="btn small ghost" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Mostrar menos' : `Mostrar todos (${cash.events.length})`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function InvoicesCard({ data }: { data: FinanceData }) {
  const { cash, today } = data.summary;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setPaid = async (inv: InvoiceView, paid: boolean) => {
    setBusy(inv.month);
    setError(null);
    try {
      await fin.setInvoicePaid(inv.month, paid);
      await data.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  };

  const status = (inv: InvoiceView) => {
    if (inv.paid) return inv.paidOn ? `paga em ${dayMonth(inv.paidOn)}` : 'marcada como paga';
    if (inv.closed) return 'fechada';
    if (inv.closingDate < today) return `fechou em ${dayMonth(inv.closingDate)}: falta importar a fatura fechada`;
    return `aberta, fecha em ${dayMonth(inv.closingDate)}`;
  };

  const parts = (inv: InvoiceView) =>
    [
      inv.known !== 0 && `já lançado ${formatMoney(inv.known)}`,
      inv.futureParcels > 0 && `parcelas a entrar ${formatMoney(inv.futureParcels)}`,
      inv.cardBills > 0 && `contas no cartão ${formatMoney(inv.cardBills)}`,
      inv.everyday > 0 && `dia a dia estimado ${formatMoney(inv.everyday)}`,
    ]
      .filter(Boolean)
      .join(' + ');

  return (
    <section className="card">
      <h2>Faturas do cartão</h2>
      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      {cash.invoices.length === 0 ? (
        <p className="card-text">Nenhuma fatura no período.</p>
      ) : (
        <ul className="fin-rows">
          {cash.invoices.map((inv) => (
            <li key={inv.month} className={inv.paid ? 'wrap done' : 'wrap'}>
              <span className="fin-date">{dayMonth(inv.dueDate)}</span>
              <span className="fin-row-main">
                Fatura de {monthName(inv.month)}
                {!inv.closed && !inv.paid && <span className="tag">estimativa</span>}
                <small>{status(inv)}</small>
              </span>
              <span className="fin-amount">{formatMoney(inv.total)}</span>
              {!inv.closed && !inv.paid && parts(inv) && <small className="fin-row-extra">{parts(inv)}</small>}
              {!inv.paid && (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy === inv.month}
                  onClick={() => void setPaid(inv, true)}
                >
                  Já paguei
                </button>
              )}
              {inv.paid && !inv.paidOn && (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy === inv.month}
                  onClick={() => void setPaid(inv, false)}
                >
                  Desmarcar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="card-text">
        O pagamento da fatura não é gasto: é só o dinheiro saindo da conta para quitar o que já foi contado.
      </p>
    </section>
  );
}

function DebtCard({ data }: { data: FinanceData }) {
  const { debt, today } = data.summary;
  const columns: Column[] = debt.schedule.map((s) => ({
    key: s.month,
    label: monthShort(s.month),
    title: `${monthName(s.month)} de ${s.month.slice(0, 4)}`,
    value: s.amount,
    rows: [{ label: 'em parcelas', value: s.amount, strong: true }],
  }));
  const hasSchedule = debt.schedule.filter((s) => s.amount > 0).length >= 2;

  return (
    <section className="card">
      <h2>Dívida parcelada</h2>
      <p className="card-text">
        O total das parcelas que ainda vão vencer. Cada parcela sai do livre do mês em que ela conta.
      </p>
      <div className="fin-stats">
        <Stat
          label="Ainda a vencer"
          value={formatMoney(debt.now)}
          note={`depois de ${monthName(monthOf(today))}`}
        />
        <Stat label="No início do controle" value={formatMoney(debt.atStart)} />
      </div>

      {hasSchedule && (
        <>
          <h3>Parcelas em cada mês</h3>
          <ColumnChart
            columns={columns}
            label="Total de parcelas que contam em cada um dos próximos meses"
            height={190}
            plain
          />
          <details className="fin-table">
            <summary>Ver em tabela</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Mês</th>
                  <th scope="col">Parcelas</th>
                </tr>
              </thead>
              <tbody>
                {debt.schedule.map((s) => (
                  <tr key={s.month}>
                    <th scope="row">{monthShort(s.month)}</th>
                    <td>{formatMoney(s.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}

      {debt.plans.length === 0 ? (
        <p className="card-text">Nenhuma compra parcelada em aberto.</p>
      ) : (
        <>
          <h3>Compras em aberto</h3>
          <ul className="fin-rows">
            {debt.plans.map((plan) => (
              <li key={plan.id}>
                <span className="fin-row-main">
                  {plan.description}
                  {plan.beforeStart && <span className="tag">anterior ao início</span>}
                  <small>
                    {plan.remaining === 1 ? 'falta 1 parcela' : `faltam ${plan.remaining} parcelas`} de{' '}
                    {formatMoney(plan.parcelAmount)} ({plan.parcels} no total) · termina em {monthShort(plan.lastMonth)}
                  </small>
                </span>
                <span className="fin-amount">{formatMoney(plan.remainingAmount)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function Overview({ data }: { data: FinanceData }) {
  return (
    <>
      <Notices data={data} />
      <div className="fin-filter">
        <MonthNav month={data.month} min={data.minMonth} max={data.maxMonth} onChange={data.setMonth} />
        <span className="card-text">{monthTitle(data.month)} no livre e no resultado</span>
      </div>
      <div className="fin-grid">
        <FreeCard data={data} />
        <ResultCard data={data} />
        <CashCard data={data} />
        <div className="fin-stack">
          <InvoicesCard data={data} />
          <DebtCard data={data} />
        </div>
      </div>
    </>
  );
}
