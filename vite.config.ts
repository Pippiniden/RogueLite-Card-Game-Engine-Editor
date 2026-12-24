import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { PROJECT_ID_PATH, projectId } from './tools/project-id.mjs';

// lets tools/start.mjs tell this folder's dev server from another copy of the engine
const projectIdEndpoint: Plugin = {
  name: 'project-id',
  configureServer(server) {
    server.middlewares.use(PROJECT_ID_PATH, (_req, res) => { res.end(projectId); });
  },
};

// the build's id: baked into the scripts and written to version.json, so an old page kept by the browser
// notices the site was updated (old scripts reading new pack data silently drop new effects)
const buildId = Date.now().toString(36);
const versionFile: Plugin = {
  name: 'version-file',
  apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) }); },
};

// the pack files and their fingerprints: public/sw.js keeps a copy of each file on the device and
// downloads it again only when its fingerprint changes (a publish gives every file a new date, changed or not)
const packFiles: Plugin = {
  name: 'pack-files',
  apply: 'build',
  generateBundle() {
    const dir = fileURLToPath(new URL('./public/packs/', import.meta.url));
    const list: Record<string, string> = {};
    for (const f of (readdirSync(dir, { recursive: true }) as string[]).sort()) {
      if (statSync(dir + f).isFile()) list[f.replaceAll('\\', '/')] = createHash('sha1').update(readFileSync(dir + f)).digest('hex').slice(0, 16);
    }
    this.emitFile({ type: 'asset', fileName: 'pack-files.json', source: JSON.stringify(list) });
  },
};

// base './' so the build works under any GitHub Pages sub-path (https://<user>.github.io/<repo>/)
// two pages: index.html (the game) and editor.html (the editor)
export default defineConfig({
  base: './',
  plugins: [projectIdEndpoint, versionFile, packFiles],
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: { input: { game: 'index.html', editor: 'editor.html' } },
  },
});
