/* 公開サイトで、パックのファイル（packs/ 以下）を端末に控える。取り直すのは中身が変わったファイルだけ。
   中身の一覧 pack-files.json はビルドが作る（vite.config.ts）。一覧が読めない時や載っていないファイルは、今までどおり取りに行く。
   ページとプログラムは控えないので、サイトの更新はすぐ反映される。 */
const scope = self.registration.scope;
const CACHE = `packs:${scope}`; // 同じドメインの別のサイトと混ざらないようにする
const PACKS = new URL('packs/', scope).href;
const LIST = new URL('pack-files.json', scope).href;
let list; // ファイル名 → 中身の指紋

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

async function loadList() {
  const cache = await caches.open(CACHE);
  let res;
  try { res = await fetch(LIST, { cache: 'no-cache' }); } catch { /* 通信できない */ }
  if (!res?.ok) return (await cache.match(LIST))?.json() ?? {};
  await cache.put(LIST, res.clone()).catch(() => {});
  const now = await res.json();
  // 消えたファイルと、古い中身の控えを捨てる
  for (const req of await cache.keys()) {
    if (req.url === LIST) continue;
    const [url, hash] = req.url.split('?h=');
    if (now[decodeURIComponent(url.slice(PACKS.length))] !== hash) await cache.delete(req);
  }
  return now;
}

async function fingerprint(buf) {
  const d = await crypto.subtle.digest('SHA-1', buf);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

async function kept(req, url) {
  const hash = (await (list ??= loadList().catch(() => ({}))))[decodeURIComponent(url.slice(PACKS.length))];
  if (!hash) return fetch(req);
  const cache = await caches.open(CACHE);
  const key = `${url}?h=${hash}`;
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(url, { cache: 'no-cache' });
  // 公開の途中などで一覧と中身が食い違う時は、控えない
  if (res.status === 200 && await fingerprint(await res.clone().arrayBuffer()) === hash) await cache.put(key, res.clone()).catch(() => {});
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.mode === 'navigate') { list = undefined; return; } // ページを開くたびに一覧を読み直す
  const url = req.url.split(/[?#]/)[0];
  if (req.method !== 'GET' || req.headers.has('range') || !url.startsWith(PACKS)) return;
  e.respondWith(kept(req, url).catch(() => fetch(req)));
});
