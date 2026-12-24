/**
 * Amount parsing, run against the real parser.
 * Run with: npx tsx tests/parser-amounts.test.ts
 */
import assert from 'node:assert/strict';
import { parseReceipt } from '../src/lib/parser.ts';

const receipt = (...lines: string[]) =>
  parseReceipt({
    items: lines.map((text, i) => ({ text, score: 0.99, poly: [[0, i * 40], [100, i * 40]] })),
  } as unknown as Parameters<typeof parseReceipt>[0]);

const totals: [string, number | null][] = [
  ['£1234.56', 1234.56],
  ['1234.56', 1234.56],
  ['£1,234.56', 1234.56],
  ['1.234,56', 1234.56],
  ['1234,56', 1234.56],
  ['£12345.67', 12345.67],
  ['¥1234', 1234],
  ['£1,234', 1234],
  ['12.50', 12.5],
  ['€3,99', 3.99],
  ['4111111111111111', null],
  ['01234 567890', null],
];
for (const [text, expected] of totals) {
  assert.equal(receipt('SHOP', `TOTAL ${text}`).total, expected, `TOTAL ${text}`);
}

// Standalone amount with no "total" label
assert.equal(receipt('SHOP', '1234.56').total, 1234.56);

const full = receipt(
  'BIG STORE',
  '14/06/2026',
  'Laptop £1199.00',
  'Cable £35.56',
  'Card 4111 1111 1111 1111',
  'SUBTOTAL £1234.56',
  'VAT 20% £205.76',
  'TOTAL £1234.56',
);
assert.equal(full.merchant, 'BIG STORE');
assert.equal(full.date, '2026-06-14');
assert.equal(full.total, 1234.56);
assert.equal(full.tax, 205.76);
assert.deepEqual(
  full.lineItems.map(i => [i.description, i.amount]),
  [['Laptop', 1199], ['Cable', 35.56]],
);

console.log('parser amounts: all passed');
