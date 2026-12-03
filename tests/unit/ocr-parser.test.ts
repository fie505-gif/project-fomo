import { describe, expect, it } from 'vitest';
import { parseMalaysianReceiptText } from '@/lib/ocr';

describe('Malaysian Receipt OCR Parser', () => {
  it('extracts merchant, grand total, ISO date, category, and LHDN tag from bookstore receipt', () => {
    const raw = `
      TAX INVOICE
      MPH BOOKSTORES SDN BHD
      DATE: 2026-06-15 RECEIPT: #MV-88412
      1x DESIGNING DATA APPS BOOK RM 149.90
      1x TECHNICAL JOURNAL RM 38.60
      SUBTOTAL RM 188.50
      GRAND TOTAL RM 188.50
    `;

    const parsed = parseMalaysianReceiptText(raw, 2026);
    expect(parsed.merchant).toBe('MPH BOOKSTORES SDN BHD');
    expect(parsed.amount).toBe(188.5);
    expect(parsed.date).toBe('2026-06-15');
    expect(parsed.suggestedCategory).toBe('Books, Tech & Lifestyle');
    expect(parsed.autoTaxMatch?.categoryId).toBe('lifestyle');
  });

  it('parses DD/MM/YYYY Malaysian receipt dates and sports merchants', () => {
    const raw = `
      DECATHLON MALAYSIA SDN BHD
      03/12/2026 14:22
      YONEX BADMINTON RACKET RM 229.00
      NETT TOTAL RM 229.00
    `;

    const parsed = parseMalaysianReceiptText(raw, 2026);
    expect(parsed.merchant).toBe('DECATHLON MALAYSIA SDN BHD');
    expect(parsed.amount).toBe(229);
    expect(parsed.date).toBe('2026-12-03');
    expect(parsed.suggestedCategory).toBe('Sports & Fitness');
    expect(parsed.autoTaxMatch?.categoryId).toBe('sports');
  });

  it('falls back to highest RM line when explicit TOTAL keyword is absent', () => {
    const raw = `
      CARING PHARMACY RETAIL SDN BHD
      FLU VACCINATION RM 85.00
      CONSULTATION RM 35.00
    `;

    const parsed = parseMalaysianReceiptText(raw, 2026);
    expect(parsed.amount).toBe(85);
    expect(parsed.suggestedCategory).toBe('Healthcare & Pharmacy');
    expect(parsed.autoTaxMatch?.categoryId).toBe('medical-self');
  });
});
