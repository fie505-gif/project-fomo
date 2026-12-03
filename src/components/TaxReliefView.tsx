'use client';

import React, { useMemo, useState } from 'react';
import type { TransactionRecord } from '@/lib/db';
import { formatIsoDateReadable, formatRM } from '@/lib/format';
import {
  autoTagTaxRelief,
  computeTaxReliefReport,
  exportTaxReportCsv,
  exportTaxReportPdf,
  getAvailableTaxYears,
} from '@/lib/tax-relief';
import { AlertTriangleIcon, CheckIcon, DownloadIcon } from './Icons';

interface TaxReliefViewProps {
  loading: boolean;
  transactions: TransactionRecord[];
  taxYear: number;
  userEmail: string;
  onChangeTaxYear: (year: number) => void;
  onFeedback: (msg: string) => void;
}

export function TaxReliefView({
  loading,
  transactions,
  taxYear,
  userEmail,
  onChangeTaxYear,
  onFeedback,
}: TaxReliefViewProps) {
  const [keywordProbe, setKeywordProbe] = useState('');
  const [showOnlyActive, setShowOnlyActive] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const availableYears = useMemo(() => getAvailableTaxYears(), []);
  const report = useMemo(
    () => computeTaxReliefReport(transactions, taxYear),
    [transactions, taxYear]
  );

  const probeResult = useMemo(
    () => (keywordProbe.trim() ? autoTagTaxRelief(keywordProbe, taxYear) : null),
    [keywordProbe, taxYear]
  );

  const visibleCategories = useMemo(
    () =>
      showOnlyActive
        ? report.categories.filter((c) => c.totalSpent > 0)
        : report.categories,
    [report.categories, showOnlyActive]
  );

  function handleExportCsv() {
    exportTaxReportCsv(report, userEmail);
    onFeedback(`Exported LHDN YA ${taxYear} CSV statement.`);
  }

  async function handleExportPdf() {
    setExportingPdf(true);
    try {
      await exportTaxReportPdf(report, userEmail);
      onFeedback(`Exported LHDN YA ${taxYear} PDF e-filing report.`);
    } catch (err: unknown) {
      onFeedback(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Focal Point: Malaysia LHDN Statutory Deduction Statement */}
      <section
        aria-labelledby="tax-relief-heading"
        className="rounded-[16px] border border-line bg-surface p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <h1 id="tax-relief-heading" className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
                Malaysia LHDN Tax Reliefs
              </h1>
              <div className="inline-flex items-center gap-2">
                <label htmlFor="tax-year-select" className="sr-only">
                  Year of Assessment
                </label>
                <select
                  id="tax-year-select"
                  value={taxYear}
                  onChange={(e) => onChangeTaxYear(Number(e.target.value))}
                  className="min-h-10 rounded-[8px] border border-control bg-subtle px-3 py-1 text-xs font-semibold text-ink"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      YA {yr}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="text-sm text-muted">{report.assessmentLabel}</p>
            <div className="pt-1">
              <p className="text-xs font-medium text-muted">Total Claimable Deduction (Capped per LHDN Rules)</p>
              <p className="text-3xl sm:text-4xl font-semibold tabular-figures text-accent-text">
                {formatRM(report.totalClaimableDeduction)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              id="btn-export-lhdn-csv"
              onClick={handleExportCsv}
              className="min-h-11 px-4 inline-flex items-center gap-2 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-sm font-semibold text-ink"
            >
              <DownloadIcon size={17} />
              <span>Export CSV for MyTax</span>
            </button>
            <button
              type="button"
              id="btn-export-lhdn-pdf"
              disabled={exportingPdf}
              onClick={handleExportPdf}
              className="min-h-11 px-4 inline-flex items-center gap-2 rounded-[10px] bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-ink text-sm font-semibold"
            >
              <DownloadIcon size={17} />
              <span>{exportingPdf ? 'Generating PDF...' : 'Export PDF Report'}</span>
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-line">
          <div className="rounded-[10px] bg-subtle px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted">Actual Tagged Spend</dt>
            <dd className="text-base sm:text-lg font-semibold tabular-figures text-ink mt-0.5">
              {formatRM(report.totalEligibleSpend)}
            </dd>
          </div>
          <div className="rounded-[10px] bg-subtle px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted">Unclaimable Over-Cap Excess</dt>
            <dd className="text-base sm:text-lg font-semibold tabular-figures text-ink mt-0.5">
              {formatRM(report.totalOverCapAmount)}
            </dd>
          </div>
          <div className="rounded-[10px] bg-subtle px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted">Audit Receipt Coverage</dt>
            <dd className="text-sm font-semibold text-ink mt-1">
              {report.totalSupportingTxCount === 0
                ? '0 tagged entries'
                : report.missingReceiptsCount === 0
                ? `All ${report.totalSupportingTxCount} receipts saved`
                : `${report.missingReceiptsCount} of ${report.totalSupportingTxCount} missing receipt image`}
            </dd>
          </div>
        </dl>

        <p className="text-xs text-muted border-t border-line pt-3">{report.retentionNotice}</p>
      </section>

      {/* Keyword Auto-Tagger Verifier & View Toggle */}
      <section
        aria-labelledby="autotag-tester-heading"
        className="rounded-[16px] border border-line bg-surface p-5 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 id="autotag-tester-heading" className="text-base font-semibold text-ink">
              Test LHDN Keyword Auto-Tagger
            </h2>
            <p className="text-xs text-muted">
              Type a Malaysian merchant or item name to check which statutory e-BE category auto-tags on entry.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-ink min-h-11">
            <input
              type="checkbox"
              checked={showOnlyActive}
              onChange={(e) => setShowOnlyActive(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Show only categories with claims</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-6">
            <label htmlFor="keyword-probe-input" className="sr-only">
              Merchant or item keyword to test
            </label>
            <input
              id="keyword-probe-input"
              type="text"
              placeholder="Try: Kinokuniya, Decathlon, Sunway Medical, Simpan SSPN, TIME Fibre"
              value={keywordProbe}
              onChange={(e) => setKeywordProbe(e.target.value)}
              className="w-full min-h-11 rounded-[10px] border border-control bg-subtle px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="md:col-span-6">
            {keywordProbe.trim() === '' ? (
              <p className="text-xs text-muted">
                Configured via <code className="font-mono">src/config/lhdn-reliefs.json</code> ({report.categories.length} statutory categories for YA {taxYear}).
              </p>
            ) : probeResult ? (
              <div className="rounded-[10px] bg-accent-soft px-3.5 py-2.5 text-xs font-semibold text-accent-soft-ink flex items-center gap-2">
                <CheckIcon size={16} />
                <span>
                  Matches [{probeResult.code}] {probeResult.categoryName} (Cap {formatRM(probeResult.maxAmount)}) via &ldquo;{probeResult.matchedKeyword}&rdquo;
                </span>
              </div>
            ) : (
              <div className="rounded-[10px] border border-line bg-subtle px-3.5 py-2.5 text-xs text-muted">
                No automatic LHDN relief keyword matched. Expense defaults to personal spend unless manually selected.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Statutory Relief Categories Breakdown */}
      {loading ? (
        <section aria-live="polite" className="rounded-[16px] border border-line bg-surface p-8 text-center">
          <p className="text-sm font-semibold text-ink">Computing LHDN relief caps...</p>
        </section>
      ) : visibleCategories.length === 0 ? (
        <section className="rounded-[16px] border border-line bg-surface p-6 space-y-3">
          <h2 className="text-base font-semibold text-ink">No claimed categories in YA {taxYear} yet</h2>
          <p className="text-sm text-muted">
            Record an eligible expense (such as books, broadband, medical checkup, sports gear, or SSPN) or uncheck the filter above to inspect all {report.categories.length} statutory caps.
          </p>
          <button
            type="button"
            onClick={() => setShowOnlyActive(false)}
            className="min-h-11 px-4 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-sm font-medium text-ink"
          >
            Show All {report.categories.length} LHDN Categories
          </button>
        </section>
      ) : (
        <section aria-label="LHDN relief categories" className="space-y-3">
          {visibleCategories.map((cat) => {
            const pct = Math.round(cat.utilizationPct);
            const cappedOut = cat.totalSpent >= cat.maxAmount;

            return (
              <article
                key={cat.id}
                className="rounded-[16px] border border-line bg-surface p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[6px] border border-line bg-subtle px-2 py-0.5 text-xs font-mono font-semibold text-ink">
                        {cat.code}
                      </span>
                      <h3 className="text-sm sm:text-base font-semibold text-ink">{cat.categoryName}</h3>
                    </div>
                    <p className="text-xs text-muted max-w-2xl">{cat.notes}</p>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-sm sm:text-base font-semibold tabular-figures text-ink">
                      {formatRM(cat.claimableAmount)}{' '}
                      <span className="text-xs font-normal text-muted">/ {formatRM(cat.maxAmount)}</span>
                    </p>
                    {cat.excessAmount > 0 && (
                      <p className="text-xs font-medium text-warn-text tabular-figures">
                        +{formatRM(cat.excessAmount)} above statutory cap
                      </p>
                    )}
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-label={`${cat.categoryName} relief cap usage`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="h-2 w-full rounded-[4px] bg-subtle border border-line overflow-hidden"
                >
                  <div
                    className={`h-full transition-all ${cappedOut ? 'bg-warn-border' : 'bg-accent'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {cat.transactions.length > 0 && (
                  <details className="pt-1 text-xs">
                    <summary className="font-semibold text-ink py-1 inline-flex items-center gap-2">
                      <span>
                        {cat.transactions.length} supporting {cat.transactions.length === 1 ? 'entry' : 'entries'}
                      </span>
                      {cat.missingReceiptCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-[6px] bg-warn-bg border border-warn-border px-2 py-0.5 text-warn-text">
                          <AlertTriangleIcon size={13} />
                          <span>{cat.missingReceiptCount} missing receipt</span>
                        </span>
                      )}
                    </summary>

                    <ul className="mt-2 divide-y divide-line rounded-[10px] border border-line bg-subtle/60">
                      {cat.transactions.map((tx) => (
                        <li key={tx.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-medium text-ink">{tx.merchant}</p>
                            <p className="text-[11px] text-muted">
                              {formatIsoDateReadable(tx.date)} &middot;{' '}
                              {tx.hasReceipt ? 'Receipt saved' : 'No receipt image attached'}
                            </p>
                          </div>
                          <span className="font-semibold tabular-figures text-ink">
                            {formatRM(tx.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
