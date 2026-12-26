export const defaultPricing = Object.freeze({ bwPaise: 200, colorPaise: 800, duplexPaise: 100, scanPaise: 200 });

export class PricingError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function validatePricing(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PricingError('invalid-pricing');
  const { bwPaise, colorPaise, duplexPaise, scanPaise } = value;
  if (![bwPaise, colorPaise, duplexPaise, scanPaise].every((amount) => Number.isSafeInteger(amount) && amount >= 0)) {
    throw new PricingError('invalid-pricing');
  }
  return { bwPaise, colorPaise, duplexPaise, scanPaise };
}

export function readStoredPricing(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PricingError('invalid-pricing');
  const migrated = { ...defaultPricing, ...value };
  if (!Object.hasOwn(value, 'duplexPaise') && value.duplexDiscountPaise !== undefined) {
    migrated.duplexPaise = value.duplexDiscountPaise;
  }
  return validatePricing(migrated);
}

function selectedPages(range, totalPages) {
  if (!range) return totalPages;
  if (range.length > 100 || !/^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/.test(range)) {
    throw new PricingError('page-range-invalid');
  }
  const selected = new Set();
  for (const part of range.split(',')) {
    const [first, last] = part.split('-');
    const start = Number(first);
    const end = last === undefined ? start : Number(last);
    if (start < 1 || end < start || end > totalPages) throw new PricingError('page-range-invalid');
    for (let page = start; page <= end; page += 1) selected.add(page);
  }
  return selected.size;
}

export function calculateQuote(session, rates, requested, purpose, duplexEnabled) {
  if (!['print', 'phone-transfer'].includes(purpose) || !Array.isArray(requested) || !session.files.length
    || requested.length !== session.files.length) throw new PricingError('invalid-quote');
  const validRates = readStoredPricing(rates);
  const optionsById = new Map();
  let amountPaise = 0;
  for (const entry of requested) {
    if (!entry || typeof entry !== 'object' || typeof entry.fileId !== 'string'
      || optionsById.has(entry.fileId) || !['bw', 'color'].includes(entry.colorMode)
      || !['portrait', 'landscape'].includes(entry.orientation)
      || !Number.isInteger(entry.copies) || entry.copies < 1 || entry.copies > 99
      || typeof entry.duplex !== 'boolean' || (entry.duplex && !duplexEnabled)
      || typeof entry.pageRange !== 'string') throw new PricingError('invalid-quote');
    const file = session.files.find((item) => item.id === entry.fileId);
    if (!file) throw new PricingError('invalid-quote');
    if (!file.pagesChecked) throw new PricingError('page-count-pending');
    if (!Number.isSafeInteger(file.pages) || file.pages < 1) throw new PricingError('page-count-unavailable');
    const pageRange = entry.pageRange.replace(/\s+/g, '');
    if (file.mimeType.startsWith('image/') && pageRange) throw new PricingError('page-range-invalid');
    if (purpose === 'phone-transfer' && (entry.colorMode !== 'bw' || entry.copies !== 1 || entry.duplex || pageRange)) {
      throw new PricingError('invalid-quote');
    }
    const pages = selectedPages(pageRange, file.pages);
    const rate = purpose === 'phone-transfer'
      ? validRates.scanPaise
      : entry.colorMode === 'color' ? validRates.colorPaise : validRates.bwPaise;
    const unitPrice = purpose === 'print' && entry.duplex ? validRates.duplexPaise : rate;
    const cost = pages * entry.copies * unitPrice;
    if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(amountPaise + cost)) throw new PricingError('invalid-quote');
    amountPaise += cost;
    optionsById.set(file.id, { fileId: file.id, colorMode: entry.colorMode, orientation: entry.orientation, copies: entry.copies, pageRange, duplex: entry.duplex });
  }
  if (amountPaise < 100) throw new PricingError('amount-too-low');
  return { purpose, amountPaise, files: session.files.map((file) => optionsById.get(file.id)) };
}
