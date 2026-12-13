import { defineConfig } from 'tsup';

// Two entries: the worker process and the CPU thread it spawns. Workspace packages are bundled;
// npm dependencies are installed by `pnpm deploy --prod` in the Docker image.
export default defineConfig({
  entry: { main: 'src/main.ts', thread: 'src/thread.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  noExternal: [/^@optiflow\//],
});
