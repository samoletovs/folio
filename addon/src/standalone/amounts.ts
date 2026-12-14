import { currencyDigits } from '../lib/money.ts';

/** Minor units as plain decimal text for an input field, such as 123456 EUR as "1234.56". */
export function editableAmount(value: number, currency: string) {
  const digits = currencyDigits(currency);
  const scale = 10n ** BigInt(digits);
  const amount = BigInt(value);
  return digits ? `${amount / scale}.${(amount % scale).toString().padStart(digits, '0')}` : String(amount);
}
