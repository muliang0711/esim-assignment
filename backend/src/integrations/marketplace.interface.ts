export interface PriceUpdate {
  sku: string;
  priceMyr: string;
}
export interface MarketplaceClient {
  updatePrices(changes: PriceUpdate[]): Promise<number>;
}
