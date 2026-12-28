import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMoney, parseMoney } from '../../../shared/finance';
import { HttpError } from '../../http';
import { parseBankFile, type ParsedInvoice, type ParsedStatement } from '../import';
import { guessInvoiceMonth, isInvoicePayment } from '../import/invoice-bb';
import { accountKey, sum } from '../import/text';
import { fixture } from './helpers';

// Leitura dos arquivos do banco: fatura fechada, fatura aberta, extrato em CSV (os dois
// desenhos) e em OFX. Todos os arquivos são inventados.

const invoice = (name: string) => parseBankFile(fixture(name)) as ParsedInvoice;
const statement = (name: string) => parseBankFile(fixture(name)) as ParsedStatement;

test('fatura fechada: cabeçalho, lançamentos e total', () => {
  const file = invoice('fatura-fechada-jan27.txt');
  assert.equal(file.kind, 'fatura');
  assert.equal(file.closed, true);
  assert.equal(file.generatedOn, '2027-01-12');
  assert.equal(file.dueDate, '2027-01-20');
  assert.equal(file.statedTotal, 101230);
  assert.equal(file.previousBalance, 150000);
  assert.equal(file.lines.length, 13);
  // Saldo anterior + lançamentos = total impresso: é a prova de que nenhuma linha ficou de fora.
  assert.equal(file.previousBalance + sum(file.lines.map((l) => l.amount)), 101230);
  assert.equal(file.totalsMatch, true);
});

test('fatura fechada: nome, cidade, seção e acentos (Windows-1252)', () => {
  const file = invoice('fatura-fechada-jan27.txt');
  const ifood = file.lines.find((l) => l.name.startsWith('IFOOD'));
  assert.deepEqual(ifood, {
    date: '2027-01-03',
    text: 'IFOOD *LANCHE TESTE CIDADE B',
    name: 'IFOOD *LANCHE TESTE',
    amount: 4550,
    section: 'Restaurantes',
    parcel: null,
  });
  // "Serviços" e "Pagamentos/Créditos" só saem certos se o arquivo for lido em Windows-1252.
  assert.equal(file.lines.find((l) => l.name === 'LOJA SEM CATEGORIA')?.section, 'Serviços');
  assert.equal(file.lines[0].section, 'Pagamentos/Créditos');
});

test('fatura fechada: parcelas, e a anuidade "TIT-PARC" que não é parcela', () => {
  const file = invoice('fatura-fechada-jan27.txt');
  const parcels = file.lines.filter((l) => l.parcel);
  assert.deepEqual(
    parcels.map((l) => [l.name, l.date, l.parcel?.n, l.parcel?.of, l.amount]),
    [
      ['LOJA DE MOVEI', '2027-01-05', 1, 10, 10000],
      // A data de uma parcela antiga é a da compra original.
      ['ELETRO ANTIGO', '2026-09-14', 4, 6, 5000],
      ['CURSO VELHO', '2026-11-02', 3, 3, 4000],
    ],
  );
  const annual = file.lines.filter((l) => l.text.includes('TIT-PARC'));
  assert.equal(annual.length, 2);
  assert.ok(annual.every((l) => l.parcel === null));
});

test('fatura fechada: pagamento da fatura anterior e compras repetidas', () => {
  const file = invoice('fatura-fechada-jan27.txt');
  const payments = file.lines.filter(isInvoicePayment);
  assert.equal(payments.length, 1);
  assert.equal(payments[0].amount, -150000);
  assert.equal(payments[0].date, '2026-12-21');
  // Duas corridas iguais no mesmo dia são dois lançamentos de verdade.
  assert.equal(file.lines.filter((l) => l.name === 'Uber UBER VIAGEM TESTE').length, 2);
});

test('fatura aberta: sem vencimento, datas sem ano e mês estimado', () => {
  const file = invoice('fatura-aberta-fev27.txt');
  assert.equal(file.closed, false);
  assert.equal(file.dueDate, null);
  assert.equal(file.generatedOn, '2027-01-25');
  assert.equal(file.statedTotal, 56224);
  assert.equal(file.totalsMatch, true);
  assert.deepEqual(
    file.lines.map((l) => [l.name, l.date, l.parcel ? `${l.parcel.n}/${l.parcel.of}` : '', l.amount]),
    [
      ['PGTO. CASH AG. 0000', '2027-01-20', '', -101230],
      ['PADARIA EXEMPLO', '2027-01-12', '', 1890],
      ['IFOOD *LANCHE TESTE', '2027-01-18', '', 6000],
      ['LOJA DE MOVEI', '2027-01-05', '2/10', 10000],
      // 14/09 sem ano: como é a parcela 5, a compra foi em setembro do ano anterior.
      ['ELETRO ANTIGO', '2026-09-14', '5/6', 5000],
      ['CELULAR NOVO', '2027-01-15', '1/3', 33334],
    ],
  );
  // Compras depois do dia 10 de janeiro: fatura que vence em fevereiro.
  assert.equal(guessInvoiceMonth(file, 10), '2027-02');
});

