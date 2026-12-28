import { useEffect, useState, type FormEvent } from 'react';
import {
  dayMonth,
  formatMoney,
  monthName,
  monthOf,
  monthShort,
  type GoalInput,
  type GoalKind,
  type GoalMove,
  type GoalView,
  type Month,
} from '../../../shared/finance';
import { messageOf } from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { fin } from './api';
import { Progress } from './charts';
import type { FinanceData } from './Finance';
import { MoneyInput } from './ui';

// Metas e reserva: quanto a pessoa quer juntar, quanto decidiu guardar por mês e o que já guardou.
// O que ela decide guardar sai do livre do mês; o dinheiro guardado fica fora da conta do dia a dia.

const monthLong = (month: Month) => `${monthName(month)} de ${month.slice(0, 4)}`;

// ---------- Criar ou editar ----------

interface GoalFormProps {
  kind: GoalKind;
  goal: GoalView | null;
  data: FinanceData;
  onClose: () => void;
}

function GoalForm({ kind, goal, data, onClose }: GoalFormProps) {
  const { goals } = data.summary;
  const isReserve = kind === 'reserva';
  const [name, setName] = useState(goal?.name ?? (isReserve ? 'Reserva de emergência' : ''));
  const [byMonths, setByMonths] = useState(isReserve && (goal ? goal.months !== null : true));
  const [months, setMonths] = useState(String(goal?.months ?? 6));
  const [target, setTarget] = useState<number | null>(goal && goal.months === null ? goal.target : null);
  const [targetMonth, setTargetMonth] = useState(goal?.targetMonth ?? '');
  const [monthly, setMonthly] = useState<number | null>(goal && goal.monthly > 0 ? goal.monthly : null);
  const [saved, setSaved] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const monthsNumber = Number(months);
  const monthsTarget = Number.isInteger(monthsNumber) && monthsNumber > 0 ? monthsNumber * goals.monthlyCost : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: Partial<GoalInput> = { name, monthly: monthly ?? 0 };
    if (isReserve && byMonths) {
      if (!Number.isInteger(monthsNumber) || monthsNumber < 1 || monthsNumber > 36) {
        setError('A reserva pode cobrir de 1 a 36 meses.');
        return;
      }
      body.months = monthsNumber;
    } else {
      if (target === null || target <= 0) {
        setError(isReserve ? 'Informe o valor da reserva.' : 'Informe quanto você quer juntar.');
        return;
      }
      body.target = target;
      if (isReserve) body.months = null;
    }
    if (!isReserve) body.targetMonth = targetMonth || null;

    setBusy(true);
    setError(null);
    try {
      if (goal) await fin.updateGoal(goal.id, body);
      else await fin.createGoal({ ...body, kind, name, saved: saved ?? undefined } as GoalInput);
      await data.reload();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const act = async (work: () => Promise<unknown>) => {
    if (!goal) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      await data.reload();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const title = goal ? (isReserve ? 'Editar a reserva' : 'Editar meta') : isReserve ? 'Reserva de emergência' : 'Nova meta';

  return (
    <Modal title={title} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        {!isReserve && (
          <label className="field">
            <span>Para que é</span>
            <input
              className="input"
              value={name}
              maxLength={60}
              placeholder="Viagem, entrada do carro, notebook…"
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
        )}

        {isReserve && (
          <div className="field">
            <span>Tamanho da reserva</span>
            <div className="segmented" role="group" aria-label="Como medir a reserva">
              <button type="button" aria-pressed={byMonths} onClick={() => setByMonths(true)}>
                Em meses de custo
              </button>
              <button type="button" aria-pressed={!byMonths} onClick={() => setByMonths(false)}>
                Valor fixo
              </button>
            </div>
          </div>
        )}

        {isReserve && byMonths ? (
          <label className="field">
            <span>Quantos meses ela deve cobrir</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={1}
              max={36}
              value={months}
              onChange={(e) => setMonths(e.target.value)}
              required
            />
            <p className="card-text">
              {goals.monthlyCost > 0 && monthsTarget !== null
                ? `Hoje isso dá ${formatMoney(monthsTarget)}: ${monthsNumber} vezes o seu custo de um mês (${formatMoney(goals.monthlyCost)}). O valor acompanha o custo conforme ele muda.`
                : 'O valor é calculado pelo seu custo de um mês (contas, parcelas e gastos do dia a dia), assim que houver histórico.'}
            </p>
          </label>
        ) : (
          <label className="field">
            <span>{isReserve ? 'Valor da reserva' : 'Quanto você quer juntar'}</span>
            <MoneyInput value={target} onChange={setTarget} />
          </label>
        )}

        {!isReserve && (
          <label className="field">
            <span>Até quando (opcional)</span>
            <input
              className="input"
              type="month"
              value={targetMonth}
              min={monthOf(data.summary.today)}
              onChange={(e) => setTargetMonth(e.target.value)}
            />
          </label>
        )}

        <label className="field">
          <span>Guardar por mês (opcional)</span>
          <MoneyInput value={monthly} onChange={setMonthly} />
          <p className="card-text">
            Esse valor já sai do livre para gastar de cada mês, até a meta ser alcançada. Vazio, a meta só acompanha
            o que você guardar.
          </p>
        </label>

        {!goal && (
          <label className="field">
            <span>Quanto já está guardado (opcional)</span>
            <MoneyInput value={saved} onChange={setSaved} />
          </label>
        )}

        {goal && (
          <div className="setting">
            <div>
              <strong>{goal.archived ? 'Meta arquivada' : 'Arquivar'}</strong>
              <p>
                {goal.archived
                  ? 'Ela não separa mais nada do livre.'
                  : 'Some da lista e para de separar dinheiro, sem apagar o histórico.'}
              </p>
            </div>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => void act(() => fin.updateGoal(goal.id, { archived: !goal.archived }))}
            >
              {goal.archived ? 'Voltar a usar' : 'Arquivar'}
            </button>
          </div>
        )}

        <div className="form-actions">
          {goal &&
            (confirmDelete ? (
              <button type="button" className="btn danger" disabled={busy} onClick={() => void act(() => fin.deleteGoal(goal.id))}>
                Apagar de vez
              </button>
            ) : (
              <button type="button" className="btn danger ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>
                Apagar
              </button>
            ))}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Salvar
          </button>
        </div>
        {confirmDelete && (
          <p className="card-text">Apagar leva junto o histórico do que foi guardado. Isso não tem volta.</p>
        )}
      </form>
    </Modal>
  );
}

// ---------- Guardar ou retirar ----------

interface MoveFormProps {
  goal: GoalView;
  withdraw: boolean;
  data: FinanceData;
  onClose: () => void;
}

function MoveForm({ goal, withdraw, data, onClose }: MoveFormProps) {
  const today = data.summary.today;
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (amount === null || amount <= 0) {
      setError('Informe o valor.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await fin.addGoalMove(goal.id, { amount: withdraw ? -amount : amount, date, note });
      await data.reload();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={withdraw ? `Retirar de ${goal.name}` : `Guardar em ${goal.name}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        <div className="field-row">
          <label className="field">
            <span>{withdraw ? 'Quanto você retirou' : 'Quanto você guardou'}</span>
            <MoneyInput value={amount} onChange={setAmount} />
          </label>
          <label className="field">
            <span>Dia</span>
            <input
              className="input"
              type="date"
              value={date}
              max={today}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </label>
        </div>
        <label className="field">
          <span>Observação (opcional)</span>
          <input className="input" value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} />
        </label>
        <p className="card-text">
          {withdraw
            ? `Guardado hoje: ${formatMoney(goal.saved)}. O que você retira volta a contar no livre do mês.`
            : 'Aqui você só registra: a transferência em si é feita no seu banco. Quando ela aparecer no extrato, deixe na categoria "Transferências", para não contar como gasto.'}
        </p>
        <div className="form-actions">
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {withdraw ? 'Registrar retirada' : 'Registrar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Histórico ----------

function History({ goal, data }: { goal: GoalView; data: FinanceData }) {
  const [moves, setMoves] = useState<GoalMove[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fin
      .goalMoves(goal.id)
      .then((r) => alive && setMoves(r.moves))
      .catch((err) => alive && setError(messageOf(err)));
    return () => {
      alive = false;
    };
    // O total guardado muda a cada registro: a lista acompanha.
  }, [goal.id, goal.saved, data.rev]);

  const remove = async (move: GoalMove) => {
    setBusy(move.id);
    setError(null);
    try {
      await fin.deleteGoalMove(move.id);
      await data.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  };

  if (error) {
    return (
      <p className="alert erro" role="alert">
        {error}
      </p>
    );
  }
  if (moves === null) return <p className="card-text">Carregando…</p>;
  if (moves.length === 0) return <p className="card-text">Nada registrado ainda.</p>;
  return (
    <ul className="fin-rows">
      {moves.map((move) => (
        <li key={move.id}>
          <span className="fin-date">{dayMonth(move.date)}</span>
          <span className="fin-row-main">
            {move.opening ? 'Já estava guardado' : move.amount > 0 ? 'Guardou' : 'Retirou'}
            {(move.note && !move.opening) || move.date.slice(0, 4) !== data.summary.today.slice(0, 4) ? (
              <small>
                {[move.date.slice(0, 4) !== data.summary.today.slice(0, 4) && move.date.slice(0, 4), !move.opening && move.note]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            ) : null}
          </span>
          <span className="fin-amount">{formatMoney(move.amount, { sign: true })}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Apagar o registro de ${dayMonth(move.date)}, ${formatMoney(move.amount, { sign: true })}`}
            disabled={busy === move.id}
            onClick={() => void remove(move)}
          >
            <Icon name="fechar" size={18} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------- Uma meta ----------

type Open = { goal: GoalView; what: 'guardar' | 'retirar' | 'editar' } | { kind: GoalKind; what: 'criar' };

function GoalCard({ goal, data, onOpen }: { goal: GoalView; data: FinanceData; onOpen: (open: Open) => void }) {
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = monthOf(data.summary.today);
  const hasTarget = goal.target > 0;

  const useSuggested = async () => {
    if (goal.suggested === null) return;
    setBusy(true);
    setError(null);
    try {
      await fin.updateGoal(goal.id, { monthly: goal.suggested });
      await data.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  let pace: string | null = null;
  if (goal.done) pace = 'Meta alcançada.';
  else if (goal.archived) pace = 'Arquivada: não separa mais nada do livre.';
  else if (goal.reachMonth) {
    pace =
      goal.reachMonth === current
        ? 'Guardando o planejado, você chega lá ainda neste mês.'
        : `Guardando ${formatMoney(goal.monthly)} por mês, você chega lá em ${monthLong(goal.reachMonth)}.`;
    if (goal.targetMonth && goal.reachMonth > goal.targetMonth) pace += ` É depois do prazo, ${monthLong(goal.targetMonth)}.`;
  } else if (hasTarget && goal.monthly === 0) pace = 'Sem valor por mês definido: a meta só acompanha o que você guardar.';

  const late = goal.targetMonth !== null && goal.reachMonth !== null && goal.reachMonth > goal.targetMonth;

  return (
    <section className={goal.archived ? 'card fin-goal archived' : 'card fin-goal'}>
      <div className="card-head">
        <h2>{goal.name}</h2>
        <span className="tag">{goal.kind === 'reserva' ? 'reserva' : goal.archived ? 'arquivada' : 'meta'}</span>
      </div>
      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      <p className="fin-stat-value big">{formatMoney(goal.saved)}</p>
      {hasTarget ? (
        <>
          <Progress value={goal.saved} target={goal.target} label={`Quanto de ${goal.name} já foi guardado`} />
          <p className="card-text">
            {goal.percent}% de {formatMoney(goal.target)}
            {goal.months !== null ? ` (${goal.months} ${goal.months === 1 ? 'mês' : 'meses'} de custo)` : ''}
            {goal.missing > 0 ? ` · faltam ${formatMoney(goal.missing)}` : ''}
            {goal.targetMonth ? ` · até ${monthLong(goal.targetMonth)}` : ''}
          </p>
        </>
      ) : (
        <p className="card-text">
          O alvo aparece quando houver histórico de gastos para calcular o custo de um mês.
        </p>
      )}

      <dl className="fin-lines">
        <div className="fin-line">
          <dt>Guardar por mês</dt>
          <dd>{goal.monthly > 0 ? formatMoney(goal.monthly) : 'não definido'}</dd>
        </div>
        <div className="fin-line">
          <dt>Guardado em {monthName(current)}</dt>
          <dd>{formatMoney(goal.savedThisMonth, { sign: goal.savedThisMonth < 0 })}</dd>
        </div>
      </dl>

      {pace && <p className={late ? 'fin-note warn' : 'fin-note'}>{pace}</p>}
      {goal.suggested !== null && goal.targetMonth && goal.suggested !== goal.monthly && !goal.archived && (
        <div className="setting">
          <div>
            <strong>
              Para chegar até {monthShort(goal.targetMonth)}: {formatMoney(goal.suggested)} por mês
            </strong>
            <p>
              {goal.monthly > goal.suggested
                ? 'Você está guardando mais do que precisa para o prazo.'
                : 'É quanto falta, dividido pelos meses até lá, contando este.'}
            </p>
          </div>
          <button type="button" className="btn small" disabled={busy} onClick={() => void useSuggested()}>
            Usar esse valor
          </button>
        </div>
      )}

      <div className="fin-actions">
        <button type="button" className="btn primary small" onClick={() => onOpen({ goal, what: 'guardar' })}>
          Guardei
        </button>
        <button
          type="button"
          className="btn small"
          disabled={goal.saved <= 0}
          onClick={() => onOpen({ goal, what: 'retirar' })}
        >
          Retirei
        </button>
        <button type="button" className="btn small ghost" onClick={() => onOpen({ goal, what: 'editar' })}>
          Editar
        </button>
        <button
          type="button"
          className="btn small ghost"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((v) => !v)}
        >
          {showHistory ? 'Esconder o histórico' : 'Histórico'}
        </button>
      </div>
      {showHistory && <History goal={goal} data={data} />}
    </section>
  );
}

// ---------- A aba ----------

export function Goals({ data }: { data: FinanceData }) {
  const { goals, outlook, today } = data.summary;
  const [open, setOpen] = useState<Open | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const active = goals.goals.filter((g) => !g.archived);
  const archived = goals.goals.filter((g) => g.archived);
  const hasReserve = goals.goals.some((g) => g.kind === 'reserva');
  // O primeiro mês da previsão é sempre o atual (ou o do início, antes de o controle começar).
  const now = outlook[0];
  const costNote =
    goals.monthlyCostMonths === 0
      ? 'estimativa pelo mês atual'
      : goals.monthlyCostMonths === 1
        ? 'pelo último mês fechado'
        : `média dos últimos ${goals.monthlyCostMonths} meses`;

  return (
    <>
      <section className="card">
        <h2>Metas e reserva</h2>
        {goals.goals.length === 0 ? (
          <p className="card-text">
            Aqui você acompanha o dinheiro que está juntando: a <strong>reserva de emergência</strong> (alguns meses
            do seu custo de vida, para um imprevisto) e as <strong>metas</strong> (uma viagem, a entrada de um carro).
            O que você decidir guardar por mês já sai do livre para gastar, para não ser gasto sem querer.
          </p>
        ) : (
          <div className="fin-stats">
            <div className="fin-stat">
              <p className="fin-stat-label">Guardado no total</p>
              <p className="fin-stat-value">{formatMoney(goals.totalSaved)}</p>
            </div>
            {now && (
              <div className="fin-stat">
                <p className="fin-stat-label">Separado do livre em {monthName(now.month)}</p>
                <p className="fin-stat-value">{formatMoney(now.saving)}</p>
                <p className="fin-stat-note">o planejado ou o que já foi guardado, o que for maior</p>
              </div>
            )}
            {goals.monthlyCost > 0 && (
              <div className="fin-stat">
                <p className="fin-stat-label">Seu custo de um mês</p>
                <p className="fin-stat-value">{formatMoney(goals.monthlyCost)}</p>
                <p className="fin-stat-note">{costNote}</p>
              </div>
            )}
          </div>
        )}
        <div className="fin-actions">
          {!hasReserve && (
            <button type="button" className="btn primary" onClick={() => setOpen({ kind: 'reserva', what: 'criar' })}>
              Criar a reserva
            </button>
          )}
          <button
            type="button"
            className={hasReserve ? 'btn primary' : 'btn'}
            onClick={() => setOpen({ kind: 'meta', what: 'criar' })}
          >
            Nova meta
          </button>
        </div>
      </section>

      <div className="fin-goals">
        {active.map((goal) => (
          <GoalCard key={goal.id} goal={goal} data={data} onOpen={setOpen} />
        ))}
      </div>

      {archived.length > 0 && (
        <>
          <button type="button" className="btn small ghost" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Esconder as arquivadas' : `Ver as arquivadas (${archived.length})`}
          </button>
          {showArchived && (
            <div className="fin-goals">
              {archived.map((goal) => (
                <GoalCard key={goal.id} goal={goal} data={data} onOpen={setOpen} />
              ))}
            </div>
          )}
        </>
      )}

      <section className="card">
        <h2>Como isso entra nas contas</h2>
        <ul className="fin-bullets">
          <li>
            O valor de <strong>guardar por mês</strong> sai do livre para gastar do mês, do atual em diante, até a meta
            ser alcançada. Guardar não é gasto: o resultado do mês não muda.
          </li>
          <li>
            Você registra o que guardou aqui, pelo botão <strong>Guardei</strong>, ou dizendo à Áurea ("guardei 500 na
            reserva"). Se guardar mais do que o planejado, vale o que foi guardado; o que você retirar volta para o
            livre.
          </li>
          <li>
            O dinheiro guardado fica fora da conta do dia a dia. Quando a transferência aparecer no extrato, deixe na
            categoria <strong>Transferências</strong>; se ficar como gasto, ela conta duas vezes.
          </li>
          <li>
            A projeção do saldo da conta, no Resumo, não desconta o que você ainda planeja guardar: ela só muda quando
            a transferência aparece no extrato.
          </li>
        </ul>
        <p className="card-text">Hoje é {dayMonth(today)}. Os meses que já passaram contam o que foi guardado de verdade.</p>
      </section>

      {open?.what === 'criar' && <GoalForm kind={open.kind} goal={null} data={data} onClose={() => setOpen(null)} />}
      {open?.what === 'editar' && (
        <GoalForm kind={open.goal.kind} goal={open.goal} data={data} onClose={() => setOpen(null)} />
      )}
      {(open?.what === 'guardar' || open?.what === 'retirar') && (
        <MoveForm goal={open.goal} withdraw={open.what === 'retirar'} data={data} onClose={() => setOpen(null)} />
      )}
    </>
  );
}
