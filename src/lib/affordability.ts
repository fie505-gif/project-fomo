import { autoTagTaxRelief, type AutoTagMatch } from './tax-relief';

export interface AffordabilityInput {
  monthlyIncome: number;
  monthlyFixedExpenses: number;
  itemPrice: number;
  itemName?: string;
  currentWalletBalance: number;
  currentWalletMonthSpend: number;
  walletSpendingLimit: number;
  taxYear?: number;
}

export interface AffordabilityResult {
  income: number;
  fixed: number;
  price: number;
  monthlySurplus: number;
  dailyRecoveryRate: number;
  daysToRecover: number | null;
  currentBalance: number;
  postPurchaseBalance: number;
  balanceSharePct: number;
  limit: number;
  projectedMonthSpend: number;
  projectedLimitPct: number | null;
  potentialTaxMatch: AutoTagMatch | null;
}

export function computeAffordabilityImpact(input: AffordabilityInput): AffordabilityResult {
  const income = Math.max(0, Number(input.monthlyIncome) || 0);
  const fixed = Math.max(0, Number(input.monthlyFixedExpenses) || 0);
  const price = Math.max(0, Number(input.itemPrice) || 0);

  const monthlySurplus = income - fixed;
  const dailyRecoveryRate = monthlySurplus / 30;
  const daysToRecover = dailyRecoveryRate > 0 && price > 0 ? price / dailyRecoveryRate : null;

  const currentBalance = Number(input.currentWalletBalance) || 0;
  const postPurchaseBalance = Number((currentBalance - price).toFixed(2));
  const balanceSharePct =
    currentBalance > 0 && price > 0 ? Math.round((price / currentBalance) * 100) : 0;

  const projectedMonthSpend = Number((Math.max(0, Number(input.currentWalletMonthSpend) || 0) + price).toFixed(2));
  const limit = Math.max(0, Number(input.walletSpendingLimit) || 0);
  const projectedLimitPct = limit > 0 ? Math.round((projectedMonthSpend / limit) * 100) : null;

  const trimmedName = (input.itemName ?? '').trim();
  const potentialTaxMatch = trimmedName ? autoTagTaxRelief(trimmedName, input.taxYear) : null;

  return {
    income,
    fixed,
    price,
    monthlySurplus,
    dailyRecoveryRate,
    daysToRecover,
    currentBalance,
    postPurchaseBalance,
    balanceSharePct,
    limit,
    projectedMonthSpend,
    projectedLimitPct,
    potentialTaxMatch,
  };
}
