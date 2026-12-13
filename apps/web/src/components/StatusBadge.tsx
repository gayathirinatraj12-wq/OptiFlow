const tone: Record<string, string> = {
  DELIVERED: 'ok',
  COMPLETED: 'ok',
  APPROVED: 'ok',
  AVAILABLE: 'ok',
  CANDIDATE: 'info',
  RESERVED: 'info',
  PLANNED: 'info',
  DISPATCHED: 'info',
  IN_PROGRESS: 'info',
  IN_TRANSIT: 'info',
  RUNNING: 'info',
  QUEUED: 'muted',
  PENDING: 'muted',
  DRAFT: 'muted',
  ACKNOWLEDGED: 'info',
  ASSIGNED: 'info',
  STALE: 'warn',
  TIMEOUT: 'warn',
  MAINTENANCE: 'warn',
  FAILED: 'bad',
  CANCELLED: 'bad',
  ERROR: 'bad',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge badge-${tone[status] ?? 'muted'}`}>{status.replace(/_/g, ' ')}</span>;
}
