import { createWorker } from 'tesseract.js';
import { autoTagTaxRelief, type AutoTagMatch } from './tax-relief';

export interface ParsedReceiptResult {
  rawText: string;
  merchant: string;
  amount: number | null;
  date: string | null;
  suggestedCategory: string;
  autoTaxMatch: AutoTagMatch | null;
}

export function guessExpenseCategory(text: string, taxMatch: AutoTagMatch | null): string {
  if (taxMatch) {
    switch (taxMatch.categoryId) {
      case 'lifestyle':
        return 'Books, Tech & Lifestyle';
      case 'sports':
        return 'Sports & Fitness';
      case 'medical-self':
      case 'medical-parents':
        return 'Healthcare & Pharmacy';
      case 'education-self':
        return 'Education & Courses';
      case 'childcare':
        return 'Childcare & Family';
      case 'epf-life':
      case 'edu-med-ins':
      case 'prs':
        return 'Insurance, EPF & PRS';
      default:
        break;
    }
  }

  const lower = text.toLowerCase();
  if (/mamak|kopitiam|cafe|coffee|restaurant|nasi|grabfood|foodpanda|kfc|mcd|tealive|zus/.test(lower)) {
    return 'Food & Mamak';
  }
  if (/jaya grocer|village grocer|mydin|lotus|aeon|99 speedmart|econsave|grocer/.test(lower)) {
    return 'Groceries';
  }
  if (/petronas|shell|caltex|touch n go|tng|rapidkl|lrt|mrt|grab|parking|toll/.test(lower)) {
    return 'Transport & Touch n Go';
  }
  if (/tnb|tenaga|air selangor|indah water|unifi|maxis|celcom|time fibre/.test(lower)) {
    return 'Utilities & Broadband';
  }
  return 'Shopping & Household';
}

