import { z } from "zod";

const PAISE_PER_RUPEE = 100;

export const amountPaise = z
  .union([z.string().regex(/^-?\d+(\.\d+)?$/), z.number()])
  .transform((value) => Math.round(Number(value) * PAISE_PER_RUPEE))
  .refine((value) => Number.isSafeInteger(value), "amount out of range");

const INR = z.literal("INR");
const money = z.object({ CurrencyCode: INR, Amount: amountPaise });
const currency = z.object({ CurrencyCode: INR, CurrencyAmount: amountPaise });

export const ORDER_STATUSES = [
  "Pending",
  "Unshipped",
  "PartiallyShipped",
  "Shipped",
  "Canceled",
  "Unfulfillable",
  "InvoiceUnconfirmed",
  "PendingAvailability",
] as const;

export const orderSchema = z.object({
  AmazonOrderId: z.string().min(1),
  PurchaseDate: z.iso.datetime({ offset: true }),
  LastUpdateDate: z.iso.datetime({ offset: true }),
  OrderStatus: z.enum(ORDER_STATUSES),
  OrderTotal: money.optional(),
  ShippingAddress: z.object({ StateOrRegion: z.string().optional() }).optional(),
});

export const ordersPageSchema = z.object({
  payload: z.object({ Orders: z.array(orderSchema), NextToken: z.string().optional() }),
});

export const orderItemSchema = z.object({
  ASIN: z.string().min(1),
  SellerSKU: z.string().optional(),
  OrderItemId: z.string().min(1),
  Title: z.string().optional(),
  QuantityOrdered: z.number().int().nonnegative(),
  ItemPrice: money.optional(),
  PromotionDiscount: money.optional(),
});

export const orderItemsPageSchema = z.object({
  payload: z.object({
    AmazonOrderId: z.string(),
    OrderItems: z.array(orderItemSchema),
    NextToken: z.string().optional(),
  }),
});

export const inventoryPageSchema = z.object({
  payload: z.object({
    inventorySummaries: z.array(
      z.object({
        asin: z.string().min(1),
        sellerSku: z.string().optional(),
        totalQuantity: z.number().int().nonnegative().optional(),
        inventoryDetails: z.object({ fulfillableQuantity: z.number().int().nonnegative().optional() }).optional(),
      }),
    ),
  }),
  pagination: z.object({ nextToken: z.string().optional() }).optional(),
});

const attributeValue = z.object({ value: amountPaise.optional(), value_with_tax: amountPaise.optional() });

export const listingSchema = z.object({
  sku: z.string().min(1),
  summaries: z
    .array(
      z.object({
        marketplaceId: z.string(),
        asin: z.string().min(1).optional(),
        status: z.array(z.string()).default([]),
        itemName: z.string().optional(),
      }),
    )
    .default([]),
  attributes: z
    .object({
      bullet_point: z.array(z.object({ value: z.string() })).optional(),
      list_price: z.array(attributeValue).optional(),
    })
    .optional(),
  offers: z
    .array(
      z.object({
        marketplaceId: z.string(),
        offerType: z.string(),
        price: z.object({ currencyCode: INR, amount: amountPaise }),
      }),
    )
    .default([]),
  fulfillmentAvailability: z
    .array(z.object({ fulfillmentChannelCode: z.string(), quantity: z.number().int().nonnegative().optional() }))
    .default([]),
  issues: z.array(z.object({ severity: z.string() })).default([]),
});

export const listingsPageSchema = z.object({
  items: z.array(listingSchema),
  pagination: z.object({ nextToken: z.string().optional() }).optional(),
});

export const catalogItemSchema = z.object({
  asin: z.string(),
  summaries: z.array(z.object({ marketplaceId: z.string(), itemName: z.string().optional() })).default([]),
  images: z
    .array(z.object({ marketplaceId: z.string(), images: z.array(z.object({ variant: z.string() })) }))
    .default([]),
});

export const eventGroupsPageSchema = z.object({
  payload: z.object({
    FinancialEventGroupList: z
      .array(
        z.object({
          FinancialEventGroupId: z.string().min(1),
          ProcessingStatus: z.string().optional(),
          FinancialEventGroupStart: z.iso.datetime({ offset: true }).optional(),
          FinancialEventGroupEnd: z.iso.datetime({ offset: true }).optional(),
        }),
      )
      .default([]),
    NextToken: z.string().optional(),
  }),
});

const feeComponent = z.object({ FeeType: z.string(), FeeAmount: currency });

const orderEvent = z.object({
  AmazonOrderId: z.string().min(1),
  PostedDate: z.iso.datetime({ offset: true }),
});

const shipmentItem = z.object({
  OrderItemId: z.string().min(1),
  ItemFeeList: z.array(feeComponent).default([]),
});

const adjustmentItem = z.object({
  OrderAdjustmentItemId: z.string().optional(),
  OrderItemId: z.string().optional(),
  ItemFeeAdjustmentList: z.array(feeComponent).default([]),
});

export const financialEventsPageSchema = z.object({
  payload: z.object({
    FinancialEvents: z.object({
      ShipmentEventList: z
        .array(orderEvent.extend({ ShipmentItemList: z.array(shipmentItem).default([]) }))
        .default([]),
      RefundEventList: z
        .array(orderEvent.extend({ ShipmentItemAdjustmentList: z.array(adjustmentItem).default([]) }))
        .default([]),
      ServiceFeeEventList: z
        .array(
          z.object({
            FeeReason: z.string().optional(),
            FeeDescription: z.string().optional(),
            FeeList: z.array(feeComponent).default([]),
          }),
        )
        .default([]),
      ProductAdsPaymentEventList: z
        .array(
          z.object({
            postedDate: z.iso.datetime({ offset: true }),
            invoiceId: z.string().min(1),
            transactionValue: currency,
          }),
        )
        .default([]),
    }),
    NextToken: z.string().optional(),
  }),
});

export const participationsSchema = z.object({
  payload: z.array(
    z.object({
      marketplace: z.object({ id: z.string(), countryCode: z.string() }),
      participation: z.object({ isParticipating: z.boolean() }),
    }),
  ),
});

export const lwaTokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string(),
  expires_in: z.number().int().positive(),
});

export type FeeComponent = z.infer<typeof feeComponent>;
