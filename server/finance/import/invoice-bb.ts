import { addMonths, dateIn, daysBetween, monthOf, shiftMonths, type Month } from '../../../shared/finance';
import { isValidDate } from '../../../shared/agenda';
import { centsFromBR, collapse, normalize, sum } from './text';

// Fatura do cartão do Banco do Brasil no texto de 80 colunas do "SISBB / Auto-Atendimento".
// O mesmo leitor serve para a fatura fechada (datas DD.MM.AAAA) e para os "lançamentos futuros"
// da fatura aberta (datas DD/MM, sem ano).

export interface InvoiceLine {
  /** Dia da compra. Numa parcela, é o dia da compra original. */
  date: string;
  /** Texto do lançamento como veio, com um espaço só entre as palavras. */
  text: string;
  /** Nome do estabelecimento (sem cidade nem número da parcela): é o que identifica o lançamento. */
  name: string;
  /** Centavos, com o sinal do arquivo: compra positiva, pagamento e crédito negativos. */
  amount: number;
  /** Seção do banco em que o lançamento veio (Restaurantes, Saúde...). */
  section: string;
  parcel: { n: number; of: number } | null;
}

export interface ParsedInvoice {
  kind: 'fatura';
  format: 'bb-txt';
  /** Dia em que o arquivo foi gerado. */
  generatedOn: string | null;
  /** Fatura fechada (traz vencimento) ou aberta (lançamentos futuros). */
  closed: boolean;
  dueDate: string | null;
  /** Total a pagar impresso no arquivo. */
  statedTotal: number | null;
  previousBalance: number;
  lines: InvoiceLine[];
  /** Saldo anterior + lançamentos = total impresso. Nulo quando o arquivo não traz total. */
  totalsMatch: boolean | null;
}

const VALUE = '(-?[\\d.]+,\\d{2})';
const TAIL = new RegExp(`^(.*?)\\s+${VALUE}\\s+${VALUE}\\s*$`);
const CLOSED_DATE = /^(\d{2})\.(\d{2})\.(\d{4})/;
const OPEN_DATE = /^(\d{2})\/(\d{2})\s{4}/;
// "PARC 03/10" só conta como parcela quando vem depois de um espaço: "TIT-PARC 06/12" é a anuidade.
const PARCEL = /^(.*?)\s+PARC (\d{2})\/(\d{2})(?=\s|$)/;
/** Largura do texto (nome + cidade) antes das duas letras do país. */
const TEXT_WIDTH = { closed: 37, open: 39 };
const NAME_WIDTH = 23;

export function isBBInvoice(text: string): boolean {
  const head = normalize(text.slice(0, 4000));
  return head.includes('FATURA DO CARTAO DE CREDITO') && head.includes('DEMONSTRATIVO');
}

/** Numa data sem ano, escolhe o ano que deixa o dia mais perto de `near`. */
function withYear(day: string, month: string, near: string): string | null {
  const year = Number(near.slice(0, 4));
  let best: string | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const candidate = `${y}-${month}-${day}`;
    if (!isValidDate(candidate)) continue;
    if (!best || Math.abs(daysBetween(candidate, near)) < Math.abs(daysBetween(best, near))) best = candidate;
  }
  return best;
}

