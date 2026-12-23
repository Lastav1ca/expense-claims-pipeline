export const toCents = (amount: number): number => Math.round(amount * 100);

export const formatAmount = (amount: number): string => (toCents(amount) / 100).toFixed(2);

export function isPrinted(amount: number, text: string): boolean {
  const [whole = "", decimals = ""] = formatAmount(Math.abs(amount)).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, "[., ]?");
  const fraction = decimals === "00" ? "(?:[.,]00)?" : `[.,]${decimals}`;
  const sign = amount < 0 ? "-\\s?" : "";
  return new RegExp(`(?<![\\d.,])${sign}${grouped}${fraction}(?![.,]?\\d)`).test(text);
}

export const eur = (amount: number): string => `${formatAmount(amount)} EUR`;
