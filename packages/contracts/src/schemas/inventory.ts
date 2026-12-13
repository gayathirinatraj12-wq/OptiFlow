import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema, skuSchema } from '../common.js';

export const LedgerReason = {
  RECEIPT: 'RECEIPT',
  COUNT_CORRECTION: 'COUNT_CORRECTION',
  DAMAGE: 'DAMAGE',
  RETURN: 'RETURN',
  RESERVE: 'RESERVE',
  RELEASE: 'RELEASE',
  EXPIRE: 'EXPIRE',
  CONSUME: 'CONSUME',
} as const;
export type LedgerReason = (typeof LedgerReason)[keyof typeof LedgerReason];

/** Reasons a user may record manually; the rest are written by the system. */
export const manualAdjustmentReasons = ['RECEIPT', 'COUNT_CORRECTION', 'DAMAGE', 'RETURN'] as const;

export const inventoryAdjustmentSchema = z.object({
  warehouseId: objectIdSchema,
  sku: skuSchema,
  delta: z
    .number()
    .int()
    .refine((d) => d !== 0, 'delta must be non-zero')
    .refine((d) => Math.abs(d) <= 10_000_000, 'delta too large'),
  reason: z.enum(manualAdjustmentReasons),
  note: z.string().trim().max(300).optional(),
});
export type InventoryAdjustmentRequest = z.infer<typeof inventoryAdjustmentSchema>;

export const listInventoryQuerySchema = paginationQuerySchema.extend({
  warehouseId: objectIdSchema.optional(),
  sku: skuSchema.optional(),
});

export interface InventoryRecord {
  id: string;
  warehouseId: string;
  sku: string;
  onHand: number;
  reserved: number;
  available: number;
  version: number;
}
