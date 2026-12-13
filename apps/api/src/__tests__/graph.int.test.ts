import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, createHarness, lineGraph, type Harness } from '../test/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ config: { MAX_GRAPH_NODES: '50' } });
});
afterAll(async () => h?.close());
const a = () => auth(h.adminToken);

describe('graph import and routing (FR-05, FR-06)', () => {
  it('rejects dangling edges and negative weights with every issue listed', async () => {
    const res = await request(h.app)
      .post('/api/v1/graphs/import')
      .set(a())
      .send({
        nodes: [{ id: 'A', lat: 0, lng: 0 }],
        edges: [{ from: 'A', to: 'Z', distanceM: 5, travelSec: 1 }],
      })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details[0].code).toBe('DANGLING_EDGE');
    await request(h.app)
      .post('/api/v1/graphs/import')
      .set(a())
      .send({ nodes: [{ id: 'A', lat: 0, lng: 0 }], edges: [{ from: 'A', to: 'A', distanceM: -1, travelSec: 1 }] })
      .expect(400);
  });

  it('enforces configured graph size caps', async () => {
    const nodes = Array.from({ length: 51 }, (_, i) => ({ id: `n${i}`, lat: 0, lng: i * 0.001 }));
    const res = await request(h.app).post('/api/v1/graphs/import').set(a()).send({ nodes, edges: [] }).expect(400);
    expect(res.body.code).toBe('LIMIT_EXCEEDED');
  });

  it('versions imports and answers shortest-route queries with caching', async () => {
    const v1 = await request(h.app).post('/api/v1/graphs/import').set(a()).send(lineGraph).expect(201);
    expect(v1.body).toMatchObject({ version: 1, nodeCount: 4, edgeCount: 4, active: true });
    const route = await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ from: 'A', to: 'C' }).expect(200);
    expect(route.body).toMatchObject({ status: 'FOUND', nodes: ['A', 'B', 'C'], distanceM: 2400, durationSec: 240, cached: false });
    const again = await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ from: 'A', to: 'C' }).expect(200);
    expect(again.body.cached).toBe(true);
    const astar = await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ from: 'A', to: 'C', algorithm: 'astar' }).expect(200);
    expect(astar.body.distanceM).toBe(2400);
    const none = await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ from: 'A', to: 'I' }).expect(200);
    expect(none.body).toMatchObject({ status: 'UNREACHABLE', nodes: [], distanceM: null });
    await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ from: 'A', to: 'NOPE' }).expect(404);
  });

  it('closing an edge creates a new version and routes stop using it (AC-07)', async () => {
    const v2 = await request(h.app).post('/api/v1/graphs/edges/status').set(a()).send({ from: 'B', to: 'C', disabled: true }).expect(201);
    expect(v2.body.version).toBe(2);
    const route = await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ from: 'A', to: 'C' }).expect(200);
    expect(route.body).toMatchObject({ status: 'UNREACHABLE', graphVersion: 2, cached: false });
    const list = await request(h.app).get('/api/v1/graphs').set(a()).expect(200);
    expect(list.body.map((g: { version: number; active: boolean }) => [g.version, g.active])).toEqual([
      [2, true],
      [1, false],
    ]);
    // The old version is retained and still answerable for plans that reference it.
    const old = await request(h.app).post('/api/v1/routes/shortest').set(a()).send({ graphId: list.body[1].id, from: 'A', to: 'C' }).expect(200);
    expect(old.body.status).toBe('FOUND');
  });
});
