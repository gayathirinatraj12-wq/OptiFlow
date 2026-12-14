import { useInfiniteQuery } from '@tanstack/react-query';
import type { AuditEntry, Page } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dateTime, shortId } from '../components/format';
import { Empty, QueryState } from '../components/states';

export default function AuditPage() {
  const { client } = useAuth();
  const query = useInfiniteQuery({
    queryKey: ['audit'],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      client.get<Page<AuditEntry>>(`/audit?limit=50${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return (
    <>
      <h1>Audit log</h1>
      <p className="page-description">Recorded changes and actions in this workspace</p>
      <QueryState
        query={query}
        isEmpty={(d) => d.pages[0]!.items.length === 0}
        empty={<Empty title="No audit events yet." />}
      >
        {(d) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Entity</th>
                  <th>Actor</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {d.pages.flatMap((p) =>
                  p.items.map((e) => (
                    <tr key={e.id}>
                      <td>{dateTime(e.createdAt)}</td>
                      <td>{e.eventType}</td>
                      <td>
                        {e.entityType} {shortId(e.entityId)}
                      </td>
                      <td>{e.actorId ? shortId(e.actorId) : 'system'}</td>
                      <td>
                        <code>{JSON.stringify(e.payload)}</code>
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
            {query.hasNextPage ? (
              <button type="button" onClick={() => void query.fetchNextPage()}>
                Load more
              </button>
            ) : null}
          </>
        )}
      </QueryState>
    </>
  );
}
