# Listing plan at default prices

Each combination of data and duration in one row is a purchasable variation. Daily allowances reset each day. Standard plans share the displayed allowance over the entire trip. Prices are in MYR using 4.00 MYR/USD and a 1.50 multiplier.

Regenerate from the catalogue with `npm run --silent report:listings` in backend/ after building.

| Channel | Listings | Distinct products | Largest listing | Highest ratio |
| --- | ---: | ---: | ---: | ---: |
| WEBSITE | 10 | 570 | 120 | 79.7818× |
| SHOPEE | 35 | 570 | 30 | 6.0000× |
| LAZADA | 11 | 570 | 60 | 79.7818× |

## WEBSITE

One page per destination and plan type.

| Destination | Plan | Data | Days | SKUs | MYR | Ratio |
| --- | --- | --- | --- | ---: | ---: | ---: |
| CN | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 6.60–526.56 | 79.7818× |
| CN | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 7.32–230.40 | 31.4754× |
| HK_MO | Daily | 1GB, 2GB, 3GB, 100GB | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30 | 120 | 6.72–372.36 | 55.4107× |
| HK_MO | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 5.16–165.48 | 32.0698× |
| SG | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 4.68–368.52 | 78.7436× |
| SG | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 8.88–176.88 | 19.9189× |
| TH | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 4.68–368.52 | 78.7436× |
| TH | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 8.88–176.88 | 19.9189× |
| VN | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 7.20–482.04 | 66.9500× |
| VN | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 7.56–246.36 | 32.5873× |

## SHOPEE

Two tiers, up to 50 SKUs. The internal target is 6× and the hard limit is 7×.

| Destination | Plan | Data | Days | SKUs | MYR | Ratio |
| --- | --- | --- | --- | ---: | ---: | ---: |
| CN | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2 | 8 | 6.60–38.04 | 5.7636× |
| CN | Daily | 1GB, 2GB | 3, 4, 5, 6, 7, 8, 9 | 14 | 14.88–63.12 | 4.2419× |
| CN | Daily | 3GB, Unlimited | 3, 4, 5, 6, 7, 8, 9 | 14 | 29.64–157.92 | 5.3279× |
| CN | Daily | 1GB, 2GB | 10, 12, 15, 20, 25, 30 | 12 | 39.72–201.72 | 5.0785× |
| CN | Daily | 3GB, Unlimited | 10, 12, 15, 20, 25, 30 | 12 | 92.88–526.56 | 5.6693× |
| CN | Standard | 1GB, 3GB, 5GB | 3, 5, 7, 10, 15, 30 | 18 | 7.32–31.44 | 4.2951× |
| CN | Standard | 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 24 | 43.92–230.40 | 5.2459× |
| HK_MO | Daily | 1GB, 2GB, 3GB, 100GB | 1, 2, 3 | 12 | 6.72–40.32 | 6.0000× |
| HK_MO | Daily | 1GB, 2GB | 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 | 26 | 14.88–86.88 | 5.8387× |
| HK_MO | Daily | 1GB, 2GB | 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30 | 28 | 52.80–162.96 | 3.0864× |
| HK_MO | Daily | 3GB, 100GB | 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 | 24 | 32.04–188.52 | 5.8839× |
| HK_MO | Daily | 3GB, 100GB | 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30 | 30 | 122.52–372.36 | 3.0392× |
| HK_MO | Standard | 1GB, 3GB, 5GB | 3, 5, 7, 10, 15, 30 | 18 | 5.16–26.88 | 5.2093× |
| HK_MO | Standard | 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 24 | 30.00–165.48 | 5.5160× |
| SG | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2 | 8 | 4.68–27.48 | 5.8718× |
| SG | Daily | 1GB, 2GB, 3GB, Unlimited | 3, 4, 5 | 12 | 11.76–61.44 | 5.2245× |
| SG | Daily | 1GB, 2GB, 3GB, Unlimited | 6, 7, 8 | 12 | 21.24–98.28 | 4.6271× |
| SG | Daily | 1GB, 2GB | 9, 10, 12, 15, 20, 25, 30 | 14 | 30.96–169.56 | 5.4767× |
| SG | Daily | 3GB, Unlimited | 9, 10, 12, 15, 20, 25, 30 | 14 | 72.96–368.52 | 5.0510× |
| SG | Standard | 1GB, 3GB, 5GB | 3, 5, 7, 10, 15, 30 | 18 | 8.88–27.00 | 3.0405× |
| SG | Standard | 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 24 | 30.96–176.88 | 5.7132× |
| TH | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2 | 8 | 4.68–27.48 | 5.8718× |
| TH | Daily | 1GB, 2GB, 3GB, Unlimited | 3, 4, 5 | 12 | 11.76–61.44 | 5.2245× |
| TH | Daily | 1GB, 2GB, 3GB, Unlimited | 6, 7, 8 | 12 | 21.24–98.28 | 4.6271× |
| TH | Daily | 1GB, 2GB | 9, 10, 12, 15, 20, 25, 30 | 14 | 30.96–169.56 | 5.4767× |
| TH | Daily | 3GB, Unlimited | 9, 10, 12, 15, 20, 25, 30 | 14 | 72.96–368.52 | 5.0510× |
| TH | Standard | 1GB, 3GB, 5GB | 3, 5, 7, 10, 15, 30 | 18 | 8.88–27.00 | 3.0405× |
| TH | Standard | 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 24 | 30.96–176.88 | 5.7132× |
| VN | Daily | 1GB, 2GB, 3GB | 1, 2, 3, 4 | 12 | 7.20–42.48 | 5.9000× |
| VN | Daily | 1GB, 2GB, 3GB | 5, 6, 7, 8, 9 | 15 | 23.16–92.04 | 3.9741× |
| VN | Daily | Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9 | 9 | 26.52–153.48 | 5.7873× |
| VN | Daily | 1GB, 2GB, 3GB, Unlimited | 10, 12, 15 | 12 | 44.76–244.44 | 5.4611× |
| VN | Daily | 1GB, 2GB, 3GB, Unlimited | 20, 25, 30 | 12 | 83.40–482.04 | 5.7799× |
| VN | Standard | 1GB, 3GB, 5GB | 3, 5, 7, 10, 15, 30 | 18 | 7.56–37.92 | 5.0159× |
| VN | Standard | 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 24 | 43.92–246.36 | 5.6093× |

## LAZADA

Two tiers, up to 60 SKUs. No price ratio cap.

| Destination | Plan | Data | Days | SKUs | MYR | Ratio |
| --- | --- | --- | --- | ---: | ---: | ---: |
| CN | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 6.60–526.56 | 79.7818× |
| CN | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 7.32–230.40 | 31.4754× |
| HK_MO | Daily | 1GB, 2GB, 3GB, 100GB | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 | 60 | 6.72–188.52 | 28.0536× |
| HK_MO | Daily | 1GB, 2GB, 3GB, 100GB | 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30 | 60 | 49.68–372.36 | 7.4952× |
| HK_MO | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 5.16–165.48 | 32.0698× |
| SG | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 4.68–368.52 | 78.7436× |
| SG | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 8.88–176.88 | 19.9189× |
| TH | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 4.68–368.52 | 78.7436× |
| TH | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 8.88–176.88 | 19.9189× |
| VN | Daily | 1GB, 2GB, 3GB, Unlimited | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30 | 60 | 7.20–482.04 | 66.9500× |
| VN | Standard | 1GB, 3GB, 5GB, 10GB, 20GB, 30GB, 50GB | 3, 5, 7, 10, 15, 30 | 42 | 7.56–246.36 | 32.5873× |
