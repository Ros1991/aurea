// Leitura de texto dos arquivos do banco.

/** Os arquivos do BB vêm em Windows-1252 (fatura e CSV) ou em UTF-8 (OFX). */
export function decodeBankFile(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Maiúsculas, sem acento e com um espaço só entre as palavras: a forma usada para comparar textos. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** "1.234,56" (ou "-1.234,56") em centavos. */
export function centsFromBR(text: string): number {
  const clean = text.replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  return Math.round(Number(clean) * 100);
}

/**
 * Chave de um lançamento da conta, para regras de categoria: o texto sem o que muda a cada vez
 * (data e hora do Pix, números de documento, CPF e CNPJ).
 */
export function accountKey(description: string): string {
  return normalize(
    description
      .replace(/\b\d{2}\/\d{2} \d{2}:\d{2}\b/g, ' ')
      .replace(/\b\d{6,}\b/g, ' ')
      .replace(/(\s-\s)+/g, ' - ')
      .replace(/\s-\s*$/, ''),
  );
}

/** Soma os valores de uma lista em centavos. */
export function sum(values: number[]): number {
  return values.reduce((total, v) => total + v, 0);
}