test('a mesma fatura, aberta e depois fechada, descreve as compras do mesmo jeito', () => {
  const open = invoice('fatura-aberta-fev27.txt');
  const closed = invoice('fatura-fechada-fev27.txt');
  assert.equal(closed.closed, true);
  assert.equal(closed.dueDate, '2027-02-20');
  assert.equal(closed.statedTotal, 59224);
  assert.equal(closed.totalsMatch, true);
  const purchases = (file: ParsedInvoice) =>
    file.lines.filter((l) => !isInvoicePayment(l)).map((l) => `${l.date}|${l.name}|${l.amount}`);
  // A fechada traz tudo o que a aberta trazia, mais a compra feita depois.
  for (const line of purchases(open)) assert.ok(purchases(closed).includes(line), line);
  assert.equal(purchases(closed).length, purchases(open).length + 1);
});

test('extrato CSV clássico: movimentações, linhas de saldo e dia real do Pix', () => {
  const file = statement('extrato-jan27.csv');
  assert.equal(file.kind, 'extrato');
  assert.equal(file.format, 'bb-csv');
  assert.equal(file.lines.length, 11);
  assert.deepEqual(file.closingBalance, { date: '2027-01-29', amount: 351425 });
  // "Saldo Anterior" e "S A L D O" não são movimentação.
  assert.ok(file.lines.every((l) => !/saldo/i.test(l.description)));
  // Saldo anterior (2.000,00) + movimentações = saldo final do arquivo.
  assert.equal(200000 + sum(file.lines.map((l) => l.amount)), 351425);

  assert.deepEqual(file.lines[0], {
    postedOn: '2027-01-04',
    // O Pix foi feito no sábado, dia 2, e entrou no extrato na segunda, dia 4.
    date: '2027-01-02',
    description: 'Pix - Enviado - 02/01 10:15 FULANO DA FEIRA',
    doc: '10401',
    amount: -12000,
  });
  const card = file.lines.find((l) => l.description.startsWith('Pagto'));
  assert.equal(card?.description, 'Pagto cartão crédito');
  assert.equal(card?.amount, -101230);
});

test('extrato CSV do aplicativo: valores no formato brasileiro e sinal pelo tipo', () => {
  const file = statement('extrato-app-fev27.csv');
  assert.equal(file.format, 'bb-csv');
  assert.deepEqual(
    file.lines.map((l) => [l.postedOn, l.description, l.amount]),
    [
      ['2027-02-05', 'Pagamento de Boleto - CONDOMINIO EXEMPLO', -85000],
      ['2027-02-10', 'Pix - Recebido - 10/02 08:30 12345678000199 EMPRESA EXEMPLO LTDA', 950000],
      // Veio "110,10" sem sinal, com o tipo "Saída".
      ['2027-02-12', 'Pagamento de Boleto - COMPANHIA DE AGUA', -11010],
    ],
  );
  assert.deepEqual(file.closingBalance, { date: '2027-02-28', amount: 1205415 });
});

test('extrato OFX traz os mesmos lançamentos do CSV', () => {
  const csv = statement('extrato-jan27.csv');
  const ofx = statement('extrato-jan27.ofx');
  assert.equal(ofx.format, 'ofx');
  assert.deepEqual(ofx.closingBalance, { date: '2027-01-29', amount: 351425 });
  assert.deepEqual(ofx.lines, csv.lines);
});

test('texto do Pix sem o que muda a cada vez (data, hora, CNPJ)', () => {
  assert.equal(
    accountKey('Pix - Recebido - 10/01 09:00 12345678000199 EMPRESA EXEMPLO LTDA'),
    'PIX - RECEBIDO - EMPRESA EXEMPLO LTDA',
  );
  assert.equal(
    accountKey('Pix - Recebido - 10/02 08:30 12345678000199 EMPRESA EXEMPLO LTDA'),
    'PIX - RECEBIDO - EMPRESA EXEMPLO LTDA',
  );
  assert.equal(accountKey('Pagto cartão crédito'), 'PAGTO CARTAO CREDITO');
});

test('arquivos que não servem são recusados com uma explicação', () => {
  const refuses = (bytes: Uint8Array, expected: RegExp) =>
    assert.throws(
      () => parseBankFile(bytes),
      (err: unknown) => err instanceof HttpError && err.status === 400 && expected.test(err.message),
    );
  const text = (s: string) => new TextEncoder().encode(s);
  refuses(new Uint8Array(), /vazio/);
  refuses(text('%PDF-1.7 qualquer coisa'), /PDF/);
  refuses(text('uma anotação qualquer\nsem nada de banco'), /Não reconheci/);
  refuses(text('"Data","Lançamento","Detalhes","N° documento","Valor","Tipo Lançamento"\n'), /nenhuma movimentação/);
  refuses(text('OFXHEADER:100\n<OFX><CCSTMTRS></CCSTMTRS></OFX>'), /cartão de crédito/);
});

test('dinheiro: leitura e escrita', () => {
  assert.equal(parseMoney('1.234,56'), 123456);
  assert.equal(parseMoney('-117.14'), -11714);
  assert.equal(parseMoney('1.234'), 123400);
  assert.equal(parseMoney('R$ 80'), 8000);
  assert.equal(parseMoney('abc'), null);
  assert.equal(formatMoney(123456), 'R$ 1.234,56');
  assert.equal(formatMoney(-5), '-R$ 0,05');
  assert.equal(formatMoney(100000, { sign: true }), '+R$ 1.000,00');
});
