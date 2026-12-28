import { bad } from '../../http';
import { isBBInvoice, parseBBInvoice, type ParsedInvoice } from './invoice-bb';
import {
  isCreditCardOfx,
  isOfx,
  isStatementCsv,
  parseOfx,
  parseStatementCsv,
  type ParsedStatement,
} from './statement';
import { decodeBankFile } from './text';

export type ParsedFile = ParsedInvoice | ParsedStatement;

/** Arquivos de banco são pequenos; acima disso é engano (um PDF, por exemplo). */
export const MAX_FILE_BYTES = 3 * 1024 * 1024;

/** Descobre o que é o arquivo pelo conteúdo e devolve os lançamentos lidos. */
export function parseBankFile(bytes: Uint8Array): ParsedFile {
  if (bytes.length === 0) throw bad('O arquivo está vazio.');
  if (bytes.length > MAX_FILE_BYTES) throw bad('O arquivo é grande demais para ser um extrato ou uma fatura.');
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    throw bad('Este arquivo é um PDF. Exporte a fatura em TXT e o extrato em CSV ou OFX.');
  }

  const text = decodeBankFile(bytes);
  let parsed: ParsedFile;
  if (isOfx(text)) {
    if (isCreditCardOfx(text)) {
      throw bad('Este OFX é de cartão de crédito. Por enquanto, exporte a fatura do cartão em TXT.');
    }
    parsed = parseOfx(text);
  } else if (isBBInvoice(text)) {
    parsed = parseBBInvoice(text);
  } else if (isStatementCsv(text)) {
    parsed = parseStatementCsv(text);
  } else {
    throw bad(
      'Não reconheci este arquivo. Aceito a fatura do cartão em TXT e o extrato da conta em CSV ou OFX, do jeito que o Banco do Brasil exporta.',
    );
  }

  if (parsed.lines.length === 0) {
    throw bad(
      parsed.kind === 'fatura'
        ? 'Não encontrei nenhum lançamento nesta fatura.'
        : 'Este extrato não tem nenhuma movimentação. Confira o período e a conta escolhidos na hora de exportar.',
    );
  }
  return parsed;
}

export type { ParsedInvoice, ParsedStatement };
