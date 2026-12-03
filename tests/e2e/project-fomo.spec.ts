import { expect, test } from '@playwright/test';

test.describe('Project FOMO PWA End-to-End Suite', () => {
  test('verifies PWA manifest, iOS meta tags, Service Worker registration, and Light/Dark theme toggle', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');

    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.json');
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
      'content',
      'yes'
    );
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
      'content',
      'Project FOMO'
    );

    // Wait for /service-worker.js registration to become active
    await page.waitForFunction(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.getRegistration();
      return Boolean(reg && (reg.active || reg.installing || reg.waiting));
    });

    // Toggle theme between light and dark
    const htmlEl = page.locator('html');
    await expect(htmlEl).toHaveAttribute('data-theme', 'light');
    await page.click('#theme-toggle-btn');
    await expect(htmlEl).toHaveAttribute('data-theme', 'dark');
    await page.click('#theme-toggle-btn');
    await expect(htmlEl).toHaveAttribute('data-theme', 'light');

    expect(consoleErrors).toEqual([]);
  });

  test('executes wallet creation, Tesseract OCR scan, LHDN auto-tag, spending limit alert, exports, calculator, offline PWA mode, and mobile responsiveness', async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    let isIntentionalOfflineWindow = false;

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (isIntentionalOfflineWindow && txt.includes('ERR_INTERNET_DISCONNECTED')) {
          return;
        }
        consoleErrors.push(txt);
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Create wallet "Maybank MAE" (RM 3,000 balance, RM 500 spending limit)
    await page.click('#nav-tab-wallets');
    await page.click('#btn-create-wallet');
    await page.fill('#wallet-name', 'Maybank MAE');
    await page.fill('#wallet-opening-balance', '3000');
    await page.fill('#wallet-spending-limit', '500');
    await page.getByRole('button', { name: 'Create Wallet' }).click();

    await expect(page.getByRole('heading', { name: 'Maybank MAE' })).toBeVisible();
    await expect(page.getByText('RM 3,000.00').first()).toBeVisible();

    // 2. Create low-balance wallet "CIMB Octo" (150 < 1000 * 0.2) and verify deep-link highlight
    await page.click('#btn-create-wallet');
    await page.fill('#wallet-name', 'CIMB Octo');
    await page.fill('#wallet-opening-balance', '150');
    await page.fill('#wallet-spending-limit', '1000');
    await page.getByRole('button', { name: 'Create Wallet' }).click();

    await expect(page.getByText('Balance (RM 150.00) is below 20% of RM 1,000.00 limit.')).toBeVisible();
    const cimbCard = page.locator('article', { hasText: 'CIMB Octo' });
    const cimbIdAttr = await cimbCard.getAttribute('id');
    expect(cimbIdAttr).toMatch(/^wallet-card-/);
    const cimbUuid = cimbIdAttr!.replace('wallet-card-', '');

    await page.goto(`/?tab=wallets&walletId=${cimbUuid}`);
    await expect(page.locator(`#${cimbIdAttr}`)).toHaveClass(/ring-2/);

    // 3. Scan Receipt via self-hosted Tesseract.js OCR on Ledger tab
    await page.click('#nav-tab-ledger');
    await page.click('#btn-scan-receipt-hero');
    await page.getByRole('button', { name: 'Test MPH Bookstore (Lifestyle)' }).click();

    await expect(page.locator('#tx-merchant')).toHaveValue(/MPH BOOKSTORES/i, { timeout: 20000 });
    await expect(page.locator('#tx-amount')).toHaveValue('188.50');
    await expect(page.locator('#tx-tax-relief')).toHaveValue('lifestyle');
    await page.locator('dialog').getByRole('button', { name: 'Record Transaction' }).click();

    await expect(page.locator('li', { hasText: 'MPH BOOKSTORES SDN BHD' })).toBeVisible();

    // 4. Add second expense that pushes Maybank MAE over 80% / 100% spending limit
    await page.click('#header-quick-add-btn');
    await page.fill('#tx-amount', '320');
    await page.fill('#tx-merchant', 'TIME Fibre Broadband');
    await expect(page.locator('#tx-tax-relief')).toHaveValue('lifestyle');
    await page.locator('dialog').getByRole('button', { name: 'Record Transaction' }).click();

    await expect(page.getByRole('alert').getByText(/Spending Limit Reached/)).toBeVisible();

    // 5. Verify LHDN Tax tab, keyword probe, CSV export, and PDF export
    await page.click('#nav-tab-tax');
    await expect(page.getByText('RM 508.50').first()).toBeVisible();

    await page.fill('#keyword-probe-input', 'Sunway Medical');
    await expect(page.getByText(/Matches \[F6\] Medical Expenses/)).toBeVisible();

    const csvDownloadPromise = page.waitForEvent('download');
    await page.click('#btn-export-lhdn-csv');
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toBe('LHDN-Tax-Relief-YA2026.csv');

    const pdfDownloadPromise = page.waitForEvent('download');
    await page.click('#btn-export-lhdn-pdf');
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toBe('LHDN-Tax-Relief-YA2026.pdf');

    // 6. Verify "Can I Afford?" recovery calculator
    await page.click('#nav-tab-afford');
    await page.fill('#baseline-income', '6000');
    await page.fill('#baseline-fixed', '3000');
    await page.getByRole('button', { name: 'Save Baseline' }).click();
    await page.fill('#afford-price', '450');
    await page.fill('#afford-item-name', 'Kinokuniya Books');

    await expect(page.locator('#afford-days-output')).toHaveText('4.5 days');
    await expect(page.getByText(/LHDN Note:/)).toBeVisible();

    // 7. True Offline PWA mode: ensure Service Worker is active, go offline, reload page, and log an expense offline
    await page.waitForFunction(async () => {
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });

    isIntentionalOfflineWindow = true;
    await context.setOffline(true);
    await page.reload();

    await expect(page.getByText(/Offline mode active:/)).toBeVisible();
    await page.click('#nav-tab-ledger');
    await page.click('#header-quick-add-btn');
    await page.fill('#tx-amount', '120');
    await page.fill('#tx-merchant', 'Decathlon Malaysia');
    await expect(page.locator('#tx-tax-relief')).toHaveValue('sports');
    await page.locator('dialog').getByRole('button', { name: 'Record Transaction' }).click();

    await expect(page.locator('li', { hasText: 'Decathlon Malaysia' })).toBeVisible();

    // Check Settings tab offline queue & Enable Notifications button visibility
    await page.click('#nav-tab-sync');
    await expect(page.locator('#btn-enable-notifications')).toBeVisible();
    await expect(page.getByText(/Offline Mutation Queue & Last-Write-Wins Sync/)).toBeVisible();

    await context.setOffline(false);
    isIntentionalOfflineWindow = false;

    // 8. Mobile responsiveness (375x812) horizontal overflow check across all 5 tabs
    await page.setViewportSize({ width: 375, height: 812 });
    for (const tabId of [
      '#nav-tab-ledger',
      '#nav-tab-wallets',
      '#nav-tab-tax',
      '#nav-tab-afford',
      '#nav-tab-sync',
    ]) {
      await page.click(tabId);
      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(hasHorizontalOverflow).toBe(false);
    }

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
