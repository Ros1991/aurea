import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  dayMonth,
  formatMoney,
  monthName,
  plusDays,
  type EntrySource,
  type FinCategory,
  type FinEntry,
} from '../../../shared/finance';
import { messageOf } from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { fin } from './api';
import type { FinanceData } from './Finance';
import { MoneyInput, MonthNav } from './ui';

// Lançamentos: os do mês escolhido ou só os que faltam classificar. Vêm dos arquivos do banco e
// do que a pessoa anota à mão enquanto o arquivo não chega.
// Escolher a categoria de um ensina os iguais; ligar a uma conta ensina a reconhecer o pagamento.

const KIND_GROUPS: { kind: FinCategory['kind']; label: string }[] = [
  { kind: 'despesa', label: 'Gastos' },
  { kind: 'receita', label: 'Entradas' },
  { kind: 'transferencia', label: 'Não contam (transferências)' },
];

interface CategorySelectProps {
  categories: FinCategory[];
  value: string | null;
  label: string;
  disabled?: boolean;
  /** Sem categoria, mas sem pedir atenção: o lançamento já está classificado pela conta que pagou. */
  quiet?: boolean;
  onChange: (categoryId: string | null) => void;
}

function CategorySelect({ categories, value, label, disabled, quiet, onChange }: CategorySelectProps) {
  return (
    <select
      className={value || quiet ? 'input compact fin-cat' : 'input compact fin-cat empty'}
      aria-label={label}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">Sem categoria</option>
      {KIND_GROUPS.map((group) => (
        <optgroup key={group.kind} label={group.label}>
          {categories
            .filter((c) => c.kind === group.kind && (!c.archived || c.id === value))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

interface EntryModalProps {
  entry: FinEntry;
  data: FinanceData;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function EntryModal({ entry, data, onClose, onSaved }: EntryModalProps) {
  const linked = entry.billName ? (data.bills.find((b) => b.name === entry.billName)?.id ?? '') : '';
  const [billId, setBillId] = useState(linked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await fin.deleteNote(entry.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await fin.updateEntry(entry.id, { billId: billId || null });
      await onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Lançamento" onClose={onClose}>
      <div className="form">
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        <dl className="fin-lines">
          <div className="fin-line">
            <dt>{entry.description}</dt>
            <dd>{formatMoney(entry.amount, { sign: true })}</dd>
          </div>
          <div className="fin-line">
            <dt>{entry.source === 'cartao' ? 'Compra no cartão em' : entry.manual ? 'Dia' : 'Dia no extrato'}</dt>
            <dd>
              {dayMonth(entry.postedOn ?? entry.date)}/{(entry.postedOn ?? entry.date).slice(0, 4)}
            </dd>
          </div>
          {entry.invoiceMonth && (
            <div className="fin-line">
              <dt>{entry.manual ? 'Deve vir na fatura de' : 'Veio na fatura de'}</dt>
              <dd>
                {monthName(entry.invoiceMonth)} de {entry.invoiceMonth.slice(0, 4)}
              </dd>
            </div>
          )}
          {entry.parcel && (
            <div className="fin-line">
              <dt>Parcela</dt>
              <dd>
                {entry.parcel} de {entry.parcelOf ?? '?'}
              </dd>
            </div>
          )}
        </dl>

        {entry.manual && (
          <div className="setting">
            <div>
              <strong>Anotado à mão</strong>
              <p>
                Quando o arquivo do banco chegar, o lançamento dele fica no lugar desta anotação.
                {entry.parcel ? ' Apagar leva junto a compra parcelada inteira.' : ''}
              </p>
            </div>
            <button type="button" className="btn small danger ghost" disabled={busy} onClick={() => void remove()}>
              Apagar anotação
            </button>
          </div>
        )}

        {entry.amount < 0 && !entry.installmentId ? (
          <>
            <label className="field">
              <span>Este lançamento pagou a conta</span>
              <select className="input" value={billId} onChange={(e) => setBillId(e.target.value)}>
                <option value="">Nenhuma</option>
                {data.bills.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <p className="card-text">
                Ligando uma vez, a conta aprende o texto deste pagamento e passa a reconhecer os próximos sozinha.
              </p>
            </label>
            <div className="form-actions">
              <span className="spacer" />
              <button type="button" className="btn ghost" onClick={onClose}>
                Fechar
              </button>
              <button type="button" className="btn primary" disabled={busy || billId === linked} onClick={() => void save()}>
                Salvar
              </button>
            </div>
          </>
        ) : (
          <div className="form-actions">
            <span className="spacer" />
            <button type="button" className="btn ghost" onClick={onClose}>
              Fechar
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------- Anotar à mão ----------

function NoteModal({ data, onClose, onSaved }: { data: FinanceData; onClose: () => void; onSaved: () => Promise<void> }) {
  const today = data.summary.today;
  const [income, setIncome] = useState(false);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [source, setSource] = useState<EntrySource>('cartao');
  const [parcels, setParcels] = useState('1');
  const [categoryId, setCategoryId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const times = Number(parcels);
  const onCard = !income && source === 'cartao';
  const kind = income ? 'receita' : 'despesa';
  const options = data.categories.filter((c) => c.kind === kind && !c.archived);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (amount === null || amount <= 0) {
      setError('Informe o valor.');
      return;
    }
    if (onCard && (!Number.isInteger(times) || times < 1 || times > 48)) {
      setError('Em "parcelas", use um número inteiro de 1 a 48.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await fin.createNote({
        description,
        amount,
        date,
        kind: income ? 'receita' : 'gasto',
        source: income ? 'conta' : source,
        parcels: onCard && times > 1 ? times : undefined,
        categoryId: categoryId || undefined,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={income ? 'Anotar um ganho' : 'Anotar um gasto'} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
        <p className="card-text">
          Para o que o banco ainda não mostrou. Entra nas contas na hora; quando você importar o extrato ou a fatura,
          o lançamento do banco fica no lugar da anotação.
        </p>
        <div className="segmented" role="group" aria-label="O que anotar">
          <button
            type="button"
            aria-pressed={!income}
            onClick={() => {
              setIncome(false);
              setCategoryId('');
            }}
          >
            Gasto
          </button>
          <button
            type="button"
            aria-pressed={income}
            onClick={() => {
              setIncome(true);
              setCategoryId('');
            }}
          >
            Ganho
          </button>
        </div>
        <label className="field">
          <span>O que foi</span>
          <input
            className="input"
            value={description}
            maxLength={120}
            placeholder={income ? 'Reembolso, venda…' : 'Mercado, farmácia, tênis…'}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
        </label>
        <div className="field-row">
          <label className="field">
            <span>{onCard && times > 1 ? 'Valor total da compra' : 'Valor'}</span>
            <MoneyInput value={amount} onChange={setAmount} />
          </label>
          <label className="field">
            <span>Dia</span>
            <input
              className="input"
              type="date"
              value={date}
              min={plusDays(today, -62)}
              max={today}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </label>
        </div>
        {!income && (
          <div className="field">
            <span>Como você pagou</span>
            <div className="segmented" role="group" aria-label="Como foi pago">
              <button type="button" aria-pressed={source === 'cartao'} onClick={() => setSource('cartao')}>
                Cartão de crédito
              </button>
              <button type="button" aria-pressed={source === 'conta'} onClick={() => setSource('conta')}>
                Pix ou débito
              </button>
            </div>
          </div>
        )}
        {onCard && (
          <label className="field">
            <span>Parcelas</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={1}
              max={48}
              value={parcels}
              onChange={(e) => setParcels(e.target.value)}
            />
            {amount !== null && Number.isInteger(times) && times > 1 && (
              <p className="card-text">
                {times} parcelas de {formatMoney(Math.floor(amount / times))}: uma sai do livre a cada mês, a partir
                deste.
              </p>
            )}
          </label>
        )}
        <label className="field">
          <span>Categoria (opcional)</span>
          <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Escolher depois</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="form-actions">
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Anotar
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface EntriesProps {
  data: FinanceData;
  onlyUncategorized: boolean;
  /** No começo guiado: a lista dos sem categoria traz também os de antes do dia de início. */
  withBefore?: boolean;
}

export function Entries({ data, onlyUncategorized, withBefore = false }: EntriesProps) {
  const { month, categories, summary, reload, rev } = data;
  const startDate = summary.settings.startDate;
  const [entries, setEntries] = useState<FinEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [editing, setEditing] = useState<FinEntry | null>(null);
  const [noting, setNoting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fin.entries(onlyUncategorized ? { uncategorized: true, beforeStart: withBefore } : { month });
      setEntries(r.entries);
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
    // `rev` muda quando a Áurea anota algo pela conversa: a lista busca de novo.
  }, [month, onlyUncategorized, withBefore, rev]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    await Promise.all([load(), reload()]);
  }, [load, reload]);

  const setCategory = async (entry: FinEntry, categoryId: string | null) => {
    setSaving(entry.id);
    setNotice(null);
    setError(null);
    try {
      const r = await fin.updateEntry(entry.id, { categoryId });
      const name = categories.find((c) => c.id === categoryId)?.name;
      if (r.alsoChanged > 0 && name) {
        setNotice(
          r.alsoChanged === 1
            ? `Mais 1 lançamento igual também virou ${name}. Os próximos já chegam assim.`
            : `Mais ${r.alsoChanged} lançamentos iguais também viraram ${name}. Os próximos já chegam assim.`,
        );
      }
      await refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(null);
    }
  };

  // Um título por dia.
  const days: { date: string; items: FinEntry[] }[] = [];
  for (const entry of entries ?? []) {
    const last = days[days.length - 1];
    if (last && last.date === entry.date) last.items.push(entry);
    else days.push({ date: entry.date, items: [entry] });
  }

  const pending = summary.pending.uncategorized + (withBefore ? summary.pending.uncategorizedBefore : 0);

  return (
    <>
      <div className="fin-filter">
        <div className="segmented" role="group" aria-label="Quais lançamentos mostrar">
          <button
            type="button"
            aria-pressed={!onlyUncategorized}
            onClick={() => {
              window.location.hash = '#/financas/lancamentos';
            }}
          >
            Do mês
          </button>
          <button
            type="button"
            aria-pressed={onlyUncategorized}
            onClick={() => {
              window.location.hash = '#/financas/lancamentos/sem-categoria';
            }}
          >
            Sem categoria{pending > 0 ? ` (${pending})` : ''}
          </button>
        </div>
        {!onlyUncategorized && (
          <MonthNav month={month} min={data.minMonth} max={data.maxMonth} onChange={data.setMonth} />
        )}
        {summary.settings.setupDone && (
          <button type="button" className="btn small fin-filter-end" onClick={() => setNoting(true)}>
            <Icon name="mais" size={18} /> Anotar um gasto
          </button>
        )}
      </div>

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="alert ok" role="status">
          {notice}
        </p>
      )}

      <section className={loading ? 'card fin-busy' : 'card'}>
        {entries === null ? (
          <p className="card-text">Carregando…</p>
        ) : entries.length === 0 ? (
          <p className="card-text">
            {onlyUncategorized
              ? 'Tudo classificado. Nenhum lançamento sem categoria.'
              : `Nenhum lançamento em ${monthName(month)}. Envie a fatura e o extrato na aba Importar, ou anote um gasto à mão.`}
          </p>
        ) : (
          <>
            <p className="card-text">
              {onlyUncategorized
                ? 'Escolha a categoria de cada um. A escolha vale para os iguais e para os próximos que chegarem.'
                : 'Pelo dia da compra. A parcela aparece no mês em que ela conta.'}
            </p>
            {days.map((day) => (
              <div key={day.date} className="fin-day">
                <h3>
                  {dayMonth(day.date)}
                  {onlyUncategorized ? `/${day.date.slice(0, 4)}` : ''}
                </h3>
                <ul className="fin-entries">
                  {day.items.map((entry) => (
                    <li key={entry.id}>
                      <span className="fin-row-main">
                        {entry.description}
                        {entry.manual && <span className="tag">anotado</span>}
                        <small>
                          {entry.source === 'cartao' ? 'cartão' : 'conta'}
                          {entry.date < startDate ? ' · antes do início' : ''}
                          {entry.parcel ? ` · parcela ${entry.parcel} de ${entry.parcelOf ?? '?'}` : ''}
                          {entry.billName ? ` · pagou ${entry.billName}` : ''}
                        </small>
                      </span>
                      <span className="fin-amount">{formatMoney(entry.amount, { sign: true })}</span>
                      <CategorySelect
                        categories={categories}
                        value={entry.categoryId}
                        label={`Categoria de ${entry.description}`}
                        disabled={saving === entry.id}
                        quiet={entry.billMonthId !== null}
                        onChange={(categoryId) => void setCategory(entry, categoryId)}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Detalhes de ${entry.description}`}
                        onClick={() => setEditing(entry)}
                      >
                        <Icon name="lapis" size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {entries.length >= 800 && <p className="card-text">Mostrando os 800 primeiros.</p>}
          </>
        )}
      </section>

      {editing && <EntryModal entry={editing} data={data} onClose={() => setEditing(null)} onSaved={refresh} />}
      {noting && <NoteModal data={data} onClose={() => setNoting(false)} onSaved={refresh} />}
    </>
  );
}
