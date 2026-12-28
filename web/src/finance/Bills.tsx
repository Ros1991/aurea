import { useState, type FormEvent } from 'react';
import {
  addMonths,
  dayMonth,
  formatMoney,
  monthName,
  monthOf,
  monthsBetween,
  monthShort,
  type BillInput,
  type BillKind,
  type BillMonthView,
  type FinBill,
  type Month,
  type PayWith,
  type SalaryView,
} from '../../../shared/finance';
import { messageOf } from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { fin } from './api';
import type { FinanceData } from './Finance';
import { MoneyInput, MonthNav } from './ui';

// Contas a pagar: as do mês escolhido, a previsão do salário e o cadastro das contas que se repetem.

const KIND_LABEL: Record<BillKind, string> = { fixa: 'Fixa', variavel: 'Variável', anual: 'Anual' };
const MONTHS = Array.from({ length: 12 }, (_, i) => monthName(`2000-${String(i + 1).padStart(2, '0')}`));

function billStatus(b: BillMonthView, today: string): string {
  if (b.skipped) return 'não conta neste mês';
  if (b.paid) {
    if (b.paidBy === 'manual') return 'paga (marcada à mão)';
    return `paga${b.paidOn ? ` em ${dayMonth(b.paidOn)}` : ''}, vista ${b.paidBy === 'fatura' ? 'na fatura' : 'no extrato'}`;
  }
  if (b.payWith === 'cartao') {
    return b.dueDate < today
      ? `prevista para ${dayMonth(b.dueDate)}, ainda não apareceu na fatura`
      : `entra no cartão em ${dayMonth(b.dueDate)}`;
  }
  if (b.dueDate < today) return `venceu em ${dayMonth(b.dueDate)} e ainda não apareceu no extrato`;
  return `vence em ${dayMonth(b.dueDate)}`;
}

// ---------- Um mês de uma conta ----------

