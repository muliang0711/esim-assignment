import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCatalogue, parseCatalogue } from '../prisma/catalogue.js';

const products = readCatalogue();
test('import all five destinations and both plan types', () => {
  assert.equal(products.length, 570);
  assert.equal(
    products.filter((p) => p.productType === 'DAILY_PACK').length,
    360,
  );
  assert.deepEqual([...new Set(products.map((p) => p.destination))].sort(), [
    'CN',
    'HK_MO',
    'SG',
    'TH',
    'VN',
  ]);
});
test('keep daily high-speed allowance even when the code says Unlimited', () => {
  const hk = products.filter(
    (p) => p.destination === 'HK_MO' && p.productCode.endsWith('Unlimited'),
  );
  assert.equal(hk.length, 30);
  assert.ok(hk.every((p) => p.highSpeed === '100GB' && !p.dataLimited));
});
test('reject incomplete and duplicate data before writing', () => {
  const row = { ...products[0], dataLimited: 'N' };
  const input = { code: '0000', data: { total: 2, list: [row] } };
  assert.throws(() => parseCatalogue(input), /Incomplete/);
  input.data.list.push(row);
  assert.throws(() => parseCatalogue(input), /Duplicate/);
});
