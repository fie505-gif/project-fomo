import { describe, expect, it } from 'vitest';
import {
  autoTagTaxRelief,
  computeTaxReliefReport,
  getAvailableTaxYears,
  getTaxReliefCategories,
} from '@/lib/tax-relief';

describe('Malaysia LHDN Tax Relief Engine', () => {
  it('loads dynamic statutory categories for YA 2026 and YA 2025', () => {
    expect(getAvailableTaxYears()).toEqual([2026, 2025]);
    const ya2026 = getTaxReliefCategories(2026);
    expect(ya2026.length).toBeGreaterThanOrEqual(13);
    expect(ya2026.find((c) => c.id === 'lifestyle')?.maxAmount).toBe(2500);
    expect(ya2026.find((c) => c.id === 'sports')?.maxAmount).toBe(1000);
  });

  it('auto-tags Malaysian merchants and prefers longer specific keyword matches', () => {
    const lifestyle = autoTagTaxRelief('TIME Fibre Home 600Mbps', 2026);
    expect(lifestyle?.categoryId).toBe('lifestyle');
    expect(lifestyle?.code).toBe('F9');

    const sports = autoTagTaxRelief('Decathlon Malaysia Yonex Racket', 2026);
    expect(sports?.categoryId).toBe('sports');
    expect(sports?.code).toBe('F9A');

    // "parent dental" (length 13) should beat generic "dental" (length 6)
    const parentMedical = autoTagTaxRelief('Klinik Pergigian Parent Dental Visit', 2026);
    expect(parentMedical?.categoryId).toBe('medical-parents');
    expect(parentMedical?.code).toBe('F2');

    const sspn = autoTagTaxRelief('Simpan SSPN Prime Deposit', 2026);
    expect(sspn?.categoryId).toBe('sspn');
  });

  it('returns null when no LHDN keyword matches personal spend', () => {
    expect(autoTagTaxRelief('Nasi Kandar Pelita Teh Tarik', 2026)).toBeNull();
    expect(autoTagTaxRelief('A', 2026)).toBeNull();
  });

  it('enforces statutory RM caps, calculates excess spend, and excludes income or other tax years', () => {
    const report = computeTaxReliefReport(
      [
        {
          id: 'tx-1',
          date: '2026-03-10',
          merchant: 'Machines MacBook Air',
          category: 'Books, Tech & Lifestyle',
          amount: 3200,
          type: 'expense',
          tax_relief_category: 'lifestyle',
          receipt_url: 'data:image/png;base64,abc',
        },
        {
          id: 'tx-2',
          date: '2026-04-05',
          merchant: 'TIME Fibre',
          category: 'Utilities & Broadband',
          amount: 140,
          type: 'expense',
          tax_relief_category: 'lifestyle',
          receipt_url: null,
        },
        {
          id: 'tx-3',
          date: '2026-05-01',
          merchant: 'Decathlon PJ',
          category: 'Sports & Fitness',
          amount: 450,
          type: 'expense',
          tax_relief_category: 'sports',
          receipt_url: 'data:image/png;base64,xyz',
        },
        {
          id: 'tx-income',
          date: '2026-05-02',
          merchant: 'Payroll',
          category: 'Salary & Freelance',
          amount: 6000,
          type: 'income',
          tax_relief_category: 'lifestyle',
        },
        {
          id: 'tx-prev-year',
          date: '2025-12-20',
          merchant: 'Kinokuniya',
          category: 'Books, Tech & Lifestyle',
          amount: 200,
          type: 'expense',
          tax_relief_category: 'lifestyle',
        },
      ],
      2026
    );

    const lifestyleSummary = report.categories.find((c) => c.id === 'lifestyle')!;
    expect(lifestyleSummary.totalSpent).toBe(3340);
    expect(lifestyleSummary.claimableAmount).toBe(2500);
    expect(lifestyleSummary.excessAmount).toBe(840);
    expect(lifestyleSummary.receiptCount).toBe(1);
    expect(lifestyleSummary.missingReceiptCount).toBe(1);

    expect(report.totalEligibleSpend).toBe(3790);
    expect(report.totalClaimableDeduction).toBe(2950);
    expect(report.totalOverCapAmount).toBe(840);
    expect(report.totalSupportingTxCount).toBe(3);
    expect(report.missingReceiptsCount).toBe(1);
  });
});
