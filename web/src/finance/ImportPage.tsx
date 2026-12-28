import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  addMonths,
  dayMonth,
  formatMoney,
  monthName,
  type ImportPreview,
  type ImportRecord,
  type ImportResult,
  type Month,
} from '../../../shared/finance';
import { messageOf } from '../api';
import { fin, readBankFile, type BankFile } from './api';
import type { FinanceData } from './Finance';

// Importar: escolher o arquivo do banco, conferir o que ele traz e só então guardar.

const FORMAT_LABEL: Record<string, string> = {
  'bb-txt': 'fatura do Banco do Brasil em texto',
  'bb-csv': 'extrato do Banco do Brasil em CSV',
  ofx: 'extrato em OFX',
};

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

function ResultNote({ result }: { result: ImportResult }) {
  return (
    <div className="alert ok" role="status">
      <p>
        <strong>Importado.</strong> {plural(result.added, 'lançamento novo', 'lançamentos novos')}
        {result.duplicates > 0 && `, ${plural(result.duplicates, 'já estava guardado', 'já estavam guardados')}`}.
      </p>
      <ul className="fin-bullets">
        {result.replaced > 0 && (
          <li>
            {plural(result.replaced, 'lançamento da fatura aberta saiu', 'lançamentos da fatura aberta saíram')} porque
            não veio na fatura fechada, que é a que vale.
          </li>
        )}
        {result.notesMatched > 0 && (
          <li>
            {plural(
              result.notesMatched,
              'anotação sua foi confirmada pelo banco: ficou o lançamento do arquivo no lugar dela',
              'anotações suas foram confirmadas pelo banco: ficaram os lançamentos do arquivo no lugar delas',
            )}
            .
          </li>
        )}
        {result.notesDropped > 0 && (
          <li>
            {plural(
              result.notesDropped,
              'anotação saiu porque não apareceu neste arquivo',
              'anotações saíram porque não apareceram neste arquivo',
            )}
            , que cobre o período {result.notesDropped === 1 ? 'dela' : 'delas'}. Se a compra existiu e ainda não
            foi lançada pelo banco, anote de novo.
          </li>
        )}
        {result.billsPaid > 0 && (
          <li>
            {plural(result.billsPaid, 'conta reconhecida como paga', 'contas reconhecidas como pagas')} (a tarefa na
            agenda foi marcada).
          </li>
        )}
        {result.salaryFound > 0 && <li>O salário foi reconhecido e o livre para gastar foi refeito.</li>}
        {result.closingBalance && (
          <li>
            Saldo informado pelo banco em {dayMonth(result.closingBalance.date)}:{' '}
            {formatMoney(result.closingBalance.amount)}. Se este é o extrato mais recente, ele deve bater com o saldo
            em conta do Resumo.
          </li>
        )}
        {result.uncategorized > 0 && (
          <li>
            {plural(result.uncategorized, 'ficou sem categoria', 'ficaram sem categoria')}.{' '}
            <a href="#/financas/lancamentos/sem-categoria">Classificar agora</a>
          </li>
        )}
      </ul>
    </div>
  );
}

