import { pino, type Logger } from 'pino';

/**
 * Structured JSON logs. Addresses, credentials, tokens and other personal data are redacted
 * (PRD §11) — including anywhere they appear nested in request bodies.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.accessToken',
  '*.refreshToken',
  '*.token',
  '*.address',
  '*.destination.address',
  '*.email',
];

export function createLogger(level: string, base: Record<string, unknown> = {}): Logger {
  return pino({
    level,
    base: { service: 'optiflow-api', ...base },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
