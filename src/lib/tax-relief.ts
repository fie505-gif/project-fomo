import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import lhdnConfig from '@/config/lhdn-reliefs.json';
import { formatRM } from './format';

export interface LhdnReliefCategory {
  id: string;
  code: string;
  categoryName: string;
  maxAmount: number;
  notes: string;
  keywords: string[];
}

export interface LhdnYearConfig {
  assessmentLabel: string;
  retentionNotice: string;
  categories: LhdnReliefCategory[];
}

export interface AutoTagMatch {
  categoryId: string;
  code: string;
  categoryName: string;
  maxAmount: number;
  matchedKeyword: string;
}

export interface TaxReliefTransactionSummary {
  id: string;
  date: string;
  merchant: string;
  category: string;
  amount: number;
  taxReliefCategory: string;
  hasReceipt: boolean;
}

export interface TaxReliefCategorySummary {
  id: string;
  code: string;
  categoryName: string;
  notes: string;
  maxAmount: number;
  totalSpent: number;
  claimableAmount: number;
  excessAmount: number;
  utilizationPct: number;
  receiptCount: number;
  missingReceiptCount: number;
  transactions: TaxReliefTransactionSummary[];
}

export interface TaxReliefReport {
  year: number;
  assessmentLabel: string;
  retentionNotice: string;
  totalEligibleSpend: number;
  totalClaimableDeduction: number;
  totalOverCapAmount: number;
  totalSupportingTxCount: number;
  missingReceiptsCount: number;
  categories: TaxReliefCategorySummary[];
}

const typedConfig = lhdnConfig as {
  defaultYear: number;
  years: Record<string, LhdnYearConfig>;
};

export function getAvailableTaxYears(): number[] {
  return Object.keys(typedConfig.years)
    .map(Number)
    .sort((a, b) => b - a);
}

export function getDefaultTaxYear(): number {
  return typedConfig.defaultYear;
}

export function getYearTaxConfig(year: number): LhdnYearConfig {
  const key = String(year);
  return typedConfig.years[key] ?? typedConfig.years[String(typedConfig.defaultYear)];
}

export function getTaxReliefCategories(year: number): LhdnReliefCategory[] {
  return getYearTaxConfig(year).categories;
}

export function getReliefCategoryById(year: number, id: string | null | undefined): LhdnReliefCategory | null {
  if (!id) return null;
  return getTaxReliefCategories(year).find((cat) => cat.id === id) ?? null;
}

export function autoTagTaxRelief(searchText: string, year: number = typedConfig.defaultYear): AutoTagMatch | null {
  const normalized = searchText.trim().toLowerCase();
  if (normalized.length < 2) return null;

  const categories = getTaxReliefCategories(year);
  let bestMatch: AutoTagMatch | null = null;

  for (const cat of categories) {
    for (const kw of cat.keywords) {
      const needle = kw.toLowerCase();
      if (normalized.includes(needle)) {
        // Prefer longer, more specific keyword matches (e.g. "parent dental" over "dental").
        if (!bestMatch || needle.length > bestMatch.matchedKeyword.length) {
          bestMatch = {
            categoryId: cat.id,
            code: cat.code,
            categoryName: cat.categoryName,
            maxAmount: cat.maxAmount,
            matchedKeyword: kw,
          };
        }
      }
    }
  }

  return bestMatch;
}

