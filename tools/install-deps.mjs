// 依存パッケージが古ければ npm install する（カレントディレクトリはプロジェクトの直下）
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const stampFile = 'node_modules/.start-stamp';

// package.json か package-lock.json が前回のインストールから変わったか（git pull の後など）
function depsHash() {
  const hash = createHash('sha1');
  for (const file of ['package.json', 'package-lock.json']) {
    if (existsSync(file)) hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}

/** 失敗したら false */
export function installIfNeeded() {
  const upToDate = existsSync('node_modules/vite') && existsSync(stampFile)
    && readFileSync(stampFile, 'utf8') === depsHash();
  if (upToDate) return true;
  console.log('必要なパッケージをインストールします（npm install）…\n');
  // Windows の npm は .cmd なのでシェル経由で呼ぶ
  const result = spawnSync('npm install --no-save', { stdio: 'inherit', shell: true });
  if (result.status !== 0) return false;
  writeFileSync(stampFile, depsHash());
  return true;
}
