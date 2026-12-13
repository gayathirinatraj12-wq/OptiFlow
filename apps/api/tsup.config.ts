import { defineConfig } from 'tsup';

// Bundles workspace packages (TypeScript sources) into the output; npm dependencies stay
// external and are installed by `pnpm deploy --prod` in the Docker image.
export default defineConfig({
  entry: { main: 'src/main.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  noExternal: [/^@optiflow\//],
});