export function parseBBInvoice(source: string): ParsedInvoice {
  const rows = source.split(/\r?\n/);
  const invoice: ParsedInvoice = {
    kind: 'fatura',
    format: 'bb-txt',
    generatedOn: null,
    closed: true,
    dueDate: null,
    statedTotal: null,
    previousBalance: 0,
    lines: [],
    totalsMatch: null,
  };
  let section = '';
  let totalLine: number | null = null;
  let inStatement = false;

  for (const row of rows) {
    const flat = normalize(row);
    if (!flat) continue;

    if (!inStatement) {
      const generated = row.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+Auto-Atendimento/);
      if (generated) invoice.generatedOn = `${generated[3]}-${generated[2]}-${generated[1]}`;
      const due = row.match(/^Vencimento\s*:\s*(\d{2})\.(\d{2})\.(\d{4})/);
      if (due) invoice.dueDate = `${due[3]}-${due[2]}-${due[1]}`;
      const total = flat.match(/^TOTAL DA FATURA\s*:\s*R\$\s*([\d.]+,\d{2})/);
      if (total) invoice.statedTotal = centsFromBR(total[1]);
      if (/L A N C A M E N T O S\s+F U T U R O S/.test(flat)) invoice.closed = false;
      if (flat === 'DEMONSTRATIVO') inStatement = true;
      continue;
    }

    // Depois do total vêm os resumos (limites, encargos, pontos), que não são lançamentos.
    if (flat.startsWith('RESUMO EM ') || flat.startsWith('LIMITES')) break;

    const tail = row.match(TAIL);
    if (!tail) {
      // Linha sem valores: título de seção ou o nome do titular do cartão ("1 - NOME").
      if (/^\s{5,}\S/.test(row) && !/^-+$/.test(flat) && !/^\d+\s*-\s*\S/.test(flat)) section = collapse(row);
      continue;
    }

    const body = tail[1];
    const amount = centsFromBR(tail[2]);
    const bodyFlat = normalize(body);
    if (bodyFlat === 'SALDO FATURA ANTERIOR' || bodyFlat.startsWith('SALDO FATURA ANTERIOR ')) {
      invoice.previousBalance = amount;
      continue;
    }
    if (bodyFlat === 'SUBTOTAL') continue;
    if (bodyFlat === 'TOTAL') {
      totalLine = amount;
      continue;
    }

    const closedDate = body.match(CLOSED_DATE);
    const openDate = closedDate ? null : body.match(OPEN_DATE);
    if (!closedDate && !openDate) continue;

    const rest = body.slice(closedDate ? 10 : 9);
    const width = closedDate ? TEXT_WIDTH.closed : TEXT_WIDTH.open;
    // Com país, o texto ocupa a largura exata e as duas letras vêm coladas no fim.
    const hasCountry = rest.length === width + 2 && /^[A-Z]{2}$/.test(rest.slice(width));
    const text = hasCountry ? rest.slice(0, width) : rest;

    const parcelMatch = text.match(PARCEL);
    const parcel = parcelMatch ? { n: Number(parcelMatch[2]), of: Number(parcelMatch[3]) } : null;
    const validParcel = parcel && parcel.of >= 2 && parcel.n >= 1 && parcel.n <= parcel.of ? parcel : null;
    const name = collapse(validParcel && parcelMatch ? parcelMatch[1] : text.slice(0, NAME_WIDTH));

    let date: string | null;
    if (closedDate) {
      date = `${closedDate[3]}-${closedDate[2]}-${closedDate[1]}`;
    } else {
      // Sem ano: a compra à vista é de perto do dia em que o arquivo foi gerado; a parcela N é de
      // uma compra feita N-1 meses antes disso.
      const generated = invoice.generatedOn;
      if (!generated || !openDate) continue;
      const near = validParcel ? shiftMonths(generated, -(validParcel.n - 1)) : generated;
      date = withYear(openDate[1], openDate[2], near);
    }
    if (!date || !isValidDate(date)) continue;

    invoice.lines.push({ date, text: collapse(text), name, amount, section, parcel: validParcel });
  }

  // Só a fatura fechada informa o vencimento.
  invoice.closed = invoice.closed && invoice.dueDate !== null;
  const total = invoice.statedTotal ?? totalLine;
  if (invoice.statedTotal === null) invoice.statedTotal = totalLine;
  invoice.totalsMatch =
    total === null ? null : invoice.previousBalance + sum(invoice.lines.map((l) => l.amount)) === total;
  return invoice;
}

/** Lançamento que é pagamento da fatura anterior (e não compra nem crédito). */
export function isInvoicePayment(line: InvoiceLine): boolean {
  return line.amount < 0 && /^PGTO\b/.test(normalize(line.name));
}

/**
 * Mês de vencimento de uma fatura aberta, que o arquivo não informa. Compra feita até o dia do
 * fechamento entra na fatura do próprio mês; depois dele, na do mês seguinte.
 */
export function guessInvoiceMonth(invoice: ParsedInvoice, closingDay: number): Month | null {
  if (invoice.dueDate) return monthOf(invoice.dueDate);
  const purchases = invoice.lines.filter((l) => !l.parcel && !isInvoicePayment(l) && l.amount > 0);
  const latest = purchases.map((l) => l.date).sort().pop() ?? invoice.generatedOn;
  if (!latest) return null;
  const month = monthOf(latest);
  return Number(latest.slice(8, 10)) > closingDay ? addMonths(month, 1) : month;
}

export function invoiceDueDate(month: Month, dueDay: number): string {
  return dateIn(month, dueDay);
}
