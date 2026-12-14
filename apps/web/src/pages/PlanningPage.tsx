import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { newIdempotencyKey } from '../api/client';
import type { Page, Plan } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dateTime, km } from '../components/format';
import { StatusBadge } from '../components/StatusBadge';
import { Empty, ErrorState, QueryState } from '../components/states';

/** Planning wizard: choose the day, time budget and objective weights, then queue a plan. */
export default function PlanningPage() {
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const plans = useQuery({
    queryKey: ['plans'],
    queryFn: () => client.get<Page<Plan>>('/plans?limit=25'),
  });
  const [form, setForm] = useState({
    planningDate: user?.email.endsWith('@optiflow.test')
      ? '2026-12-15'
      : new Date().toISOString().slice(0, 10),
    deadlineSec: 30,
    seed: 1,
    distance: 1,
    cost: 0.5,
    lateness: 0.25,
  });
  const [key, setKey] = useState(newIdempotencyKey);
  const create = useMutation({
    mutationFn: () =>
      client.post<{ id: string }>(
        '/plans',
        {
          planningDate: `${form.planningDate}T00:00:00Z`,
          deadlineMs: form.deadlineSec * 1000,
          seed: form.seed,
          weights: { distance: form.distance, cost: form.cost, lateness: form.lateness },
        },
        { idempotencyKey: key },
      ),
    onSuccess: (r) => {
      setKey(newIdempotencyKey());
      void qc.invalidateQueries({ queryKey: ['plans'] });
      navigate(`/plans/${r.id}`, { state: { returnTo: location.pathname + location.search } });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  const num = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: Number(e.target.value) });

  return (
    <>
      <h1>Planning</h1>
      <p className="page-description">
        Build a feasible plan. Compare the result. Dispatch when you are ready.
      </p>
      {hasRole('ADMIN', 'DISPATCHER') ? (
        <form className="card planning-form" onSubmit={submit}>
          <h2 style={{ marginTop: 0 }}>New plan</h2>
          <p className="muted">
            Plans every pending and reserved order for the chosen day with the available fleet.
            Orders without reserved stock are listed as unserved with a reason.
          </p>
          {user?.email.endsWith('@optiflow.test') ? (
            <div className="notice">
              Demo delivery day: <strong>December 15, 2026</strong>. Reserved orders are needed
              before planning. Approval and dispatch are separate steps.
            </div>
          ) : null}
          <div className="form-inline">
            <label>
              Delivery day (UTC)
              <input
                type="date"
                required
                value={form.planningDate}
                onChange={(e) => setForm({ ...form, planningDate: e.target.value })}
              />
            </label>
            <label>
              Time limit (s)
              <input
                type="number"
                min={1}
                max={120}
                value={form.deadlineSec}
                onChange={num('deadlineSec')}
              />
            </label>
            <label>
              Seed
              <input type="number" min={0} value={form.seed} onChange={num('seed')} />
            </label>
          </div>
          <fieldset
            className="form-inline"
            style={{ border: 'none', padding: 0, marginTop: '0.75rem' }}
          >
            <legend className="muted">
              Objective weights (after minimising unserved priority)
            </legend>
            <label>
              Distance
              <input
                type="number"
                step="0.05"
                min={0}
                value={form.distance}
                onChange={num('distance')}
              />
            </label>
            <label>
              Operating cost
              <input type="number" step="0.05" min={0} value={form.cost} onChange={num('cost')} />
            </label>
            <label>
              Soft lateness
              <input
                type="number"
                step="0.05"
                min={0}
                value={form.lateness}
                onChange={num('lateness')}
              />
            </label>
            <button className="primary" type="submit" disabled={create.isPending}>
              {create.isPending ? 'Queuing…' : 'Generate plan'}
            </button>
          </fieldset>
          {create.error ? <ErrorState error={create.error} /> : null}
        </form>
      ) : null}

      <h2>Recent plans</h2>
      <QueryState
        query={plans}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No plans yet." />}
      >
        {(d) => (
          <table className="table">
            <thead>
              <tr>
                <th>Created</th>
                <th>Status</th>
                <th>Algorithm</th>
                <th className="num">Distance</th>
                <th className="num">Unserved</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.items.map((p) => (
                <tr key={p.id}>
                  <td>{dateTime(p.createdAt)}</td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                  <td>{p.algorithm ?? '—'}</td>
                  <td className="num">{km(p.objective?.distanceM)}</td>
                  <td className="num">{p.unserved?.length ?? '—'}</td>
                  <td>
                    <Link
                      to={`/plans/${p.id}`}
                      state={{ returnTo: location.pathname + location.search }}
                    >
                      View plan →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </>
  );
}
