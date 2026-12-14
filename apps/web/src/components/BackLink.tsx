import { Link, useLocation } from 'react-router-dom';
import { Icon } from './Icon';

/** Detail links carry the complete list URL, including filters, as navigation state. */
export function BackLink({ to, label }: { to: string; label: string }) {
  const { state } = useLocation();
  const from = (state as { returnTo?: unknown } | null)?.returnTo;
  const target =
    typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : to;
  return (
    <Link className="back-link" to={target}>
      <Icon name="back" size={16} />
      {label}
    </Link>
  );
}