export function computeTaxReliefReport(
  transactions: Array<{
    id: string;
    date: string;
    merchant?: string;
    note?: string;
    category: string;
    amount: number;
    type: 'income' | 'expense';
    tax_relief_category?: string | null;
    receipt_url?: string | null;
  }>,
  year: number
): TaxReliefReport {
  const yearCfg = getYearTaxConfig(year);
  const yearPrefix = `${year}-`;

  const eligibleExpenses = transactions.filter(
    (tx) =>
      tx.type === 'expense' &&
      tx.date.startsWith(yearPrefix) &&
      Boolean(tx.tax_relief_category)
  );

  const categories: TaxReliefCategorySummary[] = yearCfg.categories.map((cat) => {
    const matching = eligibleExpenses
      .filter((tx) => tx.tax_relief_category === cat.id)
      .sort((a, b) => b.date.localeCompare(a.date));

    const totalSpent = matching.reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
    const claimableAmount = Math.min(totalSpent, cat.maxAmount);
    const excessAmount = Math.max(0, totalSpent - cat.maxAmount);
    const utilizationPct = cat.maxAmount > 0 ? Math.min(100, (totalSpent / cat.maxAmount) * 100) : 0;

    const txSummaries: TaxReliefTransactionSummary[] = matching.map((tx) => ({
      id: tx.id,
      date: tx.date,
      merchant: tx.merchant || tx.note || tx.category,
      category: tx.category,
      amount: Number(tx.amount || 0),
      taxReliefCategory: cat.id,
      hasReceipt: Boolean(tx.receipt_url),
    }));

    const receiptCount = txSummaries.filter((t) => t.hasReceipt).length;

    return {
      id: cat.id,
      code: cat.code,
      categoryName: cat.categoryName,
      notes: cat.notes,
      maxAmount: cat.maxAmount,
      totalSpent,
      claimableAmount,
      excessAmount,
      utilizationPct,
      receiptCount,
      missingReceiptCount: txSummaries.length - receiptCount,
      transactions: txSummaries,
    };
  });

  const totalEligibleSpend = categories.reduce((s, c) => s + c.totalSpent, 0);
  const totalClaimableDeduction = categories.reduce((s, c) => s + c.claimableAmount, 0);
  const totalOverCapAmount = categories.reduce((s, c) => s + c.excessAmount, 0);
  const totalSupportingTxCount = categories.reduce((s, c) => s + c.transactions.length, 0);
  const missingReceiptsCount = categories.reduce((s, c) => s + c.missingReceiptCount, 0);

  return {
    year,
    assessmentLabel: yearCfg.assessmentLabel,
    retentionNotice: yearCfg.retentionNotice,
    totalEligibleSpend,
    totalClaimableDeduction,
    totalOverCapAmount,
    totalSupportingTxCount,
    missingReceiptsCount,
    categories,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTaxReportCsv(report: TaxReliefReport, taxpayerEmail?: string): void {
  const lines: string[] = [];
  lines.push(`Project FOMO - Malaysia LHDN Tax Relief Summary (${report.assessmentLabel})`);
  lines.push(`Taxpayer Reference,${escapeCsvCell(taxpayerEmail || 'Local Ledger User')}`);
  lines.push(`Total Tagged Spend (RM),${report.totalEligibleSpend.toFixed(2)}`);
  lines.push(`Total Claimable Relief After Caps (RM),${report.totalClaimableDeduction.toFixed(2)}`);
  lines.push(`Over Statutory Cap (RM),${report.totalOverCapAmount.toFixed(2)}`);
  lines.push('');
  lines.push('SECTION 1: SUMMARY BY LHDN RELIEF CATEGORY');
  lines.push('e-BE Code,LHDN Relief Category,Total Receipts,Actual Spend (RM),Statutory Cap (RM),Claimable Deduction (RM),Unclaimable Excess (RM)');

  for (const cat of report.categories) {
    lines.push(
      [
        escapeCsvCell(cat.code),
        escapeCsvCell(cat.categoryName),
        cat.transactions.length,
        cat.totalSpent.toFixed(2),
        cat.maxAmount.toFixed(2),
        cat.claimableAmount.toFixed(2),
        cat.excessAmount.toFixed(2),
      ].join(',')
    );
  }

  lines.push('');
  lines.push('SECTION 2: ITEMIZED SUPPORTING TRANSACTIONS');
  lines.push('Date,e-BE Code,LHDN Category,Merchant / Description,Expense Category,Amount (RM),Receipt Stored');

  for (const cat of report.categories) {
    for (const tx of cat.transactions) {
      lines.push(
        [
          escapeCsvCell(tx.date),
          escapeCsvCell(cat.code),
          escapeCsvCell(cat.categoryName),
          escapeCsvCell(tx.merchant),
          escapeCsvCell(tx.category),
          tx.amount.toFixed(2),
          tx.hasReceipt ? 'Yes' : 'Missing',
        ].join(',')
      );
    }
  }

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `LHDN-Tax-Relief-YA${report.year}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function exportTaxReportPdf(report: TaxReliefReport, taxpayerEmail?: string): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const marginX = 40;

  doc.setFillColor(11, 107, 79);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 82, 'F');

  doc.setTextColor(247, 245, 240);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('Project FOMO: LHDN e-Filing Tax Relief Statement', marginX, 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    `${report.assessmentLabel}  |  Account: ${taxpayerEmail || 'Local Ledger'}`,
    marginX,
    56
  );
  doc.text(
    `Claimable Deduction: ${formatRM(report.totalClaimableDeduction)}  (Total Tagged Spend: ${formatRM(report.totalEligibleSpend)})`,
    marginX,
    71
  );

  doc.setTextColor(20, 25, 23);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Statutory Category Breakdown (LHDN Form BE Reference)', marginX, 110);

  autoTable(doc, {
    startY: 120,
    margin: { left: marginX, right: marginX },
    head: [['Code', 'LHDN Relief Category', 'Items', 'Actual Spend', 'Max Cap', 'Claimable']],
    body: report.categories.map((c) => [
      c.code,
      c.categoryName,
      String(c.transactions.length),
      formatRM(c.totalSpent),
      formatRM(c.maxAmount),
      formatRM(c.claimableAmount),
    ]),
    foot: [[
      '',
      'TOTAL CLAIMABLE RELIEF',
      String(report.totalSupportingTxCount),
      formatRM(report.totalEligibleSpend),
      '',
      formatRM(report.totalClaimableDeduction),
    ]],
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [20, 25, 23], textColor: [255, 255, 255] },
    footStyles: { fillColor: [227, 242, 236], textColor: [8, 79, 58], fontStyle: 'bold' },
  });

  const itemizedRows = report.categories.flatMap((c) =>
    c.transactions.map((t) => [
      t.date,
      c.code,
      c.categoryName,
      t.merchant,
      formatRM(t.amount),
      t.hasReceipt ? 'Saved' : 'Missing',
    ])
  );

  const afterFirstTableY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 360;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('2. Itemized Supporting Receipt Schedule', marginX, afterFirstTableY + 28);

  if (itemizedRows.length > 0) {
    autoTable(doc, {
      startY: afterFirstTableY + 38,
      margin: { left: marginX, right: marginX },
      head: [['Date', 'Code', 'LHDN Category', 'Merchant / Description', 'Amount', 'Receipt']],
      body: itemizedRows,
      styles: { fontSize: 8, cellPadding: 4.5 },
      headStyles: { fillColor: [11, 107, 79], textColor: [255, 255, 255] },
    });
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text('No tax-claimable expenses recorded for this Year of Assessment.', marginX, afterFirstTableY + 46);
  }

  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? afterFirstTableY + 60;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(70, 82, 77);
  doc.text(report.retentionNotice, marginX, Math.min(finalY + 24, doc.internal.pageSize.getHeight() - 28), {
    maxWidth: doc.internal.pageSize.getWidth() - marginX * 2,
  });

  doc.save(`LHDN-Tax-Relief-YA${report.year}.pdf`);
}
