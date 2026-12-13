import { z } from 'zod';
import {
  capacitySchema,
  latLngSchema,
  nodeIdSchema,
  nonNegIntSchema,
  objectIdSchema,
  posIntSchema,
  skuSchema,
  timeOfDayRangeSchema,
} from '../common.js';
import { VehicleStatus } from '../state-machines.js';

export const equipmentSchema = z.string().trim().min(1).max(32).toUpperCase();

export const warehouseInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /** Road-graph node the warehouse is attached to; routing starts here. */
  nodeId: nodeIdSchema,
  location: latLngSchema,
  hours: timeOfDayRangeSchema,
  /** Service region: maximum network travel time from the warehouse to a destination. */
  serviceMaxTravelSec: posIntSchema.default(4 * 3600),
  handlingCostMinor: nonNegIntSchema.default(0),
});
export type WarehouseInput = z.infer<typeof warehouseInputSchema>;
export const warehouseUpdateSchema = warehouseInputSchema
  .partial()
  .extend({ version: nonNegIntSchema });

export const productInputSchema = z.object({
  sku: skuSchema,
  name: z.string().trim().min(1).max(200),
  weightG: posIntSchema,
  volumeCm3: posIntSchema,
});
export type ProductInput = z.infer<typeof productInputSchema>;
export const productUpdateSchema = productInputSchema
  .omit({ sku: true })
  .partial()
  .extend({ version: nonNegIntSchema });

export const vehicleInputSchema = z.object({
  name: z.string().trim().min(1).max(64),
  depotWarehouseId: objectIdSchema,
  driverId: objectIdSchema.nullable().default(null),
  capacity: capacitySchema,
  equipment: z.array(equipmentSchema).max(16).default([]),
  shift: timeOfDayRangeSchema,
  costPerKmMinor: nonNegIntSchema.default(0),
  fixedCostMinor: nonNegIntSchema.default(0),
  status: z.nativeEnum(VehicleStatus).default('AVAILABLE'),
});
export type VehicleInput = z.infer<typeof vehicleInputSchema>;
export const vehicleUpdateSchema = vehicleInputSchema
  .partial()
  .extend({ version: nonNegIntSchema });
