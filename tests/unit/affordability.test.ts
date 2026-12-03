import { describe, expect, it } from 'vitest';
import { computeAffordabilityImpact } from '@/lib/affordability';

describe('Can I Afford? Recovery Calculator', () => {
  it('computes Days to Recover using (Monthly Income - Monthly Fixed Expenses) / 30', () => {
    const res = computeAffordabilityImpact({
      monthlyIncome: 6000,
      monthlyFixedExpenses: 3000,
      itemPrice: 450,
      itemName: 'Kinokuniya Books',
      currentWalletBalance: 2470,
      currentWalletMonthSpend: 530,
      walletSpendingLimit: 500,
      taxYear: 2026,
    });

    expect(res.monthlySurplus).toBe(3000);
    expect(res.dailyRecoveryRate).toBe(100);
    expect(res.daysToRecover).toBe(4.5);
    expect(res.postPurchaseBalance).toBe(2020);
    expect(res.balanceSharePct).toBe(18);
    expect(res.projectedMonthSpend).toBe(980);
    expect(res.projectedLimitPct).toBe(196);
    expect(res.potentialTaxMatch?.categoryId).toBe('lifestyle');
  });

  it('returns null recovery days when monthly fixed expenses equal or exceed income', () => {
    const res = computeAffordabilityImpact({
      monthlyIncome: 3000,
      monthlyFixedExpenses: 3500,
      itemPrice: 200,
      currentWalletBalance: 100,
      currentWalletMonthSpend: 0,
      walletSpendingLimit: 0,
    });

    expect(res.monthlySurplus).toBe(-500);
    expect(res.daysToRecover).toBeNull();
    expect(res.postPurchaseBalance).toBe(-100);
    expect(res.projectedLimitPct).toBeNull();
  });
});
