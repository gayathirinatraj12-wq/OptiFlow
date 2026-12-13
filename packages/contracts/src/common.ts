import { z } from 'zod';

/** All quantities are integers in base units: grams, cm³, metres, seconds, minor currency units. */
export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a 24-character hex id');
export const nonNegIntSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const posIntSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Opaque identifier from an external system or import file. */
export const refSchema = z.string().trim().min(1).max(64);
export const skuSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'SKU may contain letters, digits, dot, underscore and dash');
export const nodeIdSchema = z.string().trim().min(1).max(64);
/** Accepts ISO-8601 strings (or Date) and yields a Date; rejects invalid dates. */
export const dateSchema = z.coerce.date();
/** Seconds since midnight UTC, used for shifts and opening hours. */
export const secondOfDaySchema = z.number().int().min(0).max(86_400);

export const latLngSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});
export type LatLng = z.infer<typeof latLngSchema>;

export const timeOfDayRangeSchema = z
  .object({ startSec: secondOfDaySchema, endSec: secondOfDaySchema })
  .refine((r) => r.startSec < r.endSec, { message: 'startSec must be before endSec' });

export const capacitySchema = z.object({ weightG: posIntSchema, volumeCm3: posIntSchema });
export type Capacity = z.infer<typeof capacitySchema>;

export const MAX_PAGE_LIMIT = 100;
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(25),
  cursor: z.string().max(200).optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const versionBodySchema = z.object({ version: nonNegIntSchema });
