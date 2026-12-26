import assert from 'node:assert/strict';
import test from 'node:test';
import { estimatePrintUsage } from './printer-metrics.mjs';

test('estimates pages and duplex sheets from selected ranges and copies', () => {
  assert.deepEqual(estimatePrintUsage({
    pageCount: 10,
    pageRange: '1-3,6',
    copies: 2,
    duplex: true,
  }), { pagesSent: 8, sheetsUsed: 4 });
});

test('does not estimate when page metadata or a requested range is invalid', () => {
  assert.equal(estimatePrintUsage({ pageCount: 0, pageRange: '', copies: 1, duplex: false }), null);
  assert.equal(estimatePrintUsage({ pageCount: 4, pageRange: '2-8', copies: 1, duplex: false }), null);
  assert.equal(estimatePrintUsage({ pageCount: 4, pageRange: '', copies: 1, duplex: 'yes' }), null);
});
