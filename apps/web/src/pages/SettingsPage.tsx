import { ALL_ROLES } from '@optiflow/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Page, UserRecord } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Empty, ErrorState, QueryState } from '../components/states';

/** User administration (admins only). */
export default function SettingsPage() {
  const { client, user: me } = useAuth();
  const qc = useQueryClient();
  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => client.get<Page<UserRecord>>('/users?limit=100'),
  });
  const [form, setForm] = useState({ name: '', email: '', role: 'DISPATCHER', password: '' });
  const create = useMutation({
    mutationFn: () => client.post('/users', form),
    onSuccess: () => {
      setForm({ name: '', email: '', role: 'DISPATCHER', password: '' });
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
  const toggle = useMutation({
    mutationFn: (u: UserRecord) =>
      client.patch(`/users/${u.id}`, { version: u.version, active: !u.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <>
      <h1>Users</h1>
      <p className="page-description">Manage workspace accounts, roles, and access</p>
      <QueryState
        query={users}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No users." />}
      >
        {(d) => (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.items.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>{u.role}</td>
                  <td>{u.active ? 'Active' : 'Inactive'}</td>
                  <td>
                    {u.id !== me?.id ? (
                      <button type="button" onClick={() => toggle.mutate(u)}>
                        {u.active ? 'Deactivate' : 'Activate'}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
      {toggle.error ? <ErrorState error={toggle.error} /> : null}
      <h2>Add a user</h2>
      <form className="form card" onSubmit={submit}>
        <label>
          Name
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          Email
          <input
            type="email"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          Role
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {ALL_ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Initial password (12+ characters)
          <input
            type="password"
            minLength={12}
            required
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            autoComplete="new-password"
          />
        </label>
        <button className="primary" type="submit" disabled={create.isPending}>
          Create user
        </button>
      </form>
      {create.error ? <ErrorState error={create.error} /> : null}
    </>
  );
}
