import { z } from 'zod';

/** PRD §02 roles. */
export const Role = {
  ADMIN: 'ADMIN',
  DISPATCHER: 'DISPATCHER',
  WAREHOUSE_OPERATOR: 'WAREHOUSE_OPERATOR',
  DRIVER: 'DRIVER',
  ANALYST: 'ANALYST',
} as const;
export type Role = (typeof Role)[keyof typeof Role];
export const roleSchema = z.nativeEnum(Role);
export const ALL_ROLES: readonly Role[] = Object.values(Role);
