import { z } from 'zod';
import {
  dateSchema,
  latLngSchema,
  nodeIdSchema,
  nonNegIntSchema,
  objectIdSchema,
  paginationQuerySchema,
  posIntSchema,
  refSchema,
  skuSchema,
} from '../common.js';
import { OrderStatus } from '../state-machines.js';
import { equipmentSchema } from './master-data.js';

export const MAX_ORDER_LINES = 100;
export const MAX_IMPORT_ROWS = 5_000;
export const PRIORITY_MIN = 1;
export const PRIORITY_MAX = 10;

export const orderItemSchema = z.object({
  sku: skuSchema,
  quantity: posIntSchema.max(1_000_000),
});
export type OrderItem = z.infer<typeof orderItemSchema>;

/** Destination is a graph node or coordinates (snapped server-side to the nearest node). */
export const destinationSchema = z
  .object({
    nodeId: nodeIdSchema.optional(),
    location: latLngSchema.optional(),
    /** Free-text address; personal data, never logged or exported. */
    address: z.string().trim().max(300).optional(),
  })
  .refine((d) => d.nodeId !== undefined || d.location !== undefined, {
    message: 'Destination requires nodeId or location',
  });

export const deliveryWindowSchema = z
  .object({
    earliest: dateSchema,
    latest: dateSchema,
    /** Hard windows cannot be violated by a published plan (PRD §05). */
    hard: z.boolean().default(true),
  })
  .refine((w) => w.earliest.getTime() <= w.latest.getTime(), {
    message: 'earliest must not be after latest',
    path: ['latest'],
  });

const orderBaseSchema = z.object({
  externalRef: refSchema,
  destination: destinationSchema,
  items: z
    .array(orderItemSchema)
    .min(1)
    .max(MAX_ORDER_LINES)
    .refine((items) => new Set(items.map((i) => i.sku)).size === items.length, {
      message: 'Each SKU may appear only once per order',
    }),
  priority: z.number().int().min(PRIORITY_MIN).max(PRIORITY_MAX).default(5),
  window: deliveryWindowSchema,
  serviceDurationSec: nonNegIntSchema.max(86_400).default(300),
  requiredEquipment: z.array(equipmentSchema).max(16).default([]),
  /** External refs of orders that must be served before this one (pickup-before-delivery). */
  dependsOn: z.array(refSchema).max(20).default([]),
  /** Create directly as PENDING (default) or as an editable DRAFT. */
  draft: z.boolean().default(false),
});

export const createOrderSchema = orderBaseSchema;
export type CreateOrderRequest = z.infer<typeof createOrderSchema>;

export const importOrdersSchema = z.object({
  rows: z.array(z.unknown()).min(1).max(MAX_IMPORT_ROWS),
});

export interface ImportRowError {
  row: number;
  externalRef?: string;
  issues: { path: string; message: string }[];
}
export interface ImportOrdersResponse {
  created: number;
  duplicates: number;
  failed: number;
  errors: ImportRowError[];
}

export const updateOrderSchema = orderBaseSchema
  .omit({ externalRef: true, draft: true })
  .partial()
  .extend({ version: nonNegIntSchema });
export type UpdateOrderRequest = z.infer<typeof updateOrderSchema>;

export const listOrdersQuerySchema = paginationQuerySchema.extend({
  status: z.nativeEnum(OrderStatus).optional(),
  externalRef: refSchema.optional(),
  id: objectIdSchema.optional(),
});

export const reserveOrderSchema = z.object({
  /** Optional explicit warehouse; otherwise the best eligible warehouse is chosen. */
  warehouseId: objectIdSchema.optional(),
  ttlSec: posIntSchema.max(7 * 86_400).optional(),
});

export const cancelOrderSchema = z.object({
  version: nonNegIntSchema,
  reason: z.string().trim().max(200).optional(),
});
