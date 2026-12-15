import { Prisma, Channel } from '../generated/prisma/client.js';

export const financialFields = {
  id: true,
  externalOrderId: true,
  createdAt: true,
  channel: true,
  totalAmount: true,
  settlements: { orderBy: { settledAt: 'desc' }, take: 1 },
  items: {
    select: {
      units: {
        select: {
          status: true,
          deliveryBlockedAt: true,
          costUsd: true,
          exchangeRate: true,
          refunds: {
            where: { status: { not: 'REJECTED' } },
            select: {
              status: true,
              buyerRefundMyr: true,
              providerCreditStatus: true,
              providerCreditUsd: true,
              creditExchangeRate: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.OrderSelect;
export type FinancialOrder = Prisma.OrderGetPayload<{
  select: typeof financialFields;
}>;
const sources: Record<Channel, string> = {
  WEBSITE: 'Website payment after processor fees',
  SHOPEE: 'Shopee escrow payout',
  LAZADA: 'Lazada finance transactions net total',
};
const zero = () => new Prisma.Decimal(0);
function convert(usd: Prisma.Decimal, rate: Prisma.Decimal) {
  return usd.mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function marginPct(
  profit: Prisma.Decimal | null,
  revenue: Prisma.Decimal | null,
) {
  if (profit === null || !revenue?.gt(0)) return null;
  return profit
    .mul(100)
    .div(revenue)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function profit(order: FinancialOrder) {
  const settlement = order.settlements[0] ?? null;
  const pending = new Set<string>();
  if (!settlement) pending.add('SETTLEMENT');
  let costMyr = zero(),
    providerCreditMyr = zero(),
    buyerRefundMyr = zero();
  for (const { units } of order.items)
    for (const unit of units) {
      if (unit.status === 'ISSUED')
        costMyr = costMyr.add(convert(unit.costUsd, unit.exchangeRate));
      if (
        unit.status === 'MANUAL_REVIEW' ||
        unit.status === 'PROCESSING' ||
        (unit.status === 'PENDING' && !unit.deliveryBlockedAt)
      )
        pending.add('ISSUANCE');
      for (const refund of unit.refunds) {
        if (refund.status === 'COMPLETED')
          buyerRefundMyr = buyerRefundMyr.add(refund.buyerRefundMyr);
        else pending.add('BUYER_REFUND');
        if (refund.providerCreditStatus === 'PENDING')
          pending.add('PROVIDER_CREDIT');
        if (
          refund.providerCreditStatus === 'RECORDED' &&
          refund.providerCreditUsd !== null &&
          refund.creditExchangeRate !== null
        )
          providerCreditMyr = providerCreditMyr.add(
            convert(refund.providerCreditUsd, refund.creditExchangeRate),
          );
      }
    }
  // A newer payout can include buyer refunds already deducted by the marketplace.
  const included = settlement?.includedRefundMyr ?? zero();
  if (included.gt(buyerRefundMyr)) pending.add('REFUND_RECONCILIATION');
  const outstanding = Prisma.Decimal.max(0, buyerRefundMyr.sub(included));
  const revenueMyr = settlement
    ? settlement.netAmountMyr.sub(outstanding)
    : null;
  const netCostMyr = costMyr.sub(providerCreditMyr);
  const knownProfit = revenueMyr?.sub(netCostMyr) ?? null;
  const profitMyr = pending.size ? null : knownProfit;
  return {
    orderId: order.id,
    externalOrderId: order.externalOrderId,
    channel: order.channel,
    createdAt: order.createdAt,
    source: sources[order.channel],
    grossMyr: order.totalAmount,
    platformFeeMyr: settlement?.platformFeeMyr ?? null,
    settlement,
    buyerRefundMyr,
    additionalRefundMyr: outstanding,
    revenueMyr,
    costMyr,
    providerCreditMyr,
    netCostMyr,
    status: !settlement ? 'UNSETTLED' : pending.size ? 'PROVISIONAL' : 'FINAL',
    pending: [...pending],
    profitMyr,
    profitMarginPct: marginPct(profitMyr, revenueMyr),
    provisionalProfitMyr: pending.size ? knownProfit : null,
  };
}

type Result = ReturnType<typeof profit>;
export function summarize(rows: Result[]) {
  const final = rows.filter((r) => r.status === 'FINAL');
  const sum = (
    field:
      | 'grossMyr'
      | 'platformFeeMyr'
      | 'costMyr'
      | 'revenueMyr'
      | 'netCostMyr'
      | 'profitMyr'
      | 'buyerRefundMyr'
      | 'providerCreditMyr',
  ) => final.reduce((total, row) => total.add(row[field]!), zero());
  const revenueMyr = sum('revenueMyr');
  const profitMyr = sum('profitMyr');
  const missingFeeOrders = final.filter(
    (row) => row.platformFeeMyr === null,
  ).length;
  const provisionalOrders = rows.filter(
    (r) => r.status === 'PROVISIONAL',
  ).length;
  return {
    orders: rows.length,
    finalOrders: final.length,
    provisionalOrders,
    unsettledOrders: rows.length - final.length - provisionalOrders,
    missingFeeOrders,
    grossMyr: sum('grossMyr'),
    platformFeeMyr: missingFeeOrders ? null : sum('platformFeeMyr'),
    revenueMyr,
    costMyr: sum('costMyr'),
    netCostMyr: sum('netCostMyr'),
    buyerRefundMyr: sum('buyerRefundMyr'),
    providerCreditMyr: sum('providerCreditMyr'),
    profitMyr,
    profitMarginPct: marginPct(profitMyr, revenueMyr),
  };
}