export function parseMalaysianReceiptText(rawText: string, taxYear = 2026): ParsedReceiptResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 1);

  const merchantLine =
    lines.find(
      (l) =>
        /[a-zA-Z]{3,}/.test(l) &&
        !/^(tax invoice|receipt|resit|cash bill|gst|sst|reg no|tel|jalan|lot\s)/i.test(l)
    ) ?? '';

  let detectedAmount: number | null = null;
  const totalRegex = /(?:grand\s*total|nett\s*total|total\s*rm|amount\s*due|jumlah\s*bayaran|total)[:\s]*(?:rm|myr)?\s*(\d{1,6}(?:[.,]\d{2}))/gi;
  let match: RegExpExecArray | null;
  while ((match = totalRegex.exec(rawText)) !== null) {
    const val = Number(match[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0) {
      detectedAmount = val;
    }
  }

  if (detectedAmount === null) {
    const rmRegex = /(?:rm|myr)\s*(\d{1,6}(?:[.,]\d{2}))/gi;
    let maxRm = 0;
    while ((match = rmRegex.exec(rawText)) !== null) {
      const val = Number(match[1].replace(',', '.'));
      if (Number.isFinite(val) && val > maxRm) {
        maxRm = val;
      }
    }
    if (maxRm > 0) detectedAmount = maxRm;
  }

  let detectedDate: string | null = null;
  const isoMatch = rawText.match(/\b(20\d{2})[-/](0[1-9]|1[0-2])[-/](0[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    detectedDate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  } else {
    const dmyMatch = rawText.match(/\b(0?[1-9]|[12]\d|3[01])[/-](0?[1-9]|1[0-2])[/-](20\d{2})\b/);
    if (dmyMatch) {
      const dd = dmyMatch[1].padStart(2, '0');
      const mm = dmyMatch[2].padStart(2, '0');
      detectedDate = `${dmyMatch[3]}-${mm}-${dd}`;
    }
  }

  const autoTaxMatch = autoTagTaxRelief(rawText, taxYear);
  const suggestedCategory = guessExpenseCategory(rawText, autoTaxMatch);

  return {
    rawText,
    merchant: merchantLine.slice(0, 72),
    amount: detectedAmount,
    date: detectedDate,
    suggestedCategory,
    autoTaxMatch,
  };
}

export async function runClientReceiptOcr(
  imageSource: File | string,
  onProgress?: (status: string, pct: number) => void,
  taxYear = 2026
): Promise<ParsedReceiptResult> {
  onProgress?.('Starting local Tesseract.js OCR worker...', 8);

  const workerPromise = (async () => {
    const worker = await createWorker('eng', 1, {
      workerPath: '/tesseract/worker.min.js',
      corePath: '/tesseract',
      langPath: '/tesseract',
      workerBlobURL: false,
      logger: (msg) => {
        if (typeof msg.progress === 'number') {
          const pct = Math.max(10, Math.min(98, Math.round(msg.progress * 100)));
          const label =
            msg.status === 'recognizing text'
              ? `Reading receipt text (${pct}%)`
              : `${msg.status}...`;
          onProgress?.(label, pct);
        }
      },
    });

    try {
      const result = await worker.recognize(imageSource);
      return result.data.text || '';
    } finally {
      await worker.terminate();
    }
  })();

  const timeoutPromise = new Promise<string>((_, reject) => {
    window.setTimeout(() => {
      reject(new Error('OCR worker initialization timed out in this browser environment.'));
    }, 15000);
  });

  const extractedText = await Promise.race([workerPromise, timeoutPromise]);
  onProgress?.('Parsing merchant, RM total, and LHDN relief...', 100);
  return parseMalaysianReceiptText(extractedText, taxYear);
}

export function generateSampleMalaysianReceiptDataUrl(
  preset: 'mph' | 'decathlon' | 'pharmacy' = 'mph',
  fallbackDateIso = '2026-06-15'
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 620;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#111111';
  ctx.font = 'bold 24px monospace';

  const templates = {
    mph: [
      'MPH BOOKSTORES SDN BHD',
      'MID VALLEY MEGAMALL KUALA LUMPUR',
      `DATE: ${fallbackDateIso}   RECEIPT: #MV-88412`,
      '------------------------------------',
      '1x DESIGNING DATA APPS BOOK   RM 149.90',
      '1x TECHNICAL JOURNAL          RM  38.60',
      '------------------------------------',
      'SUBTOTAL                      RM 188.50',
      'SST (0%)                      RM   0.00',
      'GRAND TOTAL                   RM 188.50',
      'PAID VIA MAYBANK QR',
    ],
    decathlon: [
      'DECATHLON MALAYSIA SDN BHD',
      'BANDAR UTAMA PETALING JAYA',
      `DATE: ${fallbackDateIso}   RECEIPT: #DC-20944`,
      '------------------------------------',
      '1x YONEX BADMINTON RACKET     RM 229.00',
      '2x FEATHER SHUTTLECOCK TUBE   RM  96.00',
      '------------------------------------',
      'NETT TOTAL                    RM 325.00',
      'PAID VIA TOUCH N GO EWALLET',
    ],
    pharmacy: [
      'CARING PHARMACY RETAIL SDN BHD',
      'BANGSAR VILLAGE KUALA LUMPUR',
      `DATE: ${fallbackDateIso}   RECEIPT: #CP-55190`,
      '------------------------------------',
      'QUADRIVALENT FLU VACCINATION  RM  85.00',
      'MEDICAL CHECKUP BLOOD PANEL   RM 160.00',
      '------------------------------------',
      'GRAND TOTAL                   RM 245.00',
    ],
  };

  const lines = templates[preset];
  lines.forEach((line, idx) => {
    ctx.font = idx === 0 || line.includes('TOTAL') ? 'bold 22px monospace' : '19px monospace';
    ctx.fillText(line, 34, 58 + idx * 40);
  });

  return canvas.toDataURL('image/png');
}
