import { pino, type Logger } from 'pino';

/**
 * Structured JSON logs. Credentials, tokens, addresses and emails are redacted (PRD §11).
 * Pino wildcards match one level per `*`, so common nesting depths are listed explicitly;
 * request bodies are never logged.
 */
const SENSITIVE = ['password', 'passwordHash', 'accessToken', 'refreshToken', 'token', 'csrfToken', 'address', 'email'];
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  ...SENSITIVE.flatMap((k) => [k, `*.${k}`, `*.*.${k}`, `*.*.*.${k}`]),
];

export function createLogger(level: string, base: Record<string, unknown> = {}): Logger {
  return pino({
    level,
    base: { service: 'optiflow-api', ...base },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
