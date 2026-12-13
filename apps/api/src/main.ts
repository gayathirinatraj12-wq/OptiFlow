import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { connectMongo, disconnectMongo } from './db/connection.js';
import { createLogger } from './logger.js';
import { createServices } from './services/container.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  await connectMongo(config.MONGO_URI);
  const services = createServices(config);
  const app = createApp({ services, logger });
  const server = createServer(app);
  server.listen(config.API_PORT, () => logger.info({ port: config.API_PORT }, 'API listening'));

  // Graceful shutdown: stop accepting connections, drain, then close the database.
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    server.close(async () => {
      await disconnectMongo();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal startup error', err);
  process.exit(1);
});
