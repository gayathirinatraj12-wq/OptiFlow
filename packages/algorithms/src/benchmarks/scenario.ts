import { Graph } from '../graph/graph.js';
import type { PlanningDepot, PlanningInput, PlanningOrder, PlanningVehicle } from '../planning/types.js';
import { createRng } from '../structures/prng.js';
import { gridCity, type GeneratedGraph } from './generators.js';

export interface ScenarioOptions {
  seed: number;
  rows?: number;
  cols?: number;
  depots?: number;
  vehiclesPerDepot?: number;
  orders?: number;
  /** Share of orders placed on the disconnected island (unreachable). */
  islandShare?: number;
  /** Epoch seconds of the planning day's midnight UTC. */
  dayStart?: number;
  /** Width of delivery windows in seconds. */
  windowSec?: number;
  equipmentShare?: number;
}

export interface Scenario {
  graphInput: GeneratedGraph;
  input: PlanningInput;
}

/**
 * Deterministic synthetic planning scenario on a grid city: depots, a heterogeneous fleet and
 * orders with windows, priorities and occasional equipment needs. Used by tests, fixtures and
 * the demo benchmark; never presented as real-world data.
 */
export function generateScenario(opts: ScenarioOptions): Scenario {
  const rng = createRng(opts.seed);
  const rows = opts.rows ?? 20;
  const cols = opts.cols ?? 20;
  const graphInput = gridCity(rng, rows, cols, { islandNodes: 4 });
  const graph = Graph.build(graphInput.nodes, graphInput.edges);
  const gridIds = graphInput.nodes.filter((n) => n.id.startsWith('g')).map((n) => n.id);
  const islandIds = graphInput.nodes.filter((n) => n.id.startsWith('island')).map((n) => n.id);
  const dayStart = opts.dayStart ?? Date.UTC(2026, 11, 14) / 1000;

  const depots: PlanningDepot[] = Array.from({ length: opts.depots ?? 3 }, (_, i) => ({
    id: `wh${i + 1}`,
    nodeId: rng.pick(gridIds),
  }));
  const vehicles: PlanningVehicle[] = [];
  for (const d of depots) {
    for (let k = 0; k < (opts.vehiclesPerDepot ?? 4); k++) {
      const large = k % 3 === 0;
      vehicles.push({
        id: `${d.id}-v${k + 1}`,
        depotId: d.id,
        capacity: large
          ? { weightG: 1_500_000, volumeCm3: 8_000_000 }
          : { weightG: 600_000, volumeCm3: 3_000_000 },
        equipment: k % 4 === 1 ? ['REFRIGERATED'] : [],
        shiftStart: dayStart + 8 * 3600,
        shiftEnd: dayStart + 18 * 3600,
        costPerKmMinor: large ? 45 : 30,
        fixedCostMinor: large ? 5_000 : 3_000,
        available: true,
      });
    }
  }
  const windowSec = opts.windowSec ?? 4 * 3600;
  const orders: PlanningOrder[] = Array.from({ length: opts.orders ?? 60 }, (_, i) => {
    const onIsland = rng.next() < (opts.islandShare ?? 0);
    const start = dayStart + 8 * 3600 + rng.int(0, 6) * 3600;
    return {
      id: `o${i + 1}`,
      depotId: rng.pick(depots).id,
      nodeId: onIsland ? rng.pick(islandIds) : rng.pick(gridIds),
      weightG: rng.int(5, 120) * 1000,
      volumeCm3: rng.int(10, 400) * 1000,
      priority: rng.int(1, 10),
      earliest: start,
      latest: start + windowSec,
      hardWindow: true,
      serviceSec: rng.int(3, 10) * 60,
      requiredEquipment: rng.next() < (opts.equipmentShare ?? 0.1) ? ['REFRIGERATED'] : [],
      dependsOn: [],
      reserved: true,
    };
  });
  return { graphInput, input: { graph, depots, vehicles, orders } };
}
