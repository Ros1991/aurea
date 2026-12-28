import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  addMonths,
  dayMonth,
  formatMoney,
  monthName,
  monthOf,
  startDateLimits,
  type FinBill,
} from '../../../shared/finance';
import { messageOf } from '../api';
import { Icon } from '../components/Icon';
import { fin, type SettingsInput } from './api';
import { BillForm, BillList } from './Bills';
import { Entries } from './Entries';
import type { FinanceData } from './Finance';
import { ImportPage } from './ImportPage';
import { MoneyInput } from './ui';

// Começo guiado: o caminho de quem está chegando. A pessoa escolhe o dia de corte, informa a conta,
// o cartão e o salário, cadastra o que paga todo mês e faz a primeira importação. Enquanto ela não
// conclui, as abas de finanças não aparecem e nenhum aviso de finanças é enviado.

const STEPS = ['Dia de início', 'Conta e cartão', 'Contas do mês', 'Importação', 'Concluir'];

/**
 * Passo pedido no endereço ("#/financas/comeco/3"). Os links das telas reaproveitadas aqui dentro
 * (importar, lançamentos sem categoria…) caem no passo que mostra aquela tela.
 */
export function startStep(part: string, detail: string): number {
  if (part === 'comeco') {
    const n = Number(detail);
    return Number.isInteger(n) && n >= 1 && n <= STEPS.length ? n : 1;
  }
  if (part === 'ajustes') return 2;
  if (part === 'contas') return 3;
  if (part === 'importar') return 4;
  if (part === 'lancamentos') return 5;
  return 1;
}

function go(step: number) {
  window.location.hash = `#/financas/comeco/${step}`;
  window.scrollTo({ top: 0 });
}

const fullDate = (date: string) => `${dayMonth(date)}/${date.slice(0, 4)}`;

