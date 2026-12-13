import { ErrorCode, errorHttpStatus } from '@optiflow/contracts';

/** Domain error carrying a stable code; the HTTP status comes from the shared mapping. */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = errorHttpStatus[code];
  }
}

export const notFound = (what: string) => new AppError(ErrorCode.NOT_FOUND, `${what} not found`);
export const forbidden = (message = 'You do not have permission to do this') =>
  new AppError(ErrorCode.FORBIDDEN, message);
export const staleVersion = (what: string, details?: unknown) =>
  new AppError(ErrorCode.STALE_VERSION, `${what} was modified by someone else; reload and retry`, details);
export const businessRule = (message: string, details?: unknown) =>
  new AppError(ErrorCode.BUSINESS_RULE, message, details);
export const invalidTransition = (message: string, details?: unknown) =>
  new AppError(ErrorCode.INVALID_TRANSITION, message, details);
export const validationError = (message: string, details?: unknown) =>
  new AppError(ErrorCode.VALIDATION_ERROR, message, details);
