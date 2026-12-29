const ONES = [
  ...["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"],
  ...["Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"],
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
/** The Indian groups. Above a crore, the crores are counted in the same way: one lakh crore. */
const GROUPS = [
  [10_000_000n, "Crore"],
  [100_000n, "Lakh"],
  [1_000n, "Thousand"],
  [100n, "Hundred"],
] as const;

function words(value: bigint): string {
  for (const [size, name] of GROUPS) {
    if (value < size) continue;
    const rest = value % size;
    return `${words(value / size)} ${name}${rest > 0n ? ` ${words(rest)}` : ""}`;
  }
  const number = Number(value);
  if (number < 20) return ONES[number]!;
  return TENS[Math.floor(number / 10)]! + (number % 10 > 0 ? `-${ONES[number % 10]!}` : "");
}

/**
 * An amount in rupees with at most two decimals, such as "Rupees One Lakh Five and Fifty Paise Only". It reads the
 * digits, without a number in between that could lose some.
 */
export function amountInWords(amount: string): string {
  const [, rupees, paise = ""] = /^(\d+)(?:\.(\d{1,2})0*)?$/.exec(amount) ?? [];
  if (rupees === undefined) throw new Error(`Not an amount: ${amount}`);
  const hundredths = BigInt(paise.padEnd(2, "0"));
  return `Rupees ${words(BigInt(rupees))}${hundredths > 0n ? ` and ${words(hundredths)} Paise` : ""} Only`;
}
