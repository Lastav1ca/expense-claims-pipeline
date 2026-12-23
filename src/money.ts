export const toCents = (amount: number): number => Math.round(amount * 100);

export const formatAmount = (amount: number): string => (toCents(amount) / 100).toFixed(2);

export const eur = (amount: number): string => `${formatAmount(amount)} EUR`;
