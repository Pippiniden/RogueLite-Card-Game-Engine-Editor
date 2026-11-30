import { defineConfig, type Plugin } from 'vite';
import { PROJECT_ID_PATH, projectId } from './tools/project-id.mjs';

// lets tools/start.mjs tell this folder's dev server from another copy of the engine
const projectIdEndpoint: Plugin = {
  name: 'project-id',
  configureServer(server) {
    server.middlewares.use(PROJECT_ID_PATH, (_req, res) => { res.end(projectId); });
  },
};

// base './' so the build works under any GitHub Pages sub-path (https://<user>.github.io/<repo>/)
// two pages: index.html (the game) and editor.html (the editor)
export default defineConfig({
  base: './',
  plugins: [projectIdEndpoint],
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: { input: { game: 'index.html', editor: 'editor.html' } },
  },
});
