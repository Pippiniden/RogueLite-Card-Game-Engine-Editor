// ゲームのリポジトリに、エンジン（リモート upstream の main）の更新を取り込む：
//   取得 → マージ → 必要なら npm install → テスト・チェック・ビルド
// push はしない（push すると公開されるので、確認してから手で行う）。
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installIfNeeded } from './install-deps.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const SOURCE = 'upstream/main';

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

// 出力を文字列で受け取る。quotepath=off は日本語のファイル名をそのまま出すため
function git(...args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { encoding: 'utf8' });
  if (result.error) fail('git を実行できません。Git をインストールしてください。');
  return { ok: result.status === 0, text: result.stdout.trim() };
}
const gitShow = (...args) => spawnSync('git', args, { stdio: 'inherit' }).status === 0;

if (!git('remote', 'get-url', 'upstream').ok) {
  fail(`リモート upstream がありません。これはゲームのリポジトリで使うツールです（エンジン本体では不要）。
ゲームのリポジトリなら、一度だけ次を実行してください:
  git remote add upstream <エンジンのリポジトリの URL>`);
}
if (git('rev-parse', '-q', '--verify', 'MERGE_HEAD').ok) {
  fail('前のマージが終わっていません。衝突を直して git commit するか、git merge --abort で取り消してください。');
}
const changed = git('status', '--porcelain', '--untracked-files=no').text;
if (changed) fail(`コミットしていない変更があります。先にコミットしてください:\n${changed}`);

console.log('エンジンの更新を確認します…');
if (!gitShow('fetch', 'upstream')) fail('取得に失敗しました。上のメッセージを確認してください。');

const incoming = git('log', '--oneline', '--no-decorate', `HEAD..${SOURCE}`);
if (!incoming.ok) fail(`${SOURCE} が見つかりません。`);
if (!incoming.text) {
  console.log('新しい更新はありません。');
  process.exit(0);
}
const branch = git('branch', '--show-current').text;
console.log(`\n${branch || '現在の HEAD'} に取り込む更新:\n${incoming.text}\n`);

const before = git('rev-parse', '--short', 'HEAD').text;
if (!gitShow('merge', '--no-edit', SOURCE)) {
  const conflicts = git('diff', '--name-only', '--diff-filter=U').text;
  if (!conflicts) fail('マージできませんでした。上のメッセージを確認してください。');
  fail(`次のファイルが衝突しました:\n${conflicts}

直す場合: ファイルを編集して git add し、git commit
やめる場合: git merge --abort`);
}

console.log('\nテスト・データのチェック・ビルドを行います…');
const passed = installIfNeeded() && ['npm test', 'npm run check', 'npm run build']
  .every(command => spawnSync(command, { stdio: 'inherit', shell: true }).status === 0);
if (!passed) {
  fail(`取り込みはできましたが、確認に失敗しました。push する前に直してください。
取り込み前に戻す場合: git reset --hard ${before}`);
}
console.log('\n取り込みが完了し、確認もすべて通りました。公開するには git push を実行してください。');
