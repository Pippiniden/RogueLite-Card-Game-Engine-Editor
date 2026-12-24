// 開発サーバーをまとめて起動する：必要なら npm install → サーバー起動 → ブラウザで開く
//   node tools/start.mjs           ゲームを開く
//   node tools/start.mjs editor    エディターを開く
//   node tools/start.mjs cards     開発者用のカード一覧を開く
// すでにサーバーが動いていれば、新しく立てずにブラウザだけ開く。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installIfNeeded } from './install-deps.mjs';
import { PROJECT_ID_PATH, projectId } from './project-id.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const page = { editor: 'editor.html', cards: 'cards.html' }[process.argv[2]] ?? '';
const FIRST_PORT = 5173;

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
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
  if (!installIfNeeded()) fail('npm install に失敗しました。上のメッセージを確認してください。');
  const { createServer } = await import('vite');
  // host: true は npm run dev の --host と同じ（同じ Wi-Fi のスマホから開ける）
  const server = await createServer({ server: { host: true, port: FIRST_PORT } });
  await server.listen();
  server.printUrls();
  console.log('\nこのウィンドウを閉じるとサーバーが止まります。');
  openBrowser(new URL(page, server.resolvedUrls.local[0]).href);
}
