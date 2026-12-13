import { createRng, generateScenario, type GeneratedGraph } from '@optiflow/algorithms';

/**
 * PRD §12 demo scenario: 3 warehouses, 20 vehicles, 100 orders on a ~2,000-node synthetic grid
 * city with one-way streets and a small disconnected island. Fully deterministic for a seed.
 * Synthetic data only: it must never be presented as real-world savings.
 */
export const DEMO_SEED = 2026;

export interface DemoData {
  graph: GeneratedGraph;
  warehouses: { key: string; name: string; nodeId: string; lat: number; lng: number; handlingCostMinor: number }[];
  products: { sku: string; name: string; weightG: number; volumeCm3: number }[];
  stock: { warehouseKey: string; sku: string; quantity: number }[];
  vehicles: {
    name: string;
    warehouseKey: string;
    capacity: { weightG: number; volumeCm3: number };
    equipment: string[];
    shift: { startSec: number; endSec: number };
    costPerKmMinor: number;
    fixedCostMinor: number;
  }[];
  orders: {
    externalRef: string;
    nodeId: string;
    items: { sku: string; quantity: number }[];
    earliest: string;
    latest: string;
    priority: number;
    serviceDurationSec: number;
    requiredEquipment: string[];
  }[];
}

export function buildDemoData(seed = DEMO_SEED, day = '2026-12-15'): DemoData {
  const { graphInput, input } = generateScenario({
    seed,
    rows: 45,
    cols: 45,
    depots: 3,
    vehiclesPerDepot: 7,
    orders: 100,
    islandShare: 0.02,
    equipmentShare: 0.08,
    dayStart: Date.parse(`${day}T00:00:00Z`) / 1000,
  });
  const rng = createRng(seed + 1);
  const node = new Map(graphInput.nodes.map((n) => [n.id, n]));
  const warehouses = input.depots.map((d, i) => ({
    key: d.id,
    name: ['North Hub', 'Central Depot', 'South Yard'][i] ?? `Warehouse ${i + 1}`,
    nodeId: d.nodeId,
    lat: node.get(d.nodeId)!.lat,
    lng: node.get(d.nodeId)!.lng,
    handlingCostMinor: 150 + i * 50,
  }));
  const products = [
    { sku: 'PARCEL-S', name: 'Small parcel', weightG: 2_000, volumeCm3: 8_000 },
    { sku: 'PARCEL-M', name: 'Medium parcel', weightG: 6_000, volumeCm3: 30_000 },
    { sku: 'PARCEL-L', name: 'Large parcel', weightG: 15_000, volumeCm3: 90_000 },
    { sku: 'COLD-BOX', name: 'Refrigerated box', weightG: 8_000, volumeCm3: 40_000 },
    { sku: 'PALLET', name: 'Quarter pallet', weightG: 60_000, volumeCm3: 400_000 },
  ];
  const stock = warehouses.flatMap((w) => products.map((p) => ({ warehouseKey: w.key, sku: p.sku, quantity: 400 })));
  // 20 vehicles: drop one from the last depot (7 + 7 + 6).
  const vehicles = input.vehicles.slice(0, 20).map((v, i) => ({
    name: `Van ${String(i + 1).padStart(2, '0')}`,
    warehouseKey: v.depotId,
    capacity: v.capacity,
    equipment: [...v.equipment],
    shift: { startSec: 8 * 3600, endSec: 18 * 3600 },
    costPerKmMinor: v.costPerKmMinor,
    fixedCostMinor: v.fixedCostMinor,
  }));
  const orders = input.orders.map((o, i) => {
    const cold = o.requiredEquipment.includes('REFRIGERATED');
    const sku = cold ? 'COLD-BOX' : rng.pick(['PARCEL-S', 'PARCEL-S', 'PARCEL-M', 'PARCEL-M', 'PARCEL-L']);
    return {
      externalRef: `DEMO-${String(i + 1).padStart(4, '0')}`,
      nodeId: o.nodeId,
      items: [{ sku, quantity: rng.int(1, 4) }],
      earliest: new Date(o.earliest * 1000).toISOString(),
      latest: new Date(o.latest * 1000).toISOString(),
      priority: o.priority,
      serviceDurationSec: o.serviceSec,
      requiredEquipment: [...o.requiredEquipment],
    };
  });
  return { graph: graphInput, warehouses, products, stock, vehicles, orders };
}
