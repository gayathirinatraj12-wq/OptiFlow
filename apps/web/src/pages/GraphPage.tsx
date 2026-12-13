import type { ShortestRouteResponse } from '@optiflow/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { GraphSummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dateTime, km, minutes, ms } from '../components/format';
import { RouteMap } from '../components/RouteMap';
import { Empty, ErrorState, QueryState } from '../components/states';
import { useGraphNodes } from '../hooks/useGraphNodes';

/** Graph import, version history and a shortest-route visualizer (FR-05, FR-06). */
export default function GraphPage() {
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const versions = useQuery({ queryKey: ['graphs'], queryFn: () => client.get<GraphSummary[]>('/graphs') });
  const { coords } = useGraphNodes();
  const [file, setFile] = useState<File | null>(null);
  const importGraph = useMutation({
    mutationFn: async () => client.post<GraphSummary>('/graphs/import', JSON.parse(await file!.text())),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['graphs'] }),
  });
  const [q, setQ] = useState({ from: '', to: '', weight: 'time', algorithm: 'dijkstra' });
  const route = useMutation({ mutationFn: () => client.post<ShortestRouteResponse>('/routes/shortest', q) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    route.mutate();
  };
  const r = route.data;
  const path = (r?.nodes ?? []).map((n) => coords.get(n)).filter((p): p is [number, number] => Boolean(p));

  return (
    <>
      <h1>Road graph</h1>
      <QueryState query={versions} isEmpty={(d) => d.length === 0} empty={<Empty title="No graph imported yet." />}>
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
          <p className="muted">JSON with nodes [{'{id, lat, lng}'}] and directed edges [{'{from, to, distanceM, travelSec}'}].</p>
          <div className="row">
            <input type="file" accept="application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <button type="button" className="primary" disabled={!file || importGraph.isPending} onClick={() => importGraph.mutate()}>
              Import
            </button>
          </div>
          {importGraph.error ? <ErrorState error={importGraph.error} /> : null}
          {importGraph.data ? <div className="notice" role="status">Imported version {importGraph.data.version}.</div> : null}
        </div>
      ) : null}

      <h2>Shortest route</h2>
      <form className="form-inline card" onSubmit={submit}>
        <label>
          From node
          <input required value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} />
        </label>
        <label>
          To node
          <input required value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} />
        </label>
        <label>
          Minimise
          <select value={q.weight} onChange={(e) => setQ({ ...q, weight: e.target.value })}>
            <option value="time">Travel time</option>
            <option value="distance">Distance</option>
          </select>
        </label>
        <label>
          Algorithm
          <select value={q.algorithm} onChange={(e) => setQ({ ...q, algorithm: e.target.value })}>
            <option value="dijkstra">Dijkstra</option>
            <option value="astar">A*</option>
          </select>
        </label>
        <button className="primary" type="submit" disabled={route.isPending}>
          Find route
        </button>
      </form>
      {route.error ? <ErrorState error={route.error} /> : null}
      {r ? (
        <>
          {r.status === 'UNREACHABLE' ? (
            <div className="notice warn" role="status">
              No route: the destination cannot be reached on graph v{r.graphVersion} with the current closures.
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
            routes={path.length ? [{ id: 'route', label: `${r.algorithm} route`, path, stops: [{ label: q.from, position: path[0]! }, { label: q.to, position: path[path.length - 1]! }] }] : []}
          />
        </>
      ) : null}
    </>
  );
}
