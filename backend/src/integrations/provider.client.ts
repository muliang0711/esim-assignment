import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

export interface Purchase {
  channelOrderNo: string;
  productCode: string;
  idempotencyKey: string;
}
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly subCode?: string,
  ) {
    super(subCode || code);
  }
}
export type Lookup =
  | { status: 'ISSUED'; iccid: string; qrCode: string }
  | { status: 'FAILED'; code: string }
  | { status: 'PROCESSING' | 'UNKNOWN' };
function reference(key: string) {
  return 'PV' + createHash('sha256').update(key).digest('hex').slice(0, 24);
}
export function mockProfile(id: string) {
  const iccid =
    '89' +
    BigInt('0x' + id.replaceAll('-', ''))
      .toString()
      .padStart(17, '0')
      .slice(-17);
  return { iccid, qrCode: 'LPA:1$mock.invalid$' + id };
}
@Injectable()
export class ProviderClient {
  // Local stand-in for POST /eSIMApi/v2/order/create.
  async createOrder(request: Purchase) {
    return { orderNo: reference(request.idempotencyKey) };
  }
  async refreshToken() {
    // The local provider has no credentials. A live adapter refreshes its cached token here.
  }
  // Mock POST /eSIMApi/v2/order/orders. Only known mock references can be issued.
  async findOrder(
    orderNo: string,
    channelOrderNo: string,
    key: string,
  ): Promise<Lookup> {
    if (orderNo !== reference(key)) return { status: 'UNKNOWN' };
    return { status: 'ISSUED', ...mockProfile(channelOrderNo) };
  }
}
