// 開発サーバーをまとめて起動する：必要なら npm install → サーバー起動 → ブラウザで開く
//   node tools/start.mjs           ゲームを開く
//   node tools/start.mjs editor    エディターを開く
// すでにサーバーが動いていれば、新しく立てずにブラウザだけ開く。
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROJECT_ID_PATH, projectId } from './project-id.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const page = process.argv[2] === 'editor' ? 'editor.html' : '';
const FIRST_PORT = 5173;
const stampFile = 'node_modules/.start-stamp';

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

// package.json か package-lock.json が前回の起動から変わったか（git pull の後など）
function depsHash() {
  const hash = createHash('sha1');
  for (const file of ['package.json', 'package-lock.json']) {
    if (existsSync(file)) hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}

function installIfNeeded() {
  const upToDate = existsSync('node_modules/vite') && existsSync(stampFile)
    && readFileSync(stampFile, 'utf8') === depsHash();
  if (upToDate) return;
  console.log('必要なパッケージをインストールします（npm install）…\n');
  // Windows の npm は .cmd なのでシェル経由で呼ぶ
  const result = spawnSync('npm install --no-save', { stdio: 'inherit', shell: true });
  if (result.status !== 0) fail('npm install に失敗しました。上のメッセージを確認してください。');
  writeFileSync(stampFile, depsHash());
}

// このフォルダのサーバーがもう動いていれば、その URL を返す
async function findRunningServer() {
  const found = await Promise.all([0, 1, 2, 3, 4].map(async (offset) => {
    const base = `http://localhost:${FIRST_PORT + offset}/`;
    try {
      const response = await fetch(new URL(PROJECT_ID_PATH, base), { signal: AbortSignal.timeout(1000) });
      return await response.text() === projectId ? base : null;
    } catch {
      return null;
    }
  }));
  return found.find(Boolean);
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]]
    : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true })
    .on('error', () => console.log(`ブラウザで開いてください: ${url}`))
    .unref();
}

if (Number(process.versions.node.split('.')[0]) < 22) {
  fail(`Node.js 22 以上が必要です（今は ${process.versions.node}）。https://nodejs.org/`);
}

const running = await findRunningServer();
if (running) {
  console.log(`サーバーはもう動いています: ${running}${page}`);
  openBrowser(running + page);
} else {
  installIfNeeded();
  const { createServer } = await import('vite');
  // host: true は npm run dev の --host と同じ（同じ Wi-Fi のスマホから開ける）
  const server = await createServer({ server: { host: true, port: FIRST_PORT } });
  await server.listen();
  server.printUrls();
  console.log('\nこのウィンドウを閉じるとサーバーが止まります。');
  openBrowser(new URL(page, server.resolvedUrls.local[0]).href);
}
