import { useEffect, useRef, useState } from 'react';
import { addMonths, formatMoney, monthName, parseMoney, type Month } from '../../../shared/finance';
import { Icon } from '../components/Icon';

// Peças pequenas usadas em mais de uma tela de finanças.

const moneyText = (cents: number | null) => (cents === null ? '' : formatMoney(cents, { symbol: false }));

interface MoneyInputProps {
  value: number | null;
  /** Centavos, ou nulo quando o campo está vazio ou o texto não é um valor. */
  onChange: (cents: number | null) => void;
  onCommit?: (cents: number | null) => void;
  placeholder?: string;
  label?: string;
  id?: string;
  disabled?: boolean;
}

/** Campo de valor em reais. Aceita "850", "850,50" e "1.850,50". */
export function MoneyInput({ value, onChange, onCommit, placeholder, label, id, disabled }: MoneyInputProps) {
  const [text, setText] = useState(moneyText(value));
  const focused = useRef(false);

  // O valor de fora só reescreve o campo quando a pessoa não está digitando nele.
  useEffect(() => {
    if (!focused.current) setText(moneyText(value));
  }, [value]);

  const read = (raw: string) => (raw.trim() === '' ? null : parseMoney(raw));

  return (
    <span className="fin-money">
      <span aria-hidden="true">R$</span>
      <input
        id={id}
        className="input"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        placeholder={placeholder ?? '0,00'}
        disabled={disabled}
        value={text}
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(e) => {
          setText(e.target.value);
          onChange(read(e.target.value));
        }}
        onBlur={() => {
          focused.current = false;
          const cents = read(text);
          setText(moneyText(cents));
          onCommit?.(cents);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onCommit) e.currentTarget.blur();
        }}
      />
    </span>
  );
}

interface MonthNavProps {
  month: Month;
  min: Month;
  max: Month;
  onChange: (month: Month) => void;
}

/** "‹ janeiro de 2027 ›" */
export function MonthNav({ month, min, max, onChange }: MonthNavProps) {
  return (
    <div className="fin-month">
      <button
        type="button"
        className="icon-btn"
        aria-label="Mês anterior"
        disabled={month <= min}
        onClick={() => onChange(addMonths(month, -1))}
      >
        <Icon name="anterior" />
      </button>
      <h2 aria-live="polite">
        {monthName(month)} <span>de {month.slice(0, 4)}</span>
      </h2>
      <button
        type="button"
        className="icon-btn"
        aria-label="Próximo mês"
        disabled={month >= max}
        onClick={() => onChange(addMonths(month, 1))}
      >
        <Icon name="proximo" />
      </button>
    </div>
  );
}

/** "Janeiro" a partir de "2027-01". */
export const monthTitle = (month: Month) => {
  const name = monthName(month);
  return name.slice(0, 1).toUpperCase() + name.slice(1);
};
