import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAuth } from '../auth/AuthContext';
import type { GraphPayload, GraphSummary } from '../api/types';

/** Loads a graph version (default: active) and exposes node id → [lat, lng]. Versions are immutable. */
export function useGraphNodes(graphId?: string | null) {
  const { client } = useAuth();
  const list = useQuery({
    queryKey: ['graphs'],
    queryFn: () => client.get<GraphSummary[]>('/graphs'),
    enabled: !graphId,
  });
  const id = graphId ?? list.data?.find((g) => g.active)?.id;
  const graph = useQuery({
    queryKey: ['graph', id],
    queryFn: () => client.get<GraphPayload>(`/graphs/${id}`),
    enabled: Boolean(id),
    staleTime: Infinity,
  });
  const coords = useMemo(() => {
    const m = new Map<string, [number, number]>();
    for (const n of graph.data?.nodes ?? []) m.set(n.id, [n.lat, n.lng]);
    return m;
  }, [graph.data]);
  return { graph: graph.data, coords, isPending: graph.isPending && Boolean(id), error: graph.error ?? list.error };
}
