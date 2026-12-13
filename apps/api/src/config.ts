import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27017/optiflow?replicaSet=rs0&directConnection=true'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_SEC: z.coerce.number().int().min(3600).default(14 * 86_400),
  COOKIE_SECURE: bool.default('false'),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MAX_GRAPH_NODES: z.coerce.number().int().positive().default(50_000),
  MAX_GRAPH_EDGES: z.coerce.number().int().positive().default(200_000),
  RESERVATION_TTL_SEC: z.coerce.number().int().positive().default(3600),
  /** Reference cost used to rank warehouses by network distance (minor units per km). */
  WAREHOUSE_COST_PER_KM_MINOR: z.coerce.number().nonnegative().default(40),
  PLAN_DEADLINE_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  LOGIN_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  LOGIN_RATE_WINDOW_SEC: z.coerce.number().int().positive().default(900),
  COMPUTE_RATE_LIMIT: z.coerce.number().int().positive().default(60),
  /** Disable Redis-backed features (queues, socket fan-out) — used by some tests. */
  DISABLE_REDIS: bool.default('false'),
  /** Number of reverse proxies in front of the API whose X-Forwarded-For may be trusted. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Maximum queued or running plan/benchmark jobs per tenant (fairness across tenants). */
  MAX_ACTIVE_JOBS_PER_TENANT: z.coerce.number().int().positive().default(3),
});

/** Placeholder secrets from examples and compose defaults; refused in production. */
const PLACEHOLDER_SECRETS = [/change-me/i, /^dev-only/i, /test-secret/i, /seed-script/i];

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const config = parsed.data;
  if (config.NODE_ENV === 'production') {
    if (PLACEHOLDER_SECRETS.some((re) => re.test(config.JWT_ACCESS_SECRET))) {
      throw new Error('Invalid configuration: JWT_ACCESS_SECRET is a placeholder; set a random secret');
    }
    if (!config.COOKIE_SECURE) throw new Error('Invalid configuration: COOKIE_SECURE must be true in production');
  }
  return config;
}