/** `first`: dentro do começo guiado, que já explica o que enviar; mostra só o envio e o que já entrou. */
export function ImportPage({ data, first = false }: { data: FinanceData; first?: boolean }) {
  const { reload } = data;
  const [file, setFile] = useState<BankFile | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [invoiceMonth, setInvoiceMonth] = useState<Month | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmUndo, setConfirmUndo] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const loadImports = useCallback(async () => {
    try {
      setImports((await fin.imports()).imports);
    } catch {
      // A lista é só um apoio: se falhar, a importação continua funcionando.
    }
  }, []);

  useEffect(() => {
    void loadImports();
  }, [loadImports]);

  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    // Limpa o campo para a mesma pessoa poder escolher o mesmo arquivo de novo.
    e.target.value = '';
    if (!picked) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setResult(null);
    setPreview(null);
    try {
      const read = await readBankFile(picked);
      const r = await fin.preview(read);
      setFile(read);
      setPreview(r.preview);
      setInvoiceMonth(r.preview.invoiceMonth);
    } catch (err) {
      setFile(null);
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setFile(null);
    setPreview(null);
  };

  const confirm = async () => {
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fin.importFile(file, preview.kind === 'fatura' ? invoiceMonth : null);
      setResult(r.result);
      setFile(null);
      setPreview(null);
      await Promise.all([reload(), loadImports()]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const undo = async (id: string) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await fin.undoImport(id);
      setNotice(`Importação desfeita: ${plural(r.removed, 'lançamento retirado', 'lançamentos retirados')}.`);
      setConfirmUndo(null);
      await Promise.all([reload(), loadImports()]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const guess = preview?.invoiceMonth ?? null;
  const monthOptions = guess ? [-1, 0, 1, 2].map((n) => addMonths(guess, n)) : [];

  return (
    <>
      <section className="card">
        <h2>{first ? 'Enviar um arquivo' : 'Importar do banco'}</h2>
        {!first && (
          <p className="card-text">
            Envie a fatura do cartão (arquivo de texto, .txt) ou o extrato da conta (.csv ou .ofx), do jeito que o
            Banco do Brasil entrega. Pode enviar o mesmo período mais de uma vez: o que já está guardado não entra de
            novo.
          </p>
        )}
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
        {result && <ResultNote result={result} />}

        {!preview && (
          <div className="fin-actions">
            <input
              ref={input}
              type="file"
              accept=".txt,.csv,.ofx,text/plain,text/csv"
              className="fin-file"
              aria-label="Arquivo do banco"
              onChange={(e) => void choose(e)}
            />
            <button type="button" className="btn primary" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? 'Lendo o arquivo…' : 'Escolher arquivo'}
            </button>
          </div>
        )}

        {preview && file && (
          <div className="fin-preview">
            <h3>Confira antes de importar</h3>
            <dl className="fin-lines">
              <div className="fin-line">
                <dt>Arquivo</dt>
                <dd>{file.name}</dd>
              </div>
              <div className="fin-line">
                <dt>O que é</dt>
                <dd>
                  {preview.kind === 'fatura'
                    ? preview.invoiceClosed
                      ? 'Fatura fechada do cartão'
                      : 'Fatura em aberto (próxima fatura)'
                    : 'Extrato da conta'}
                  <small>{FORMAT_LABEL[preview.format] ?? preview.format}</small>
                </dd>
              </div>
              <div className="fin-line">
                <dt>Lançamentos</dt>
                <dd>
                  {preview.lines}
                  <small>
                    {preview.fresh === 0
                      ? 'todos já estão guardados'
                      : `${plural(preview.fresh, 'novo', 'novos')}, ${preview.lines - preview.fresh} já guardados`}
                  </small>
                </dd>
              </div>
              {preview.from && preview.to && (
                <div className="fin-line">
                  <dt>Período</dt>
                  <dd>
                    {dayMonth(preview.from)}/{preview.from.slice(0, 4)} a {dayMonth(preview.to)}/
                    {preview.to.slice(0, 4)}
                  </dd>
                </div>
              )}
              {preview.total !== null && (
                <div className="fin-line">
                  <dt>{preview.kind === 'fatura' ? 'Total da fatura' : 'Soma dos lançamentos'}</dt>
                  <dd>
                    {formatMoney(preview.total, { sign: preview.kind === 'extrato' })}
                    {preview.totalsMatch === true && <small>a soma dos lançamentos lidos confere</small>}
                  </dd>
                </div>
              )}
            </dl>

            {preview.kind === 'fatura' && guess && (
              <label className="field">
                <span>{preview.invoiceClosed ? 'Fatura com vencimento em' : 'Esta fatura vai vencer em'}</span>
                {preview.invoiceClosed ? (
                  <strong>
                    {monthName(guess)} de {guess.slice(0, 4)}
                  </strong>
                ) : (
                  <select
                    className="input"
                    value={invoiceMonth ?? guess}
                    onChange={(e) => setInvoiceMonth(e.target.value)}
                  >
                    {monthOptions.map((m) => (
                      <option key={m} value={m}>
                        {monthName(m)} de {m.slice(0, 4)}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            )}

            {preview.warnings.length > 0 && (
              <div className={preview.totalsMatch === false ? 'alert erro' : 'alert'}>
                <ul className="fin-bullets">
                  {preview.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="fin-actions">
              <button type="button" className="btn primary" disabled={busy} onClick={() => void confirm()}>
                {busy ? 'Importando…' : 'Importar'}
              </button>
              <button type="button" className="btn ghost" disabled={busy} onClick={cancel}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </section>

      {!first && (
        <section className="card">
          <h2>O que importar, e quando</h2>
          <ul className="fin-bullets">
            <li>
              <strong>Fatura fechada</strong>, depois do dia {data.summary.settings.closingDay}: traz o valor certo a
              pagar no dia {data.summary.settings.dueDay}.
            </li>
            <li>
              <strong>Fatura em aberto</strong>, quando quiser: mostra o que já foi gasto no cartão desde o último
              fechamento.
            </li>
            <li>
              <strong>Extrato da conta</strong>, de preferência toda semana: é por ele que o salário e os pagamentos das
              contas são reconhecidos.
            </li>
          </ul>
        </section>
      )}

      <section className="card">
        <h2>Importações feitas</h2>
        {imports.length === 0 ? (
          <p className="card-text">Nenhuma ainda.</p>
        ) : (
          <ul className="fin-rows">
            {imports.map((imp) => (
              <li key={imp.id}>
                <span className="fin-row-main">
                  {imp.fileName || (imp.kind === 'fatura' ? 'Fatura' : 'Extrato')}
                  <small>
                    {imp.kind === 'fatura' ? 'fatura' : 'extrato'} · {when(imp.createdAt)} ·{' '}
                    {plural(imp.added, 'novo', 'novos')}
                  </small>
                </span>
                {confirmUndo === imp.id ? (
                  <>
                    <button type="button" className="btn danger small" disabled={busy} onClick={() => void undo(imp.id)}>
                      Desfazer
                    </button>
                    <button type="button" className="btn small ghost" onClick={() => setConfirmUndo(null)}>
                      Não
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn small ghost" onClick={() => setConfirmUndo(imp.id)}>
                    Desfazer
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="card-text">Desfazer tira só os lançamentos que aquela importação trouxe.</p>
      </section>
    </>
  );
}
