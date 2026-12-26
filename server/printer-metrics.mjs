export function estimatePrintUsage({ pageCount, pageRange, copies, duplex }) {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1
    || !Number.isSafeInteger(copies) || copies < 1
    || typeof pageRange !== 'string'
    || typeof duplex !== 'boolean') return null;

  let selectedPages = pageCount;
  if (pageRange) {
    if (!/^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/.test(pageRange)) return null;
    selectedPages = 0;
    for (const range of pageRange.split(',')) {
      const [first, last] = range.split('-').map(Number);
      const end = last === undefined ? first : last;
      if (first < 1 || end < first || end > pageCount) return null;
      selectedPages += end - first + 1;
    }
  }

  const pagesSent = selectedPages * copies;
  const sheetsUsed = (duplex ? Math.ceil(selectedPages / 2) : selectedPages) * copies;
  if (!Number.isSafeInteger(pagesSent) || !Number.isSafeInteger(sheetsUsed)) return null;
  return { pagesSent, sheetsUsed };
}
