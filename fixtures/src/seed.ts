/**
 * Loads the deterministic demo dataset (PRD §12) into MongoDB.
 *
 *   pnpm seed            # seeds the OptiFlow sample organization if it does not exist yet
 *   pnpm seed -- --reset # drops the configured database first (refused in production)
 *
 * Reads MONGO_URI (default: local replica set). Demo users share DEMO_PASSWORD.
 */
import {
  createServices,
  loadConfig,
  connectMongo,
  disconnectMongo,
  Tenant,
  User,
  type Actor,
} from '@optiflow/api';
import mongoose from 'mongoose';
import { buildDemoData, DEMO_SEED } from './demo-data.js';

const TENANT_SLUG = 'optiflow';
const DEMO_DAY = process.env.DEMO_DAY ?? '2026-12-15';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'optiflow-interview-password';

async function renameExistingTenant(passwordHash: string) {
  const previousTenant = await Tenant.findOne({ slug: 'demo' }).lean();
  if (!previousTenant) return;

  if (await Tenant.exists({ slug: TENANT_SLUG })) {
    throw new Error('Both "demo" and "optiflow" organizations exist; resolve the duplicate before seeding.');
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const users = await User.find({
        tenantId: previousTenant._id,
        email: /@demo\.optiflow\.test$/,
      }).session(session);
      const names: Record<string, string> = {
        admin: 'Alex Admin',
        dispatcher: 'Dana',
        'warehouse-operator': 'Omar Operator',
        analyst: 'Ana Analyst',
      };
      for (const user of users) {
        const account = user.email.slice(0, user.email.indexOf('@'));
        await User.updateOne(
          { _id: user._id, tenantId: previousTenant._id },
          {
            $set: {
              email: user.email.replace(/@demo\.optiflow\.test$/, '@optiflow.test'),
              passwordHash,
              ...(names[account] ? { name: names[account] } : {}),
            },
          },
          { session },
        );
      }
      await Tenant.updateOne(
        { _id: previousTenant._id, slug: 'demo' },
        { $set: { slug: TENANT_SLUG, name: 'OptiFlow' } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  console.log('Renamed the existing organization and sample accounts without clearing its data.');
}

async function main() {
  const config = loadConfig({
    JWT_ACCESS_SECRET: 'seed-script-does-not-issue-tokens-000000',
    ...process.env,
    LOG_LEVEL: 'silent',
  });
  // Demo users share a published default password: never seed a production database.
  if (config.NODE_ENV === 'production') throw new Error('Refusing to seed demo data with NODE_ENV=production');
  await connectMongo(config.MONGO_URI);
  if (process.argv.includes('--reset')) {
    console.log(`Dropping database "${mongoose.connection.name}"…`);
    await mongoose.connection.dropDatabase();
    await connectMongo(config.MONGO_URI); // recreate indexes
  }
  const services = createServices(config);
  await renameExistingTenant(await services.auth.hashPassword(PASSWORD));

  if (await Tenant.exists({ slug: TENANT_SLUG })) {
    console.log(`Organization "${TENANT_SLUG}" already exists.`);
    return;
  }

  const data = buildDemoData(DEMO_SEED, DEMO_DAY);
  const { tenantId, adminId } = await services.auth.bootstrapTenant(TENANT_SLUG, 'OptiFlow', {
    email: 'admin@optiflow.test',
    name: 'Alex Admin',
    password: PASSWORD,
  });
  const actor: Actor = { tenantId, userId: adminId, role: 'ADMIN' };

  for (const [role, name] of [
    ['DISPATCHER', 'Dana'],
    ['WAREHOUSE_OPERATOR', 'Omar Operator'],
    ['ANALYST', 'Ana Analyst'],
  ] as const) {
    await services.auth.createUser(actor, {
      email: `${role.toLowerCase().replace('_', '-')}@optiflow.test`,
      name,
      role,
      password: PASSWORD,
      active: true,
    });
  }

  console.log(`Importing road graph (${data.graph.nodes.length} nodes, ${data.graph.edges.length} edges)…`);
  await services.graphs.importGraph(actor, {
    name: 'Demo city (synthetic)',
    nodes: data.graph.nodes,
    edges: data.graph.edges.map((e) => ({
      ...e,
      restrictions: [...(e.restrictions ?? [])],
      disabled: e.disabled ?? false,
      bidirectional: false,
    })),
  });

  const warehouseIds = new Map<string, string>();
  for (const w of data.warehouses) {
    const created = await services.masterData.createWarehouse(actor, {
      name: w.name,
      nodeId: w.nodeId,
      location: { lat: w.lat, lng: w.lng },
      hours: { startSec: 6 * 3600, endSec: 22 * 3600 },
      serviceMaxTravelSec: 3 * 3600,
      handlingCostMinor: w.handlingCostMinor,
    });
    warehouseIds.set(w.key, created.id);
  }
  for (const p of data.products) await services.masterData.createProduct(actor, p);
  for (const s of data.stock) {
    await services.inventory.adjust(actor, {
      warehouseId: warehouseIds.get(s.warehouseKey)!,
      sku: s.sku,
      delta: s.quantity,
      reason: 'RECEIPT',
    });
  }

  console.log('Creating 20 drivers and vehicles…');
  for (const [i, v] of data.vehicles.entries()) {
    const driver = await services.auth.createUser(actor, {
      email: `driver${String(i + 1).padStart(2, '0')}@optiflow.test`,
      name: `Driver ${i + 1}`,
      role: 'DRIVER',
      password: PASSWORD,
      active: true,
    });
    await services.masterData.createVehicle(actor, {
      name: v.name,
      depotWarehouseId: warehouseIds.get(v.warehouseKey)!,
      driverId: driver.id,
      capacity: v.capacity,
      equipment: v.equipment,
      shift: v.shift,
      costPerKmMinor: v.costPerKmMinor,
      fixedCostMinor: v.fixedCostMinor,
      status: 'AVAILABLE',
    });
  }

  console.log('Creating and reserving 100 orders…');
  let reserved = 0;
  const failures: string[] = [];
  for (const o of data.orders) {
    const { order } = await services.orders.create(actor, {
      externalRef: o.externalRef,
      destination: { nodeId: o.nodeId },
      items: o.items,
      window: { earliest: new Date(o.earliest), latest: new Date(o.latest), hard: true },
      priority: o.priority,
      serviceDurationSec: o.serviceDurationSec,
      requiredEquipment: o.requiredEquipment,
      dependsOn: [],
      draft: false,
    });
    try {
      // Long TTL so the demo data stays plannable for a day.
      await services.inventory.reserveOrder(actor, order.id, { ttlSec: 86_400 });
      reserved++;
    } catch (e) {
      failures.push(`${o.externalRef}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  console.log(`\nSeeded organization "${TENANT_SLUG}" for delivery day ${DEMO_DAY} (seed ${DEMO_SEED}).`);
  console.log(`  ${reserved}/100 orders reserved; ${failures.length} left PENDING (they appear as unserved with a reason):`);
  for (const f of failures) console.log(`    - ${f}`);
  console.log('\nSign in with organization "optiflow" and password from DEMO_PASSWORD (default shown in README):');
  console.log('  admin@optiflow.test, dispatcher@optiflow.test, warehouse-operator@optiflow.test,');
  console.log('  analyst@optiflow.test, driver01…driver20@optiflow.test');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => disconnectMongo());
