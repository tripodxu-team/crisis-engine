import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENARIOS_ROOT = path.resolve(__dirname, '../../scenarios');

/**
 * Serves the repository-level /scenarios directory directly in dev mode
 * and copies all scenario packs into dist/scenarios during production build.
 */
function scenarioPacksPlugin(): Plugin {
  return {
    name: 'crisis-scenario-packs',
    configureServer(server) {
      server.middlewares.use('/scenarios', (req, res, next) => {
        const cleanUrl = (req.url || '/').split('?')[0] || '/';
        const fullPath = path.resolve(SCENARIOS_ROOT, '.' + cleanUrl);
        if (!fullPath.startsWith(SCENARIOS_ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    closeBundle() {
      const distTarget = path.resolve(__dirname, 'dist/scenarios');
      if (fs.existsSync(SCENARIOS_ROOT)) {
        fs.cpSync(SCENARIOS_ROOT, distTarget, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), scenarioPacksPlugin()],
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
