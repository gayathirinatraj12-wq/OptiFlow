import type { ShortestRouteResponse } from '@optiflow/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { GraphSummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dateTime, km, minutes, ms } from '../components/format';
import { RouteMap } from '../components/RouteMap';
import { Empty, ErrorState, QueryState } from '../components/states';
import { useGraphNodes } from '../hooks/useGraphNodes';
import { Link } from 'react-router-dom';

/** Graph import, version history and a shortest-route visualizer (FR-05, FR-06). */
export default function GraphPage() {
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const versions = useQuery({
    queryKey: ['graphs'],
    queryFn: () => client.get<GraphSummary[]>('/graphs'),
  });
  const { graph, coords, isPending: graphPending, error: graphError } = useGraphNodes();
  const [file, setFile] = useState<File | null>(null);
  const importGraph = useMutation({
    mutationFn: async () =>
      client.post<GraphSummary>('/graphs/import', JSON.parse(await file!.text())),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['graphs'] }),
  });
  const [q, setQ] = useState({ from: '', to: '', weight: 'time', algorithm: 'dijkstra' });
  const [validation, setValidation] = useState<string | null>(null);
  const route = useMutation({
    mutationFn: () =>
      client.post<ShortestRouteResponse>('/routes/shortest', { ...q, graphId: graph?.id }),
  });
  const edit = (patch: Partial<typeof q>) => {
    setQ({ ...q, ...patch });
    setValidation(null);
    route.reset();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!graph || !coords.has(q.from) || !coords.has(q.to)) {
      setValidation(
        'Choose origin and destination IDs from this road network. City names such as Chennai and Delhi are not nodes in the synthetic demo. Use “Try a sample route” to get started.',
      );
      return;
    }
    setValidation(null);
    route.mutate();
  };
  const r = route.data?.graphVersion === graph?.version ? route.data : undefined;
  const nodeIds = graph?.nodes.map((node) => node.id) ?? [];
  const example = graph?.edges.find(
    (edge) =>
      !edge.disabled && coords.has(edge.from) && coords.has(edge.to) && edge.from !== edge.to,
  );
  const path = (r?.nodes ?? [])
    .map((n) => coords.get(n))
    .filter((p): p is [number, number] => Boolean(p));

  return (
    <>
      <h1>Road graph</h1>
      <p className="page-description">
        Explore your imported network and compare the shortest paths between its locations.
      </p>
      <div className="notice">
        <strong>This is an imported road network, not a city search.</strong> The seeded graph is
        synthetic: enter an existing node ID from the suggestions below. Chennai and Delhi require
        real-world routing data or a maps provider.
      </div>
      <div className="graph-guide">
        <div>
          <h3>Your network</h3>
          <p className="muted">
            Roads and travel times come from the imported graph. Closures create a new version.
          </p>
        </div>
        <div>
          <h3>A route between two points</h3>
          <p className="muted">
            Dijkstra and A* find paths within that network. Travel times do not include live
            traffic.
          </p>
        </div>
        <div>
          <h3>A business delivery plan</h3>
          <p className="muted">
            For multiple orders, vehicle capacity and delivery windows, use{' '}
            <Link to="/planning">Planning</Link> instead.
          </p>
        </div>
      </div>
      <QueryState
        query={versions}
        isEmpty={(d) => d.length === 0}
        empty={<Empty title="No graph imported yet." />}
      >
        {(d) => (
          <table className="table">
            <thead>
              <tr>
                <th>Version</th>
                <th>Name</th>
                <th className="num">Nodes</th>
                <th className="num">Edges</th>
                <th>Imported</th>
                <th>Active</th>
              </tr>
            </thead>
            <tbody>
              {d.map((g) => (
                <tr key={g.id}>
                  <td>v{g.version}</td>
                  <td>{g.name}</td>
                  <td className="num">{g.nodeCount}</td>
                  <td className="num">{g.edgeCount}</td>
                  <td>{dateTime(g.createdAt)}</td>
                  <td>{g.active ? 'Yes' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>

      {hasRole('ADMIN') ? (
        <div className="card" style={{ marginTop: '1rem' }}>
          <h2>Import a new version</h2>
          <p className="muted">
            JSON with nodes [{'{id, lat, lng}'}] and directed edges [
            {'{from, to, distanceM, travelSec}'}].
          </p>
          <div className="row">
            <input
              type="file"
              accept="application/json"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className="primary"
              disabled={!file || importGraph.isPending}
              onClick={() => importGraph.mutate()}
            >
              Import
            </button>
          </div>
          {importGraph.error ? <ErrorState error={importGraph.error} /> : null}
          {importGraph.data ? (
            <div className="notice" role="status">
              Imported version {importGraph.data.version}.
            </div>
          ) : null}
        </div>
      ) : null}

      <h2>Shortest route</h2>
      <p className="muted">
        Pick two network locations. Choose travel time for faster routes or distance for shorter
        routes.
      </p>
      {example ? (
        <button
          type="button"
          style={{ marginBottom: '16px' }}
          disabled={route.isPending}
          onClick={() => edit({ from: example.from, to: example.to })}
        >
          Try a sample route: {example.from} → {example.to}
        </button>
      ) : null}
      <form className="form-inline card" onSubmit={submit}>
        <label>
          From node
          <input
            required
            list="network-node-ids"
            value={q.from}
            disabled={route.isPending}
            placeholder={nodeIds[0] ?? 'Load a network first'}
            onChange={(e) => edit({ from: e.target.value.trim() })}
            aria-describedby="node-help"
          />
        </label>
        <label>
          To node
          <input
            required
            list="network-node-ids"
            value={q.to}
            disabled={route.isPending}
            placeholder={nodeIds[1] ?? 'Choose a node'}
            onChange={(e) => edit({ to: e.target.value.trim() })}
            aria-describedby="node-help"
          />
        </label>
        <label>
          Minimise
          <select
            value={q.weight}
            disabled={route.isPending}
            onChange={(e) => edit({ weight: e.target.value })}
          >
            <option value="time">Travel time</option>
            <option value="distance">Distance</option>
          </select>
        </label>
        <label>
          Algorithm
          <select
            value={q.algorithm}
            disabled={route.isPending}
            onChange={(e) => edit({ algorithm: e.target.value })}
          >
            <option value="dijkstra">Dijkstra</option>
            <option value="astar">A*</option>
          </select>
        </label>
        <button
          className="primary"
          type="submit"
          disabled={route.isPending || !graph || graphPending}
        >
          {route.isPending ? 'Finding route…' : 'Find route'}
        </button>
        <datalist id="network-node-ids">
          {nodeIds.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
      </form>
      <p id="node-help" className="muted">
        {nodeIds.length.toLocaleString()} network nodes available.{' '}
        {example
          ? `Example: ${example.from} → ${example.to}.`
          : 'Import a graph with usable roads to calculate a route.'}
      </p>
      {graphError ? <ErrorState error={graphError} /> : null}
      {validation ? (
        <div className="notice warn" role="alert">
          {validation}
        </div>
      ) : null}
      {route.error ? <ErrorState error={route.error} /> : null}
      {r ? (
        <>
          {r.status === 'UNREACHABLE' ? (
            <div className="notice warn" role="status">
              No route: the destination cannot be reached on graph v{r.graphVersion} with the
              current closures.
            </div>
          ) : (
            <div className="grid" style={{ marginBottom: '1rem' }}>
              <div className="tile">
                <div className="label">Distance</div>
                <div className="value">{km(r.distanceM)}</div>
              </div>
              <div className="tile">
                <div className="label">Travel time</div>
                <div className="value">{minutes(r.durationSec)}</div>
              </div>
              <div className="tile">
                <div className="label">Nodes expanded</div>
                <div className="value">{r.expandedNodes}</div>
              </div>
              <div className="tile">
                <div className="label">Compute time</div>
                <div className="value">{r.cached ? 'cached' : ms(r.elapsedMs)}</div>
              </div>
            </div>
          )}
          <RouteMap
            routes={
              path.length
                ? [
                    {
                      id: 'route',
                      label: `${r.algorithm} route`,
                      path,
                      stops: [
                        { label: q.from, position: path[0]! },
                        { label: q.to, position: path[path.length - 1]! },
                      ],
                    },
                  ]
                : []
            }
          />
        </>
      ) : null}
    </>
  );
}
