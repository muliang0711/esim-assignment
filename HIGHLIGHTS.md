# eSIM orders, recovery and channel profit

[Sequence diagram](#order-lifecycle) · [ACID guarantees](#transaction-boundaries) · [Profit by channel](#profit-by-channel) · [Listing design](#listing-design) · [API and tests](README.md)

A customer buys two identical eSIMs. Shopee loses the acknowledgement and submits the order again. The system must preserve **one order, two legitimate purchases and at most one delivery record per eSIM**. Each decision uses a different identifier.

| Decision | Database identity | Reason |
| --- | --- | --- |
| Is this the same order? | Unique `(channel, externalOrderId)` | Shopee and Lazada can both issue order number `10001`. |
| Is this a retry of the same purchase? | Unique `(orderItemId, unitIndex)` and a persistent `idempotencyKey` per unit | Two identical eSIMs need separate purchases. Each retry reuses its unit’s key. |
| Has this unit already been delivered? | Unique `Delivery.esimUnitId` | Repeated callbacks and status lookups can produce only one local delivery record. |

## Order lifecycle

[Full-resolution diagram](docs/order-lifecycle.png)

The diagram follows one unit through a purchase timeout and recovery. The API makes the first purchase attempt. Background workers pick up due work from the same database.

```mermaid
sequenceDiagram
    participant C as Sales channel
    participant A as Order API
    participant D as PostgreSQL
    participant W as Retry worker
    participant P as eSIM provider

    C->>A: 1. Paid order with SKU quantities
    A->>D: 2. Lock order identity and compare item hash
    alt Existing ID with different items
        D-->>A: Conflict
        A-->>C: HTTP 409
    else New order or matching replay
        D-->>A: Commit new order and units or return existing ID
        opt A pending unit is due
            A->>D: 3. Claim unit with a lease
            A->>P: Create purchase with saved key
            alt Provider returns an order number
                A->>D: Save reference and mark PROCESSING
            else Response times out
                A->>D: Keep PENDING and schedule retry
            end
        end
        A-->>C: 4. Return order ID and current state
        opt Timeout left a unit due for retry
            W->>D: 5. Claim due PENDING unit
            W->>P: Retry purchase with the same key
            P-->>W: Provider order number
            W->>D: Save reference and mark PROCESSING
        end
        alt Signed result arrives
            P->>A: 6a. Issuance webhook
            A->>D: Verify event identity and lock unit
            A->>D: 7. Commit result and eligible delivery
            A-->>P: Acknowledge after commit
        else No result after two minutes
            W->>P: 6b. Query existing order
            P-->>W: Terminal result
            W->>D: 7. Lock unit and commit through same finalizer
        end
    end
```

### Transaction boundaries

**ACID applies to each PostgreSQL transaction.** Step 2 commits before the provider call. Step 7 runs in a separate transaction. A database rollback cannot undo an external purchase.

| Property | Step | What the implementation protects |
| --- | --- | --- |
| Atomicity | 2 and 7 | Order, items and units commit together. On issuance, the unit update, encrypted activation data and eligible delivery record commit together. A failed delivery insert rolls back that update. |
| Consistency | 1–2 and 7 | The API validates positive quantities and active channel SKUs. Unique constraints protect order identity, unit identity and delivery. Terminal units cannot be finalized again. |
| Isolation | 2, 3, 5 and 7 | A transaction-scoped advisory lock serializes submissions for one order identity. Workers claim rows with `FOR UPDATE SKIP LOCKED`. Webhooks and reconciliation lock the same unit before finalizing it. |
| Durability | 2–5 | PostgreSQL retains committed unit keys, retry deadlines and provider references across application restarts. A worker can recover work even if the API crashes before returning an acknowledgement. |

### Failure and recovery

| Step | Failure | Outcome |
| --- | --- | --- |
| 1–2, 4 | Shopee resends after a lost acknowledgement | The API sums quantities by SKU, sorts the pairs and hashes the JSON with SHA-256. `A×2, B×1` and `B×1, A×1, A×1` return the same order ID. `A×1, B×2` returns **409** despite the same total quantity. Only due pending units remain eligible. |
| 3, 5 | The provider may have accepted a purchase before the 10-second timeout | The unit stays `PENDING`. The next attempt reuses both `channelOrderNo` and `idempotencyKey`. Three units with one retry generate four calls but only three purchase keys. Preventing a second charge requires provider support for idempotency. |
| 3, 5 | A worker crashes or finishes late | The 60-second lease expires. Another worker can reclaim the unit. The previous worker’s token no longer authorizes a state update. |
| 5, 6b | Transient failures continue | Workers scan every 10 seconds. Retry delays are 10, 30, 60, 120 and 300 seconds per phase. Exhausted retries lead to `MANUAL_REVIEW`. A valid late result can still resolve the unit. |
| 6a | Invalid, unknown or repeated webhook | Invalid signatures return **401**. Valid unknown events are recorded as `UNKNOWN`. A unique SHA-256 digest of the signature filters exact replays. Valid duplicates receive the success acknowledgement again. |
| 6b, 7 | A webhook is missing or races a lookup | Once a provider reference exists, the worker only queries that order. Both paths check the locked unit. A new signature cannot reopen `ISSUED` or `FAILED`. A failed unit creates no delivery. |

**Delivery scope.** The demo records delivery in PostgreSQL. It sends no email. A real sender would need a durable outbox and a stable delivery key accepted by the sending service to handle a crash after sending but before recording success.

[Order intake](backend/src/orders/orders.service.ts) · [Purchase and leases](backend/src/orders/purchase.service.ts) · [Retry policy](backend/src/orders/retry-policy.ts) · [Shared finalizer](backend/src/orders/provider-events.service.ts) · [Order tests](backend/test/orders.test.ts) · [Worker tests](backend/test/retry-worker.test.ts)

## Refunds and settlement

Refunds belong to individual eSIMs. Approving a refund for one of three units blocks new purchases and delivery for that unit while the other two proceed. A partial unique index prevents competing active requests. Rejection permits a new request.

If issuance succeeds while delivery is blocked, the system retains the issuance outcome for costing and withholds the activation code. A refund cannot recall a code already delivered. Buyer refunds in MYR and provider credits in USD progress independently. A pending credit and a confirmed zero credit have different financial outcomes.

[Refund handling](backend/src/refunds/refunds.service.ts) · [Database schema](backend/prisma/schema.prisma)

## Profit by channel

**Business question — Which channel earns more after fees, refunds and supplier costs?** Two channels can sell the same number of eSIMs at the same price and retain different amounts. Comparing confirmed profit helps guide channel pricing. Separate pending counts show when a comparison is incomplete.

`GET /api/reports/profit-by-channel` groups orders by Website, Shopee and Lazada. Optional `from` and `to` filters use inclusive Malaysian order creation dates. Results reflect the latest known settlement for each selected order. `GET /api/reports/orders` provides the underlying orders.

| Order status | Meaning | Treatment |
| --- | --- | --- |
| `UNSETTLED` | No payout snapshot | Counted separately |
| `PROVISIONAL` | Payout received, with issuance, refunds, credits or reconciliation outstanding | Counted separately, with an estimate available per order |
| `FINAL` | Payout and costs resolved | Included in monetary totals, including losses |

### Sample channel comparison

The [HTTP verification script](backend/scripts/check-profit.mjs) sells the same two eSIMs through each channel. The example uses **illustrative fees** of 2%, 8% and 6% respectively. These are simulated inputs. All amounts are in MYR.

| Channel | Gross sales | Fees | Buyer refunds | Net revenue | Provider cost | Credits | Net profit | Margin |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Website | 68.88 | 1.38 | 0.01 | 67.49 | 45.92 | 0.00 | **21.57** | 31.96% |
| Shopee | 68.88 | 5.51 | 0.01 | 63.36 | 45.92 | 0.00 | **17.44** | 27.53% |
| Lazada | 68.88 | 4.13 | 0.01 | 64.74 | 45.92 | 0.00 | **18.82** | 29.07% |

With identical gross sales and costs, the RM4.13 fee difference between Website and Shopee accounts for the entire profit gap. The payout already reflects fees. An unknown fee breakdown leaves the fee total unavailable while the payout still supports a profit calculation.

Margin equals total confirmed profit divided by total confirmed net revenue, expressed as a percentage. A channel with zero or negative net revenue has no reported margin. [Field definitions and sources](README.md#report-fields)

### Worked example

A customer pays RM100. The channel charges RM8 and the customer receives a RM20 refund. Both settlement versions describe the same sale.

| Latest payout | Refund already deducted | Additional deduction | Revenue | Net cost | Profit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original RM92 | RM0 | RM20 | RM72 | RM31 | **RM41** |
| Revised RM72 | RM20 | RM0 | RM72 | RM31 | **RM41** |

The issued unit cost USD10 × 4.00 = RM40. A later provider credit of USD2 × 4.50 reduces that cost by RM9. Each amount uses its recorded exchange rate. The revised payout replaces the original in the calculation, so the refund affects profit once.

[Report calculation](backend/src/reports/profit.ts) · [Report tests](backend/test/reports.test.ts) · [Reproduce the three-channel report](README.md#reproduce-the-report)

## Listing design

The 570 supplier products form ten destination and plan-type groups. Each listing is a complete grid of data allowances and durations. Across **56 listings**, each product appears exactly once per channel.

| Channel | Listings | Grouping decision |
| --- | ---: | --- |
| Website | 10 | One listing per base group. |
| Lazada MY | 11 | Hong Kong and Macau daily passes have 120 options. Days 1–15 and 16–30 each fit the 60-SKU cap. |
| Shopee MY | 35 | Recursive cuts keep each listing within 50 SKUs and a 6× price target, leaving room below the 7× limit. |

For China daily passes, the algorithm compares 14 duration cuts and three allowance cuts. It caches rectangular subproblems, minimizes listing count among recursive straight cuts and breaks ties by minimizing the sum of squared group sizes. The five resulting listings contain **8, 14, 14, 12 and 12 SKUs**.

Across the catalogue, targets of 5×, 6× and 7× yield 42, 35 and 34 Shopee listings. The 6× choice adds one listing for pricing flexibility. Later edits above 6× trigger a warning. Above 7× the API rejects the change with HTTP 422, including an exchange-rate change that would invalidate a listing.

[Interactive grouping animation](docs/grouping-demo.html) · [All listing grids](docs/listings.md) · [Grouping algorithm](backend/src/listings/grouping.service.ts) · [Price validation](backend/src/listings/pricing-management.service.ts)

The project uses PostgreSQL for persistent state and local mocks for channels, provider calls and delivery. Settlement snapshots are supplied through the API. No live funds move.
