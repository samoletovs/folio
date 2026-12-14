const DECIMAL = /^(0|[1-9]\d{0,14})(?:\.(\d{1,6}))?$/;

/** A nonnegative decimal text with at most six decimals, as integer millionths. */
export function toMicros(value: string): bigint {
  const match = typeof value === 'string' ? DECIMAL.exec(value) : null;
  if (!match) throw new Error('Invalid number: use digits with a decimal point and at most six decimals.');
  return BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

export function isDecimalText(value: unknown): value is string {
  return typeof value === 'string' && DECIMAL.test(value);
}

/** Integer millionths rounded half-up to the given number of decimals. */
export function formatMicros(micros: bigint, decimals = 2): string {
  if (micros < 0n) throw new Error('Invalid number: negative values are not supported.');
  const scale = 10n ** BigInt(6 - decimals);
  const rounded = (micros + scale / 2n) / scale;
  const unit = 10n ** BigInt(decimals);
  const whole = rounded / unit;
  return decimals ? `${whole}.${(rounded % unit).toString().padStart(decimals, '0')}` : String(whole);
}

/** A percentage with at most two decimals, such as "3.25", as basis points. */
export function percentToBps(text: string): number {
  const match = /^(0|[1-9]\d{0,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) throw new Error('Enter a percentage as digits with at most two decimals, such as 3.25.');
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Basis points as editable percentage text without trailing zeros, such as 325 as "3.25" and 300 as "3". */
export function bpsToPercentText(bps: number): string {
  const fraction = String(bps % 100).padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${Math.floor(bps / 100)}.${fraction}` : String(Math.floor(bps / 100));
}