export function StartSteps({ step }: { step: number }) {
  const current = useRef<HTMLAnchorElement>(null);
  // Em tela estreita os passos rolam para o lado: o passo atual fica sempre à vista.
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [step]);

  return (
    <nav className="fin-stepper" aria-label="Passos para começar">
      <ol>
        {STEPS.map((label, i) => {
          const n = i + 1;
          return (
            <li key={label}>
              <a
                ref={n === step ? current : undefined}
                href={`#/financas/comeco/${n}`}
                className={n === step ? 'active' : n < step ? 'done' : ''}
                aria-current={n === step ? 'step' : undefined}
                aria-label={`Passo ${n}: ${label}`}
              >
                <span className="fin-step-n" aria-hidden="true">
                  {n}
                </span>
                {label}
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

interface StepNavProps {
  step: number;
  /** Texto do botão principal; por padrão, "Continuar". */
  next?: string;
  busy?: boolean;
  /** Sem `onNext`, o botão principal envia o formulário em volta. */
  onNext?: () => void;
  children?: ReactNode;
}

function StepNav({ step, next = 'Continuar', busy, onNext, children }: StepNavProps) {
  return (
    <div className="fin-actions fin-step-nav">
      <button type={onNext ? 'button' : 'submit'} className="btn primary" disabled={busy} onClick={onNext}>
        {next}
      </button>
      {step > 1 && (
        <button type="button" className="btn ghost" disabled={busy} onClick={() => go(step - 1)}>
          Voltar
        </button>
      )}
      {children}
    </div>
  );
}

// ---------- 1. Dia de início ----------

function StepDate({ data }: { data: FinanceData }) {
  const { settings, today } = data.summary;
  const { min, max } = startDateLimits(today);
  const [date, setDate] = useState(settings.startDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const thisMonth = monthOf(today);
  const nextMonth = addMonths(thisMonth, 1);
  const shortcuts = [
    { value: `${thisMonth}-01`, label: `1º de ${monthName(thisMonth)}` },
    { value: `${nextMonth}-01`, label: `1º de ${monthName(nextMonth)}` },
    { value: today, label: 'Hoje' },
  ].filter((option, i, all) => all.findIndex((o) => o.value === option.value) === i);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!date) {
      setError('Escolha o dia em que o controle começa.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await fin.updateSettings({ startDate: date });
      await data.reload();
      go(2);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const partial = date && date.slice(8, 10) !== '01';

  return (
    <form className="card" onSubmit={(e) => void submit(e)}>
      <h2>Em que dia o seu controle começa?</h2>
      <p className="card-text">
        Este é o dia de corte. O que aconteceu antes dele fica de fora das contas; dali em diante, tudo entra. O mais
        simples é começar no dia 1º de um mês, para todo mês aparecer inteiro, mas a escolha é sua.
      </p>

      <div className="segmented" role="group" aria-label="Sugestões de dia de início">
        {shortcuts.map((option) => (
          <button key={option.value} type="button" aria-pressed={date === option.value} onClick={() => setDate(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Ou escolha outro dia</span>
        <input
          className="input"
          type="date"
          value={date}
          min={min}
          max={max}
          onChange={(e) => setDate(e.target.value)}
          required
        />
      </label>

      {date && (
        <ul className="fin-bullets fin-note">
          {partial && (
            <li>
              Começando em {fullDate(date)}, {monthName(monthOf(date))} fica como mês parcial: só entram os gastos e as
              contas desse dia em diante.
            </li>
          )}
          {date > today && <li>Até lá você já pode cadastrar as contas e enviar as faturas do cartão.</li>}
          {date < today && (
            <li>
              Como esse dia já passou, tenha em mãos o saldo que a conta tinha em {fullDate(date)} e o extrato dali até
              hoje.
            </li>
          )}
          <li>
            Compras parceladas feitas antes de {fullDate(date)} não contam como gasto novo: entram como dívida que já
            existia e vão sendo descontadas do seu livre para gastar a cada mês.
          </li>
        </ul>
      )}

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      <StepNav step={1} busy={busy} />
    </form>
  );
}

// ---------- 2. Conta, cartão e salário ----------

function StepAccount({ data }: { data: FinanceData }) {
  const { settings, salaries, today } = data.summary;
  // O salário que cai logo depois do início é o do mês anterior; os meses seguintes repetem o valor.
  const salaryMonth = addMonths(monthOf(settings.startDate), -1);
  const [opening, setOpening] = useState<number | null>(settings.openingSet ? settings.openingBalance : null);
  const [closingDay, setClosingDay] = useState(String(settings.closingDay));
  const [dueDay, setDueDay] = useState(String(settings.dueDay));
  const [salaryDay, setSalaryDay] = useState(String(settings.salaryDay));
  const [salary, setSalary] = useState<number | null>(
    salaries.find((s) => s.month === salaryMonth)?.forecast ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: SettingsInput = {
      closingDay: Number(closingDay),
      dueDay: Number(dueDay),
      salaryDay: Number(salaryDay),
    };
    // Campo vazio não vira "saldo zero": o saldo fica para depois.
    if (opening !== null) body.openingBalance = opening;
    setBusy(true);
    setError(null);
    try {
      await fin.updateSettings(body);
      if (salary !== null) await fin.setSalary(salaryMonth, salary);
      await data.reload();
      go(3);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const day = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        type="number"
        inputMode="numeric"
        min={1}
        max={28}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
      />
    </label>
  );

  return (
    <form className="card" onSubmit={(e) => void submit(e)}>
      <h2>Sua conta</h2>
      <label className="field">
        <span>Saldo da conta em {fullDate(settings.startDate)}</span>
        <MoneyInput value={opening} onChange={setOpening} />
      </label>
      <p className="card-text">
        Use o saldo do começo desse dia e some o que estiver em aplicação automática do banco (no Banco do Brasil, o
        BB Rende Fácil): para o controle, é o mesmo dinheiro.{' '}
        {settings.startDate > today
          ? 'Como esse dia ainda não chegou, pode deixar em branco e informar depois, na aba Ajustes.'
          : 'Se não souber agora, deixe em branco e informe depois, na aba Ajustes.'}
      </p>

      <h2>Seu cartão de crédito</h2>
      <div className="field-row">
        {day('A fatura fecha no dia', closingDay, setClosingDay)}
        {day('A fatura vence no dia', dueDay, setDueDay)}
      </div>
      <p className="card-text">Se você não usa cartão de crédito, deixe como está.</p>

      <h2>Seu salário</h2>
      <div className="field-row">
        <label className="field">
          <span>Quanto você espera receber por mês</span>
          <MoneyInput value={salary} onChange={setSalary} />
        </label>
        {day('O salário cai no dia', salaryDay, setSalaryDay)}
      </div>
      <p className="card-text">
        O controle considera que o salário que cai num mês é o que você ganhou no mês anterior. O valor previsto vale
        para todos os meses até você mudar, na aba Contas, e é trocado pelo valor real quando o depósito aparece no
        extrato.
      </p>

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      <StepNav step={2} busy={busy} />
    </form>
  );
}

// ---------- 3. Contas de todo mês ----------

function StepBills({ data }: { data: FinanceData }) {
  const [editing, setEditing] = useState<FinBill | 'nova' | null>(null);
  const count = data.bills.length;

  return (
    <>
      <section className="card">
        <h2>O que você paga todo mês</h2>
        <p className="card-text">
          Cadastre as contas que se repetem: condomínio ou aluguel, parcela do carro, seguro, água, luz, internet. As
          de uma vez por ano, como IPVA e IPTU, também entram aqui. Cada conta vira uma tarefa na agenda no dia do
          vencimento, e a tarefa é marcada sozinha quando o pagamento aparece no extrato.
        </p>
        <BillList bills={data.bills} onEdit={setEditing} />
        <div className="fin-actions">
          <button type="button" className="btn" onClick={() => setEditing('nova')}>
            <Icon name="mais" size={18} /> Nova conta
          </button>
        </div>
      </section>
      <StepNav step={3} next={count === 0 ? 'Pular por enquanto' : 'Continuar'} onNext={() => go(4)} />
      {editing && <BillForm bill={editing === 'nova' ? null : editing} data={data} onClose={() => setEditing(null)} />}
    </>
  );
}

// ---------- 4. Primeira importação ----------

function StepImport({ data }: { data: FinanceData }) {
  const { settings, pending, today } = data.summary;
  const start = fullDate(settings.startDate);
  const future = settings.startDate > today;

  return (
    <>
      <section className="card">
        <h2>Primeira importação</h2>
        <p className="card-text">
          Baixe os arquivos no site ou no aplicativo do seu banco e envie aqui, um de cada vez. O sistema mostra o que
          leu antes de guardar, e enviar o mesmo arquivo duas vezes não duplica nada.
        </p>
        <ol className="fin-steps">
          <li>
            <strong>Faturas do cartão</strong> (arquivo de texto, .txt): a última fatura fechada e a fatura em aberto.
            É delas que saem as compras parceladas que você já tem.
          </li>
          <li>
            <strong>Extrato da conta</strong> (.ofx ou .csv):{' '}
            {future
              ? `a partir de ${start}. Como esse dia ainda não chegou, o extrato fica para depois; se quiser, envie o do mês atual só para o sistema já aprender as suas categorias.`
              : `de ${start} até hoje. É por ele que o salário e os pagamentos das contas são reconhecidos.`}
          </li>
        </ol>
        <p className="card-text">
          O que for de antes de {start} fica guardado só para calcular a dívida parcelada e a média dos seus gastos; não
          entra no resultado dos meses. Por enquanto a fatura é lida no formato do Banco do Brasil; o extrato em OFX
          costuma funcionar com outros bancos também.
        </p>
      </section>
      <ImportPage data={data} first />
      <StepNav
        step={4}
        next={pending.lastImportAt === null ? 'Pular por enquanto' : 'Continuar'}
        onNext={() => go(5)}
      />
    </>
  );
}

// ---------- 5. Conferir e concluir ----------

function StepFinish({ data, allEntries }: { data: FinanceData; allEntries: boolean }) {
  const { settings, pending, salaries } = data.summary;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const salaryMonth = addMonths(monthOf(settings.startDate), -1);
  const salary = salaries.find((s) => s.month === salaryMonth);
  const bills = data.bills.length;

  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      await fin.updateSettings({ setupDone: true });
      window.location.hash = '#/financas';
      await data.reload();
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const row = (label: string, value: ReactNode, step: number) => (
    <div className="fin-line">
      <dt>{label}</dt>
      <dd>
        {value}
        <small>
          <a href={`#/financas/comeco/${step}`}>mudar</a>
        </small>
      </dd>
    </div>
  );

  return (
    <>
      <section className="card">
        <h2>Confira e conclua</h2>
        <dl className="fin-lines">
          {row('Dia de início', fullDate(settings.startDate), 1)}
          {row(
            'Saldo da conta nesse dia',
            settings.openingSet ? formatMoney(settings.openingBalance) : 'ainda não informado',
            2,
          )}
          {row(
            salary?.real ? 'Último salário visto no extrato' : 'Salário previsto por mês',
            salary && salary.amount > 0 ? formatMoney(salary.amount) : 'ainda não informado',
            2,
          )}
          {row('Contas cadastradas', bills === 0 ? 'nenhuma ainda' : String(bills), 3)}
          {row('Arquivos do banco', pending.lastImportAt === null ? 'nenhum enviado ainda' : 'enviados', 4)}
        </dl>
        <p className="card-text">
          Nada disso é definitivo: depois de concluir, tudo continua editável nas abas Contas, Importar e Ajustes. A
          partir daí o sistema também passa a mandar os avisos de finanças (fatura fechou, salário caiu, conta que
          vence).
        </p>
      </section>

      {(pending.uncategorized + pending.uncategorizedBefore > 0 || allEntries) && (
        <>
          <section className="card">
            <h2>Classifique o que veio sem categoria</h2>
            <p className="card-text">
              Escolha a categoria uma vez e o sistema repete nos iguais e nos próximos. O mais importante é a entrada
              do seu salário (um Pix ou uma transferência, por exemplo): marque como <strong>Salário</strong> para os
              próximos depósitos serem reconhecidos sozinhos. O que é de antes do dia de início não entra nas contas,
              mas classificar agora já ensina o sistema. Se preferir, deixe para depois.
            </p>
          </section>
          <Entries data={data} onlyUncategorized={!allEntries} withBefore />
        </>
      )}

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}
      <StepNav step={5} next="Concluir e ver o resumo" busy={busy} onNext={() => void finish()} />
    </>
  );
}

// ---------- A tela ----------

interface StartProps {
  data: FinanceData;
  /** Partes do endereço depois de "#/financas/". */
  part: string;
  detail: string;
}

export function Start({ data, part, detail }: StartProps) {
  const step = startStep(part, detail);
  // A chave refaz o formulário quando o dia de início muda, para os campos mostrarem o que está salvo.
  const key = `${step}-${data.summary.settings.startDate}`;
  return (
    <>
      {step === 1 && (
        <p className="fin-intro">
          Aqui você acompanha quanto pode gastar no mês e se está juntando dinheiro ou gastando mais do que ganha. São
          cinco passos rápidos para começar; dá para pular os que quiser e voltar depois.
        </p>
      )}
      {step === 1 && <StepDate key={key} data={data} />}
      {step === 2 && <StepAccount key={key} data={data} />}
      {step === 3 && <StepBills data={data} />}
      {step === 4 && <StepImport data={data} />}
      {step === 5 && <StepFinish data={data} allEntries={part === 'lancamentos' && detail !== 'sem-categoria'} />}
    </>
  );
}
