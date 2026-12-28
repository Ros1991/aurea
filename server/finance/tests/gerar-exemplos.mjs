// Gera os arquivos de exemplo FICTÍCIOS usados nos testes do módulo financeiro.
// Nomes, lojas, cidades e valores são inventados; o que imita o banco é só o desenho das colunas.
//
// Para gerar de novo: node server/finance/tests/gerar-exemplos.mjs server/finance/tests/fixtures
import { mkdirSync, writeFileSync as write } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) throw new Error('Informe a pasta de saída.');
mkdirSync(out, { recursive: true });

// A fatura e o CSV saem em Windows-1252, como no banco; o OFX sai em UTF-8.
const writeFileSync = (path, text) => write(path, text, path.endsWith('.ofx') ? 'utf8' : 'latin1');

const money = (v) => {
  const neg = v < 0;
  const cents = Math.round(Math.abs(v) * 100);
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${whole},${String(cents % 100).padStart(2, '0')}`;
};
const values = (v) => money(v).padStart(20) + '0,00'.padStart(12);
const center = (text) => ' '.repeat(Math.floor((80 - text.length) / 2)) + text;
const rule = '-'.repeat(80);
const blank = (n) => Array(n).fill('');
const section = (name) => ['         ' + name.padEnd(44)];
const gap = ['                                                     ', ' '];

// ---------- Fatura ----------

function invoice({ generated, time, closed, due, total, minimum, holder, previous, blocks }) {
  const rows = [
    ...blank(19),
    center('SISBB - Sistema de Informações Banco do Brasil'),
    generated + 'Auto-Atendimento'.padStart(39) + time.padStart(31),
    center('Fatura do Cartão de Crédito'),
    ' ',
    ' ',
    'Cliente         : FULANO DE TAL EXEMPLO            ',
    'Nr.Cartão       : 0000.****.****.0000         ',
    'Modalidade      : CARTAO FICTICIO DE TESTE         ',
    ' ',
  ];
  if (closed) {
    rows.push(`Vencimento      : ${due}          `, `Total da fatura : R$ ${money(total)}      `);
    rows.push(`Pagamento mínimo: R$ ${money(minimum)}       `, ' ');
  } else {
    rows.push(rule, center('L A N Ç A M E N T O S    F U T U R O S'), rule, ' ');
  }
  rows.push('DEMONSTRATIVO', rule);
  rows.push('Data     Transações                             País        Valor R$   Valor US$', rule);
  rows.push(...gap.slice(0, 1), ' ', '         ' + holder.padEnd(44), gap[0]);
  rows.push('         SALDO FATURA ANTERIOR                  BR' + values(previous).slice(2), ...gap);
  for (const block of blocks) {
    if (block.group) rows.push(...section(block.group), ' ');
    rows.push(...section(block.name));
    for (const line of block.lines) rows.push(line);
    rows.push(...(block.tight ? [' '] : gap));
  }
  rows.push('         SubTotal' + ' '.repeat(34) + values(total).slice(2), ...gap);
  rows.push('         Total   ' + ' '.repeat(34) + values(total).slice(2));
  if (closed) {
    rows.push(' ', ' ', 'RESUMO EM REAL', rule);
    rows.push('   Saldo      Pagamento/    Compras/       Total     Lim. extra         Saldo   ');
    rows.push(rule, `  ${money(previous)} -   -${money(previous)} +   ${money(total)} =    ${money(total)} -       0,00 =       ${money(total)}`);
    rows.push(rule, ' ', 'LIMITES - R$', rule, 'Total para transações à vista        : 10.000,00');
  }
  rows.push(...blank(10));
  return rows.join('\r\n') + '\r\n';
}

// Linha da fatura fechada: data colada no nome; nome (23) + cidade (14) + país.
const c = (date, name, city, value) => date + name.padEnd(23) + city.padEnd(14) + 'BR' + values(value);
const cParc = (date, name, n, of, city, value) =>
  date + name.padEnd(13) + ` PARC ${n}/${of} ` + city.padEnd(12) + 'BR' + values(value);
const cPay = (date, text, value) => date + text.padEnd(40) + values(value).slice(1);
// Linha da fatura aberta: DD/MM, quatro espaços; nome (23) + cidade (16) + país.
const o = (date, name, city, value) => date + '    ' + name.padEnd(23) + city.padEnd(16) + 'BR' + values(value).slice(2);
const oParc = (date, name, n, of, city, value) =>
  date + '    ' + name.padEnd(13) + ` PARC ${n}/${of} ` + city.padEnd(14) + 'BR' + values(value).slice(2);
const oPay = (date, text, value) => date + '    ' + text.padEnd(42) + values(value).slice(3);

writeFileSync(
  join(out, 'fatura-fechada-jan27.txt'),
  invoice({
    generated: '12/01/2027',
    time: '09:15:00',
    closed: true,
    due: '20.01.2027',
    total: 1012.3,
    minimum: 151.85,
    holder: '1 - FULANO DE TAL EXEMPLO',
    previous: 1500,
    blocks: [
      {
        name: 'Pagamentos/Créditos',
        lines: [
          c('07.01.2027', 'DESC AUTOMATICO ANUD. T', 'IT-PARC 02/12', -20),
          cPay('21.12.2026', 'PGTO DEBITO CONTA 0000 000000000  200000', -1500),
        ],
      },
      {
        name: 'Restaurantes',
        lines: [
          c('15.12.2026', 'RESTAURANTE EXEMPLO', 'CIDADE A', 80),
          c('03.01.2027', 'IFOOD *LANCHE TESTE', 'CIDADE B', 45.5),
        ],
      },
      { name: 'Supermercados', lines: [c('20.12.2026', 'MERCADO FICTICIO', 'CIDADE A', 200)] },
      {
        name: 'Serviços',
        lines: [
          c('08.01.2027', 'LOJA SEM CATEGORIA', 'CIDADE A', 150),
          c('08.01.2027', 'SEGURO EXEMPLO Parc1', 'CIDADE C', 300),
        ],
      },
      {
        name: 'Transporte',
        lines: [
          c('05.01.2027', 'Uber UBER  VIAGEM TESTE', 'CIDADE B', 23.4),
          c('05.01.2027', 'Uber UBER  VIAGEM TESTE', 'CIDADE B', 23.4),
        ],
      },
      { name: 'Outros lançamentos', lines: [c('07.01.2027', 'ANUIDADE DIFERENCIADA T', 'IT-PARC 02/12', 20)] },
      {
        name: 'Compras parceladas',
        lines: [
          cParc('05.01.2027', 'LOJA DE MOVEI', '01', '10', 'CIDADE A', 100),
          cParc('14.09.2026', 'ELETRO ANTIGO', '04', '06', 'CIDADE A', 50),
          cParc('02.11.2026', 'CURSO VELHO', '03', '03', 'CIDADE LONGA', 40),
        ],
      },
    ],
  }),
);

const februaryBlocks = (row, parc, pay, extra) => [
  { name: 'Pagamentos', lines: [pay] },
  {
    group: 'Compras a vista',
    name: 'Compras Diversas',
    tight: true,
    lines: [row('12/01', 'PADARIA EXEMPLO', 'CIDADE A', 18.9), ...extra],
  },
  { name: 'Restaurantes', lines: [row('18/01', 'IFOOD *LANCHE TESTE', 'CIDADE B', 60)] },
  {
    group: 'Compras/Pagamento de contas parceladas',
    name: 'Compras Diversas',
    lines: [
      parc('05/01', 'LOJA DE MOVEI', '02', '10', 'CIDADE A', 100),
      parc('14/09', 'ELETRO ANTIGO', '05', '06', 'CIDADE A', 50),
      parc('15/01', 'CELULAR NOVO', '01', '03', 'CIDADE A', 333.34),
    ],
  },
];

writeFileSync(
  join(out, 'fatura-aberta-fev27.txt'),
  invoice({
    generated: '25/01/2027',
    time: '18:40:10',
    closed: false,
    total: 562.24,
    holder: '1-FULANO DE TAL',
    previous: 1012.3,
    blocks: februaryBlocks(o, oParc, oPay('20/01', 'PGTO. CASH AG.    0000 000000000  200  100', -1012.3), []),
  }),
);

// A mesma fatura de fevereiro, agora fechada: as mesmas compras em outro formato de data, e uma a mais.
const year = { '12/01': '12.01.2027', '18/01': '18.01.2027', '05/01': '05.01.2027', '14/09': '14.09.2026', '15/01': '15.01.2027' };
writeFileSync(
  join(out, 'fatura-fechada-fev27.txt'),
  invoice({
    generated: '11/02/2027',
    time: '08:05:30',
    closed: true,
    due: '20.02.2027',
    total: 592.24,
    minimum: 88.84,
    holder: '1 - FULANO DE TAL EXEMPLO',
    previous: 1012.3,
    blocks: februaryBlocks(
      (d, ...rest) => c(year[d], ...rest),
      (d, ...rest) => cParc(year[d], ...rest),
      cPay('20.01.2027', 'PGTO DEBITO CONTA 0000 000000000  200000', -1012.3),
      [c('05.02.2027', 'FARMACIA TESTE', 'CIDADE A', 30)],
      // Na fatura fechada o banco separa as compras em grupos mais específicos que na aberta.
    ).map((b, i) => ({
      ...b,
      group: undefined,
      tight: false,
      name: i === 1 ? 'Supermercados' : i === 3 ? 'Compras parceladas' : b.name,
    })),
  }),
);

// ---------- Extrato ----------

const january = [
  ['04/01/2027', 'Pix - Enviado', '02/01 10:15 FULANO DA FEIRA', '10401', -120],
  ['05/01/2027', 'Pagamento de Boleto', 'CONDOMINIO EXEMPLO', '10501', -850],
  ['08/01/2027', 'Compra com Cartão', '08/01 12:30 MERCADO FICTICIO', '10801', -310.45],
  ['11/01/2027', 'Pix - Recebido', '10/01 09:00 12345678000199 EMPRESA EXEMPLO LTDA', '101090000001', 8000],
  ['11/01/2027', 'BB Rende Fácil', 'Rende Facil', '9903', -5000],
  ['12/01/2027', 'Pagamento de Boleto', 'COMPANHIA DE AGUA', '11201', -95.3],
  ['15/01/2027', 'Pix - Recebido', '15/01 18:00 00011122233 BELTRANO EXEMPLO', '151800000002', 50],
  ['20/01/2027', 'Pagto cartão crédito', '', '130000000000001', -1012.3],
  ['20/01/2027', 'BB Rende Fácil', 'Rende Facil', '9903', 1012.3],
  ['25/01/2027', 'Pix - Enviado', '25/01 20:10 FULANO DA FEIRA', '12501', -80],
  ['25/01/2027', 'Pix - Enviado', '25/01 20:10 FULANO DA FEIRA', '12502', -80],
];

const plain = (v) => v.toFixed(2);
const classic = [
  '"Data","Dependencia Origem","Histórico","Data do Balancete","Número do documento","Valor",',
  '"16/10/2026","","Saldo Anterior","","0","0.00",',
  '"31/12/2026","","Saldo Anterior","","0","2000.00",',
  ...january.map(([d, title, details, doc, v]) => `"${d}","","${details ? `${title} - ${details}` : title}","","${doc}","${plain(v)}",`),
  '"29/01/2027","","S A L D O","","0","3514.25",',
];
writeFileSync(join(out, 'extrato-jan27.csv'), classic.join('\r\n') + '\r\n');

const app = [
  '"Data","Lançamento","Detalhes","N° documento","Valor","Tipo Lançamento"',
  '"31/01/2027","Saldo Anterior","","","3.514,25",""',
  '"05/02/2027","Pagamento de Boleto","CONDOMINIO EXEMPLO","20501","-850,00","Saída"',
  '"10/02/2027","Pix - Recebido","10/02 08:30 12345678000199 EMPRESA EXEMPLO LTDA","100830000003","9.500,00","Entrada"',
  '"12/02/2027","Pagamento de Boleto","COMPANHIA DE AGUA","21201","110,10","Saída"',
  '"00/00/0000","Saldo do dia","","","12.054,15",""',
  '"28/02/2027","S A L D O","","","12.054,15",""',
];
writeFileSync(join(out, 'extrato-app-fev27.csv'), app.join('\n') + '\n');

const stamp = (d) => `${d.slice(6)}${d.slice(3, 5)}${d.slice(0, 2)}000000[-3:BRT]`;
const dotted = (doc) => doc.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const trn = ([d, title, details, doc, v]) => `            <STMTTRN>
              <TRNTYPE>${v < 0 ? 'DEBIT' : 'CREDIT'}</TRNTYPE>
              <DTPOSTED>${stamp(d)}</DTPOSTED>
              <TRNAMT>${plain(v)}</TRNAMT>
              <FITID>${dotted(doc)}</FITID>
              <NAME>${title}</NAME>
              <MEMO>${details}</MEMO>
            </STMTTRN>`;
const ofx = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:UTF-8
CHARSET:NONE
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE


<OFX>
  <SIGNONMSGSRSV1>
   <SONRS>
    <STATUS>
      <CODE>0</CODE>
      <SEVERITY>INFO</SEVERITY>
    </STATUS>
    <DTSERVER>20270129120000[-3:BRT]</DTSERVER>
    <LANGUAGE>POR</LANGUAGE>
    <FI>
     <ORG>Banco de Exemplo</ORG>
     <FID>1</FID>
    </FI>
   </SONRS>
  </SIGNONMSGSRSV1>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <TRNUID>1</TRNUID>
      <STMTRS>
        <CURDEF>BRL</CURDEF>
        <BANKACCTFROM>
          <BANKID>1</BANKID>
          <BRANCHID>0000</BRANCHID>
          <ACCTID>0000</ACCTID>
          <ACCTTYPE>CHECKING</ACCTTYPE>
        </BANKACCTFROM>
        <BANKTRANLIST>
            <DTSTART>20270101000000[-3:BRT]</DTSTART>
            <DTEND>20270129120000[-3:BRT]</DTEND>
            <STMTTRN>
              <TRNTYPE>CREDIT</TRNTYPE>
              <DTPOSTED>20261231000000[-3:BRT]</DTPOSTED>
              <TRNAMT>2000.00</TRNAMT>
              <FITID></FITID>
              <NAME>Saldo Anterior</NAME>
              <MEMO></MEMO>
            </STMTTRN>
${january.map(trn).join('\n')}
      </BANKTRANLIST>
      <LEDGERBAL>
        <BALAMT>3514.25</BALAMT>
        <DTASOF>20270129000000[-3:BRT]</DTASOF>
      </LEDGERBAL>
    </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>
`;
writeFileSync(join(out, 'extrato-jan27.ofx'), ofx);

console.log('exemplos gerados em', out);
