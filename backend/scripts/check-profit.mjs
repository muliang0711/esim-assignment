// Run after building and starting the local API against the same database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../dist/database/prisma.service.js';

const db = new PrismaService();
const externalOrderId = 'profit-demo-' + randomUUID();
async function api(path, method = 'GET', body) {
  const response = await fetch(
    'http://127.0.0.1:' + (process.env.PORT ?? 3000) + '/api/' + path,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  const result = await response.json();
  if (!response.ok) throw new Error(path + ' ' + JSON.stringify(result));
  return result;
}
try {
  const before = await api('reports/profit-by-channel');
  // Illustrative fees only. No live channel rates are assumed.
  const samples = [];
  for (const [channel, feePct] of Object.entries({
    WEBSITE: 2,
    SHOPEE: 8,
    LAZADA: 6,
  })) {
    const prefix =
      channel === 'WEBSITE' ? '' : 'mock/webhooks/' + channel + '/';
    const variation = await db.variation.findFirstOrThrow({
      where: { listing: { channel }, isActive: true },
      orderBy: { sku: 'asc' },
    });
    const order = await api(prefix + 'orders', 'POST', {
      externalOrderId,
      items: [{ sku: variation.sku, quantity: 2 }],
    });
    const path = 'orders/' + order.id;
    assert.equal((await api(path + '/profit')).status, 'UNSETTLED');
    for (const unit of order.items[0].units)
      await api('mock/units/' + unit.id + '/result', 'POST', { success: true });
    const unit = order.items[0].units[0];
    const refund = await api(prefix + 'refunds', 'POST', {
      externalRefundId: externalOrderId,
      esimUnitId: unit.id,
      reason: 'Profit demo',
      buyerRefundMyr: 0.01,
    });
    await api('refunds/' + refund.id + '/approve', 'PATCH');
    await api('refunds/' + refund.id + '/complete', 'PATCH');
    const grossSen = Math.round(Number(order.totalAmount) * 100);
    const feeSen = Math.round((grossSen * feePct) / 100);
    const platformFeeMyr = feeSen / 100;
    const netAmountMyr = (grossSen - feeSen) / 100;
    const now = Date.now();
    await api(path + '/settlements', 'POST', {
      referenceId: externalOrderId,
      netAmountMyr,
      platformFeeMyr,
      settledAt: new Date(now - 1).toISOString(),
    });
    assert.equal((await api(path + '/profit')).status, 'PROVISIONAL');
    await api('refunds/' + refund.id + '/provider-credit', 'PATCH', {
      providerCreditUsd: 0,
      exchangeRate: 4,
    });
    const first = await api(path + '/profit');
    assert.equal(first.status, 'FINAL');
    await api(path + '/settlements', 'POST', {
      referenceId: externalOrderId + '-revised',
      netAmountMyr: (grossSen - feeSen - 1) / 100,
      platformFeeMyr,
      includedRefundMyr: 0.01,
      settledAt: new Date(now).toISOString(),
    });
    const revised = await api(path + '/profit');
    assert.equal(revised.profitMyr, first.profitMyr);
    const rows = await api('reports/orders?channel=' + channel);
    assert.ok(
      rows.some(
        (r) => r.orderId === order.id && r.profitMyr === first.profitMyr,
      ),
    );
    assert.equal(Number(revised.platformFeeMyr), platformFeeMyr);
    assert.equal(Number(revised.revenueMyr), (grossSen - feeSen - 1) / 100);
    assert.equal(revised.profitMarginPct, first.profitMarginPct);
    assert.ok(revised.profitMarginPct !== null);
    const {
      grossMyr,
      buyerRefundMyr,
      revenueMyr,
      costMyr,
      providerCreditMyr,
      profitMyr,
      profitMarginPct,
    } = revised;
    samples.push({
      channel,
      grossMyr,
      platformFeeMyr,
      buyerRefundMyr,
      revenueMyr,
      costMyr,
      providerCreditMyr,
      profitMyr,
      profitMarginPct,
    });
  }
  const after = await api('reports/profit-by-channel');
  assert.equal(after.total.finalOrders, before.total.finalOrders + 3);
  for (const sample of samples) {
    const findChannel = (report) =>
      report.channels.find((c) => c.channel === sample.channel);
    const previous = findChannel(before);
    const current = findChannel(after);
    for (const field of [
      'grossMyr',
      'platformFeeMyr',
      'buyerRefundMyr',
      'revenueMyr',
      'costMyr',
      'providerCreditMyr',
      'profitMyr',
    ]) {
      if (field === 'platformFeeMyr' && previous.missingFeeOrders) {
        assert.equal(current.platformFeeMyr, null);
        continue;
      }
      assert.equal(
        Math.round((Number(current[field]) - Number(previous[field])) * 100),
        Math.round(Number(sample[field]) * 100),
        field,
      );
    }
  }
  console.log(
    'Simulated orders only. Example fees of 2%, 8% and 6% are illustrative.',
  );
  console.table(samples);
} finally {
  const order = { externalOrderId },
    orderItem = { order },
    esimUnit = { orderItem };
  await db.$transaction([
    db.settlement.deleteMany({ where: { order } }),
    db.refund.deleteMany({ where: { esimUnit } }),
    db.webhookEvent.deleteMany({ where: { esimUnit } }),
    db.delivery.deleteMany({ where: { esimUnit } }),
    db.esimUnit.deleteMany({ where: { orderItem } }),
    db.orderItem.deleteMany({ where: { order } }),
    db.order.deleteMany({ where: order }),
  ]);
  await db.$disconnect();
}
