import { benchmarkAlgorithms, BenchmarkFamily } from '@optiflow/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { BenchmarkRun, Page } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dash, dateTime, ms } from '../components/format';
import { StatusBadge } from '../components/StatusBadge';
import { Empty, ErrorState, QueryState } from '../components/states';

const complexity: Record<string, string> = {
  dijkstra: 'O((V+E) log V)',
  astar: 'heuristic-dependent; worst case as Dijkstra',
  'nearest-neighbor': 'O(n²)',
  'nearest-neighbor+2opt': 'O(n²) per 2-opt pass',
  'held-karp': 'O(n² 2ⁿ), n ≤ 15',
  hungarian: 'O(n³)',
  greedy: 'O(n² log n)',
  'knapsack-dp': 'O(n·C)',
  'greedy-ratio': 'O(n log n)',
  kmp: 'O(n+m)',
  'rabin-karp': 'expected O(n+m), worst O(nm)',
  naive: 'O(nm)',
};

/**
 * Algorithm laboratory (FR-17). Measurements are shown only as recorded; theoretical
 * complexity is labelled separately and never mixed with measured numbers.
 */
export default function BenchmarksPage() {
  const { client } = useAuth();
  const qc = useQueryClient();
  const runs = useQuery({
    queryKey: ['benchmarks'],
    queryFn: () => client.get<Page<BenchmarkRun>>('/benchmarks?limit=20'),
    refetchInterval: (q) =>
      q.state.data?.items.some((r) => ['QUEUED', 'RUNNING'].includes(r.status)) ? 2000 : false,
  });
  const [family, setFamily] = useState<string>(BenchmarkFamily.SHORTEST_PATH);
  const [algorithms, setAlgorithms] = useState<string[]>([...benchmarkAlgorithms['shortest-path']]);
  const [cfg, setCfg] = useState({ size: 1000, seed: 42, trials: 5, warmup: 1, timeoutMs: 10_000 });
  const create = useMutation({
    mutationFn: () => client.post('/benchmarks', { family, algorithms, ...cfg }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['benchmarks'] }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <>
      <h1>Benchmark laboratory</h1>
      <p className="page-description">Compare algorithms using the same problem inputs</p>
      <form className="card" onSubmit={submit}>
        <div className="form-inline">
          <label>
            Problem family
            <select
              value={family}
              onChange={(e) => {
                setFamily(e.target.value);
                setAlgorithms([...(benchmarkAlgorithms[e.target.value as BenchmarkFamily] ?? [])]);
              }}
            >
              {Object.values(BenchmarkFamily).map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          {(['size', 'seed', 'trials', 'warmup', 'timeoutMs'] as const).map((k) => (
            <label key={k}>
              {k === 'timeoutMs' ? 'Timeout (ms)' : k[0]!.toUpperCase() + k.slice(1)}
              <input
                type="number"
                min={0}
                value={cfg[k]}
                onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <fieldset style={{ border: 'none', padding: 0, marginTop: '0.75rem' }}>
          <legend className="muted">Algorithms (same generated input for all)</legend>
          <div className="row">
            {(benchmarkAlgorithms[family as BenchmarkFamily] ?? []).map((a) => (
              <label key={a} style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={algorithms.includes(a)}
                  onChange={(e) =>
                    setAlgorithms(
                      e.target.checked ? [...algorithms, a] : algorithms.filter((x) => x !== a),
                    )
                  }
                />
                {a}
              </label>
            ))}
            <button
              className="primary"
              type="submit"
              disabled={create.isPending || algorithms.length === 0}
            >
              Run benchmark
            </button>
          </div>
        </fieldset>
        {create.error ? <ErrorState error={create.error} /> : null}
      </form>

      <QueryState
        query={runs}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No benchmark runs yet." />}
      >
        {(d) =>
          d.items.map((run) => (
            <section key={run.id} className="card">
              <div className="row">
                <strong>
                  {run.family} · n={run.config.size} · seed {run.seed}
                </strong>
                <StatusBadge status={run.status} />
                <span className="spacer" />
                <span className="muted">{dateTime(run.createdAt)}</span>
              </div>
              {run.error ? <div className="notice bad">{run.error}</div> : null}
              {run.report ? (
                <>
                  <table className="table" style={{ marginTop: '0.5rem' }}>
                    <thead>
                      <tr>
                        <th>Algorithm</th>
                        <th>Status</th>
                        <th className="num">Trials</th>
                        <th className="num">Median</th>
                        <th className="num">p95</th>
                        <th className="num">Peak heap Δ</th>
                        <th className="num">Objective</th>
                        <th>Theoretical (not measured)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.report.results.map((r) => (
                        <tr key={r.algorithm}>
                          <td>{r.algorithm}</td>
                          <td>
                            <StatusBadge status={r.status} />
                            {r.error ? <div className="muted">{r.error}</div> : null}
                          </td>
                          <td className="num">{r.trialsCompleted}</td>
                          <td className="num">{ms(r.runtime?.medianMs)}</td>
                          <td className="num">{ms(r.runtime?.p95Ms)}</td>
                          <td className="num">
                            {r.peakHeapDeltaBytes == null
                              ? dash
                              : `${(r.peakHeapDeltaBytes / 1024).toFixed(0)} KiB`}
                          </td>
                          <td className="num">
                            {r.objective == null ? dash : r.objective.toLocaleString()}
                          </td>
                          <td className="muted">{complexity[r.algorithm] ?? dash}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="muted">
                    {run.report.environment.runtime} · {run.report.environment.platform}/
                    {run.report.environment.arch} · {run.report.environment.cpu} (
                    {run.report.environment.cores} cores) · algorithms v
                    {run.report.algorithmVersion} · dataset {run.datasetHash}
                  </p>
                </>
              ) : null}
            </section>
          ))
        }
      </QueryState>
    </>
  );
}
