import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';

const here = import.meta.dirname;

/** While developing, the scene studio can write its tuning straight back into the repo. */
function saveTune(): Plugin {
  return {
    name: 'save-scene-tune',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__save-tune', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', async () => {
          try {
            const tune = JSON.parse(body);
            if (!tune.camera || !tune.layers || !tune.pieces) throw new Error('not a tune file');
            await writeFile(resolve(here, 'src/scene/scene.tune.json'), JSON.stringify(tune, null, 1) + '\n');
            res.statusCode = 204;
          } catch (err) {
            res.statusCode = 400;
            res.write(String(err));
          }
          res.end();
        });
      });
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  // GitHub Pages serves the site from /<repo>/; override with BASE=/ for a custom domain
  base: command === 'build' || isPreview ? (process.env.BASE ?? '/andreaschristmascard/') : '/',
  plugins: [saveTune()],
  build: {
    target: 'es2021',
    rollupOptions: {
      input: {
        card: resolve(here, 'index.html'),
        make: resolve(here, 'make/index.html'),
        studio: resolve(here, 'studio/index.html'),
        lab: resolve(here, 'lab/index.html'),
      },
    },
  },
}));
