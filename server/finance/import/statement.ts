import { isValidDate } from '../../../shared/agenda';
import { daysBetween, parseMoney } from '../../../shared/finance';
import { collapse, normalize } from './text';

// Extrato da conta corrente: os dois CSV que o Banco do Brasil exporta e o OFX (padrão de vários bancos).

export interface StatementLine {
  /** Dia em que o lançamento entrou no extrato. */
  postedOn: string;
  /** Dia em que aconteceu de verdade (um Pix de sábado entra no extrato na segunda). */
  date: string;
  description: string;
  /** Número do documento, só com os dígitos e sem zeros à esquerda. */
  doc: string;
  /** Centavos: entrada positiva, saída negativa. */
  amount: number;
}

export interface ParsedStatement {
  kind: 'extrato';
  format: 'bb-csv' | 'ofx';
  lines: StatementLine[];
  /** Saldo final informado no arquivo. */
  closingBalance: { date: string; amount: number } | null;
}

const BALANCE_ROWS = new Set(['SALDO ANTERIOR', 'S A L D O', 'SALDO', 'SALDO DO DIA', 'SALDO ATUAL']);

function docDigits(text: string): string {
  return text.replace(/\D/g, '').replace(/^0+/, '');
}

/** "DD/MM/AAAA" em AAAA-MM-DD; nulo se não for um dia de verdade. */
function dateFromBR(text: string): string | null {
  const m = text.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const date = `${m[3]}-${m[2]}-${m[1]}`;
  return isValidDate(date) ? date : null;
}

/**
 * Dia real do lançamento, quando o texto traz "DD/MM HH:MM" (Pix e compras no débito).
 * Só vale se cair poucos dias antes do dia do extrato; senão fica o dia do extrato.
 */
function effectiveDate(description: string, postedOn: string): string {
  const m = description.match(/\b(\d{2})\/(\d{2}) \d{2}:\d{2}\b/);
  if (!m) return postedOn;
  const year = Number(postedOn.slice(0, 4));
  for (const y of [year, year - 1]) {
    const candidate = `${y}-${m[2]}-${m[1]}`;
    if (!isValidDate(candidate)) continue;
    const gap = daysBetween(candidate, postedOn);
    if (gap >= 0 && gap <= 10) return candidate;
  }
  return postedOn;
}

// ---------- CSV ----------

/** Separa uma linha de CSV com campos entre aspas (aspas dobradas dentro do campo). */
function splitCsv(row: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (quoted) {
      if (ch === '"' && row[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === ';') {
      fields.push(field);
      field = '';
    } else field += ch;
  }
  fields.push(field);
  return fields;
}

export function isStatementCsv(text: string): boolean {
  const first = normalize(text.split(/\r?\n/).find((row) => row.trim()) ?? '');
  return first.includes('DATA') && first.includes('VALOR') && (first.includes('HISTORICO') || first.includes('LANCAMENTO'));
}

/**
 * Lê os dois formatos de CSV do BB pelo nome das colunas:
 *  - "Data","Dependencia Origem","Histórico","Data do Balancete","Número do documento","Valor"
 *    (valor com ponto decimal: -117.14);
 *  - "Data","Lançamento","Detalhes","N° documento","Valor","Tipo Lançamento"
 *    (valor no formato brasileiro: -1.234,56).
 */
export function parseStatementCsv(source: string): ParsedStatement {
  const rows = source.split(/\r?\n/).filter((row) => row.trim());
  const header = splitCsv(rows[0] ?? '').map(normalize);
  const col = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const at = {
    date: col('DATA'),
    title: col('HISTORICO', 'LANCAMENTO'),
    details: col('DETALHES'),
    doc: header.findIndex((h) => h.includes('DOCUMENTO')),
    amount: col('VALOR'),
    type: col('TIPO'),
  };
  const statement: ParsedStatement = { kind: 'extrato', format: 'bb-csv', lines: [], closingBalance: null };
  if (at.date < 0 || at.title < 0 || at.amount < 0) return statement;

  for (const row of rows.slice(1)) {
    const fields = splitCsv(row);
    const title = collapse(fields[at.title] ?? '');
    const amount = parseMoney(fields[at.amount] ?? '');
    const postedOn = dateFromBR(fields[at.date] ?? '');
    if (amount === null) continue;

    if (BALANCE_ROWS.has(normalize(title))) {
      if (normalize(title) !== 'SALDO ANTERIOR' && postedOn) statement.closingBalance = { date: postedOn, amount };
      continue;
    }
    if (!postedOn || !title) continue;

    const details = at.details >= 0 ? collapse(fields[at.details] ?? '') : '';
    const description = details ? `${title} - ${details}` : title;
    const type = at.type >= 0 ? normalize(fields[at.type] ?? '') : '';
    // Se o arquivo disser que é saída e o valor vier sem sinal, o sinal é corrigido.
    const signed = type.startsWith('SAIDA') && amount > 0 ? -amount : amount;

    statement.lines.push({
      postedOn,
      date: effectiveDate(description, postedOn),
      description,
      doc: at.doc >= 0 ? docDigits(fields[at.doc] ?? '') : '',
      amount: signed,
    });
  }
  return statement;
}

// ---------- OFX ----------

export function isOfx(text: string): boolean {
  const head = text.slice(0, 2000).toUpperCase();
  return head.includes('OFXHEADER') || head.includes('<OFX>');
}

/** É um OFX de cartão de crédito (que este leitor ainda não aceita). */
export function isCreditCardOfx(text: string): boolean {
  return /<CCSTMTRS>/i.test(text);
}

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'));
  return m ? m[1].trim() : '';
}

function dateFromOfx(text: string): string | null {
  const m = text.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  return isValidDate(date) ? date : null;
}

export function parseOfx(source: string): ParsedStatement {
  const statement: ParsedStatement = { kind: 'extrato', format: 'ofx', lines: [], closingBalance: null };
  for (const match of source.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)) {
    const block = match[1];
    const postedOn = dateFromOfx(tag(block, 'DTPOSTED'));
    const amount = parseMoney(tag(block, 'TRNAMT'));
    const name = collapse(tag(block, 'NAME'));
    const memo = collapse(tag(block, 'MEMO'));
    const description = name && memo ? `${name} - ${memo}` : name || memo;
    if (!postedOn || amount === null || !description) continue;
    if (BALANCE_ROWS.has(normalize(name || memo))) continue;
    statement.lines.push({
      postedOn,
      date: effectiveDate(description, postedOn),
      description,
      doc: docDigits(tag(block, 'FITID') || tag(block, 'CHECKNUM')),
      amount,
    });
  }
  const ledger = source.match(/<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i);
  if (ledger) {
    const amount = parseMoney(tag(ledger[1], 'BALAMT'));
    const date = dateFromOfx(tag(ledger[1], 'DTASOF'));
    if (amount !== null && date) statement.closingBalance = { date, amount };
  }
  return statement;
}
