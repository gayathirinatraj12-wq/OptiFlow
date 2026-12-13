import type { ReactNode } from 'react';
import { ApiError } from '../api/client';

/** Every screen uses these four states (PRD §11): loading, empty, error, permission-denied. */
export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="state state-loading" role="status" aria-live="polite">
      <span className="spinner" aria-hidden /> {label}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state state-empty">
      <strong>{title}</strong>
      {children ? <div>{children}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const api = error instanceof ApiError ? error : null;
  if (api?.status === 403) return <PermissionDenied />;
  return (
    <div className="state state-error" role="alert">
      <strong>{api?.message ?? 'Something went wrong.'}</strong>
      {api?.code ? <div className="muted">Code {api.code}</div> : null}
      {api?.envelope.requestId ? <div className="muted">Request id {api.envelope.requestId}</div> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function PermissionDenied() {
  return (
    <div className="state state-denied" role="alert">
      <strong>You don’t have access to this page.</strong>
      <div className="muted">Ask an administrator if you need it.</div>
    </div>
  );
}

/** Renders the right state for a react-query result, or the children when data is present. */
export function QueryState<T>({
  query,
  isEmpty,
  empty,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: T | undefined; refetch: () => unknown };
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Loading />;
  if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data as T;
  if (isEmpty?.(data)) return <>{empty ?? <Empty title="Nothing here yet." />}</>;
  return <>{children(data)}</>;
}