function BillMonthModal({ row, data, onClose }: { row: BillMonthView; data: FinanceData; onClose: () => void }) {
  const [amount, setAmount] = useState<number | null>(row.amount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seenInFile = row.paid && row.paidBy !== 'manual';

  const send = async (body: { amount?: number | null; paid?: boolean; skipped?: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      await fin.updateBillMonth(row.id, body);
      await data.reload();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={`${row.name} em ${monthName(row.month)}`} onClose={onClose}>
      <div className="form">
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        <p className="card-text">{billStatus(row, data.summary.today)}.</p>
        {!seenInFile && (
          <>
            <label className="field">
              <span>Valor só deste mês</span>
              <MoneyInput value={amount} onChange={setAmount} />
            </label>
            <div className="fin-actions">
              <button
                type="button"
                className="btn primary"
                disabled={busy || amount === null}
                onClick={() => void send({ amount })}
              >
                Salvar valor
              </button>
              {row.kind !== 'fixa' && (
                <button type="button" className="btn ghost" disabled={busy} onClick={() => void send({ amount: null })}>
                  Voltar à estimativa
                </button>
              )}
            </div>
            <div className="setting">
              <div>
                <strong>{row.paid ? 'Marcada como paga' : 'Já paguei esta conta'}</strong>
                <p>Normalmente não precisa: o pagamento é reconhecido quando você importa o extrato.</p>
              </div>
              <button type="button" className="btn small" disabled={busy} onClick={() => void send({ paid: !row.paid })}>
                {row.paid ? 'Desmarcar' : 'Marcar como paga'}
              </button>
            </div>
          </>
        )}
        <div className="setting">
          <div>
            <strong>{row.skipped ? 'Este mês está fora da conta' : 'Não vou pagar neste mês'}</strong>
            <p>O mês deixa de pesar nas contas e sai da agenda. Os outros meses não mudam.</p>
          </div>
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => void send({ skipped: !row.skipped })}
          >
            {row.skipped ? 'Voltar a contar' : 'Pular este mês'}
          </button>
        </div>
        <div className="form-actions">
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Cadastro de uma conta ----------

interface BillFormProps {
  bill: FinBill | null;
  data: FinanceData;
  onClose: () => void;
}

export function BillForm({ bill, data, onClose }: BillFormProps) {
  const { summary, categories } = data;
  const startMonth = monthOf(summary.settings.startDate);
  const base: Month = monthOf(summary.today) < startMonth ? startMonth : monthOf(summary.today);
  const leftNow = bill?.lastMonth ? monthsBetween(base, bill.lastMonth) + 1 : null;

  const [name, setName] = useState(bill?.name ?? '');
  const [kind, setKind] = useState<BillKind>(bill?.kind ?? 'fixa');
  const [amount, setAmount] = useState<number | null>(bill ? bill.amount : null);
  const [dueDay, setDueDay] = useState(String(bill?.dueDay ?? 10));
  const [dueMonth, setDueMonth] = useState(bill?.dueMonth ?? 1);
  const [payWith, setPayWith] = useState<PayWith>(bill?.payWith ?? 'conta');
  const [remaining, setRemaining] = useState(leftNow !== null && leftNow > 0 ? String(leftNow) : '');
  const [remainingTouched, setRemainingTouched] = useState(false);
  const [pattern, setPattern] = useState(bill?.pattern ?? '');
  const [categoryId, setCategoryId] = useState(bill?.categoryId ?? '');
  const [active, setActive] = useState(bill?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const ended = leftNow !== null && leftNow <= 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (amount === null || amount <= 0) {
      setError('Informe o valor da conta.');
      return;
    }
    const left = remaining.trim() === '' ? null : Number(remaining);
    if (left !== null && (!Number.isInteger(left) || left < 1)) {
      setError('Em "parcelas que faltam", use um número inteiro ou deixe vazio.');
      return;
    }
    const body: BillInput & { lastMonth?: Month | null } = {
      name,
      kind,
      amount,
      dueDay: Number(dueDay),
      dueMonth: kind === 'anual' ? dueMonth : null,
      payWith,
      pattern,
      categoryId: categoryId || null,
      active,
    };
    setBusy(true);
    setError(null);
    try {
      if (bill) {
        // Ao editar, "faltam N" conta a partir do mês atual.
        if (remainingTouched) body.lastMonth = left === null ? null : addMonths(base, left - 1);
        await fin.updateBill(bill.id, body);
      } else {
        await fin.createBill({ ...body, remaining: left });
      }
      await data.reload();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!bill) return;
    setBusy(true);
    try {
      await fin.deleteBill(bill.id);
      await data.reload();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const amountLabel =
    kind === 'fixa' ? 'Valor de cada mês' : kind === 'variavel' ? 'Valor aproximado' : 'Valor do ano';

  return (
    <Modal title={bill ? 'Editar conta' : 'Nova conta'} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        <label className="field">
          <span>Nome</span>
          <input
            className="input"
            value={name}
            maxLength={60}
            placeholder="Condomínio, parcela do carro, água…"
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>

        <div className="field">
          <span>Tipo</span>
          <div className="segmented" role="group" aria-label="Tipo da conta">
            {(['fixa', 'variavel', 'anual'] as BillKind[]).map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <p className="card-text">
            {kind === 'fixa' && 'Mesmo valor todo mês: condomínio, parcela do carro, parcela do seguro.'}
            {kind === 'variavel' &&
              'Muda a cada mês, como a água. A previsão passa a ser a média dos últimos meses pagos.'}
            {kind === 'anual' && 'Uma vez por ano, como IPVA e IPTU.'}
          </p>
        </div>

        <div className="field-row">
          <label className="field">
            <span>{amountLabel}</span>
            <MoneyInput value={amount} onChange={setAmount} />
          </label>
          <label className="field">
            <span>Dia do vencimento</span>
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
        </div>

        {kind === 'anual' && (
          <label className="field">
            <span>Mês em que vence</span>
            <select className="input" value={dueMonth} onChange={(e) => setDueMonth(Number(e.target.value))}>
              {MONTHS.map((label, i) => (
                <option key={label} value={i + 1}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="field">
          <span>Paga com</span>
          <div className="segmented" role="group" aria-label="Como a conta é paga">
            <button type="button" aria-pressed={payWith === 'conta'} onClick={() => setPayWith('conta')}>
              Conta corrente
            </button>
            <button type="button" aria-pressed={payWith === 'cartao'} onClick={() => setPayWith('cartao')}>
              Cartão de crédito
            </button>
          </div>
          <p className="card-text">
            {payWith === 'cartao'
              ? 'Conta no cartão entra na previsão da fatura e não vira tarefa na agenda.'
              : 'Boleto, débito automático ou Pix: sai da conta no dia do vencimento.'}
          </p>
        </div>

        {kind !== 'anual' && (
          <label className="field">
            <span>Parcelas que faltam, contando a deste mês</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={1}
              max={600}
              value={remaining}
              placeholder="vazio = sem fim"
              onChange={(e) => {
                setRemaining(e.target.value);
                setRemainingTouched(true);
              }}
            />
            <p className="card-text">
              {ended && bill?.lastMonth
                ? `Esta conta terminou em ${monthShort(bill.lastMonth)}.`
                : 'Para financiamento e seguro: a conta some sozinha quando as parcelas acabam.'}
            </p>
          </label>
        )}

        <label className="field">
          <span>Texto do pagamento no extrato ou na fatura (opcional)</span>
          <input
            className="input"
            value={pattern}
            maxLength={80}
            placeholder="por exemplo: CONDOMINIO"
            onChange={(e) => setPattern(e.target.value)}
          />
          <p className="card-text">
            É por esse trecho que o pagamento é reconhecido. Vazio, a conta aprende quando você ligar um lançamento a
            ela na aba Lançamentos; a fixa também é reconhecida pelo valor exato.
          </p>
        </label>

        <label className="field">
          <span>Categoria (opcional)</span>
          <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Sem categoria</option>
            {categories
              .filter((c) => c.kind === 'despesa' && (!c.archived || c.id === categoryId))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>

        {bill && (
          <label className="check-line">
            <input type="checkbox" className="switch" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Conta ativa</span>
          </label>
        )}

        <div className="form-actions">
          {bill &&
            (confirmDelete ? (
              <>
                <span className="card-text">Apagar a conta e os meses dela?</span>
                <button type="button" className="btn danger small" disabled={busy} onClick={() => void remove()}>
                  Apagar
                </button>
                <button type="button" className="btn small ghost" onClick={() => setConfirmDelete(false)}>
                  Não
                </button>
              </>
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
      </form>
    </Modal>
  );
}

// ---------- Lista das contas cadastradas ----------

function describeBill(b: FinBill): string {
  const when = b.kind === 'anual' && b.dueMonth ? `dia ${b.dueDay} de ${MONTHS[b.dueMonth - 1]}` : `todo dia ${b.dueDay}`;
  const value = b.kind === 'variavel' ? `cerca de ${formatMoney(b.amount)}` : formatMoney(b.amount);
  return `${value} · ${when}${b.lastMonth ? ` · até ${monthShort(b.lastMonth)}` : ''}`;
}

/** As contas cadastradas, cada uma com o botão de editar. Usada na aba Contas e no começo guiado. */
export function BillList({ bills, onEdit }: { bills: FinBill[]; onEdit: (bill: FinBill) => void }) {
  if (bills.length === 0) return <p className="card-text">Nenhuma conta cadastrada ainda.</p>;
  return (
    <ul className="fin-rows">
      {bills.map((b) => (
        <li key={b.id} className={b.active ? '' : 'done'}>
          <span className="fin-row-main">
            {b.name}
            <span className="tag">{KIND_LABEL[b.kind].toLowerCase()}</span>
            {b.payWith === 'cartao' && <span className="tag">no cartão</span>}
            {!b.active && <span className="tag">desativada</span>}
            <small>{describeBill(b)}</small>
          </span>
          <button type="button" className="btn small ghost" onClick={() => onEdit(b)}>
            Editar
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------- Previsão do salário ----------

function SalaryRow({ salary, data }: { salary: SalaryView; data: FinanceData }) {
  const [value, setValue] = useState<number | null>(salary.forecast);
  const [error, setError] = useState<string | null>(null);

  const save = async (cents: number | null) => {
    if (cents === salary.forecast) return;
    setError(null);
    try {
      await fin.setSalary(salary.month, cents);
      await data.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <li>
      <span className="fin-row-main">
        Salário de {monthName(salary.month)}
        <small>
          {salary.real ? 'já caiu na conta' : `cai em ${dayMonth(salary.payDate)}`}
          {!salary.real && salary.forecast === null && salary.amount > 0 && ' · repetindo o último valor'}
        </small>
        {error && <small className="fin-error">{error}</small>}
      </span>
      {salary.real ? (
        <span className="fin-amount">{formatMoney(salary.amount)}</span>
      ) : (
        <MoneyInput
          value={value}
          onChange={setValue}
          onCommit={(cents) => void save(cents)}
          placeholder={formatMoney(salary.amount, { symbol: false })}
          label={`Previsão do salário de ${monthName(salary.month)}`}
        />
      )}
    </li>
  );
}

// ---------- A aba ----------

export function Bills({ data }: { data: FinanceData }) {
  const { summary, bills } = data;
  const m = summary.month;
  const [editing, setEditing] = useState<FinBill | 'nova' | null>(null);
  const [row, setRow] = useState<BillMonthView | null>(null);

  return (
    <>
      <div className="fin-filter">
        <MonthNav month={data.month} min={data.minMonth} max={data.maxMonth} onChange={data.setMonth} />
        <button type="button" className="btn primary" onClick={() => setEditing('nova')}>
          <Icon name="mais" size={18} /> Nova conta
        </button>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Contas de {monthName(m.month)}</h2>
          <strong className="fin-amount">{formatMoney(m.billsTotal)}</strong>
        </div>
        {m.bills.length === 0 ? (
          <p className="card-text">
            Nenhuma conta neste mês. Cadastre o que se repete (condomínio, parcela do carro, água) em "Nova conta".
          </p>
        ) : (
          <ul className="fin-rows">
            {m.bills.map((b) => (
              <li key={b.id} className={b.paid || b.skipped ? 'done' : ''}>
                <span className="fin-date">{dayMonth(b.dueDate)}</span>
                <span className="fin-row-main">
                  {b.name}
                  {b.estimated && <span className="tag">estimativa</span>}
                  {b.payWith === 'cartao' && <span className="tag">no cartão</span>}
                  {!b.paid && !b.skipped && b.payWith === 'conta' && b.dueDate < summary.today && (
                    <span className="tag late">atrasada</span>
                  )}
                  <small>{billStatus(b, summary.today)}</small>
                </span>
                <span className="fin-amount">{formatMoney(b.amount)}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Ajustar ${b.name} em ${monthName(m.month)}`}
                  onClick={() => setRow(b)}
                >
                  <Icon name="lapis" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="card-text">
          Cada conta paga pela conta corrente vira uma tarefa na agenda, no dia do vencimento, no projeto Finanças.
          Quando o pagamento aparece no extrato, a tarefa é marcada sozinha.
        </p>
      </section>

      <section className="card">
        <h2>Salário previsto</h2>
        <p className="card-text">
          O salário de um mês cai por volta do dia {summary.settings.salaryDay} do mês seguinte. Escreva a previsão; ela
          vira o valor real quando o depósito aparecer no extrato. Mês sem previsão repete o último valor.
        </p>
        <ul className="fin-rows">
          {summary.salaries.map((s) => (
            <SalaryRow key={`${s.month}-${s.forecast ?? ''}-${s.real}`} salary={s} data={data} />
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Contas cadastradas</h2>
        <BillList bills={bills} onEdit={setEditing} />
      </section>

      {editing && <BillForm bill={editing === 'nova' ? null : editing} data={data} onClose={() => setEditing(null)} />}
      {row && <BillMonthModal row={row} data={data} onClose={() => setRow(null)} />}
    </>
  );
}
