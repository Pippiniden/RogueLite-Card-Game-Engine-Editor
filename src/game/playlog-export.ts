import type { App } from './app.ts';
import { seedText } from './widgets.ts';

/* ===== Hidden export of the play log: tap the portrait on the result screen 7 times in a row.
   Everything stays on the device until the player saves, copies or shares the file. ===== */

const TAPS = 7, GAP = 700;

export function installLogTap(el: HTMLElement, app: App) {
  let n = 0, last = 0;
  el.addEventListener('click', () => {
    const now = performance.now();
    n = now - last < GAP ? n + 1 : 1; last = now;
    if (n >= TAPS) { n = 0; showExport(app); }
  });
}

export function showExport(app: App) {
  document.querySelector('.playlog-box')?.remove();
  const data = app.playlog.export(app.run);
  const box = document.createElement('div');
  box.className = 'playlog-box';
  box.innerHTML = '<b>プレイ記録</b><p></p><div class="playlog-row"></div>';
  document.body.appendChild(box);
  const msg = box.querySelector('p')!, row = box.querySelector('.playlog-row')!;
  const btn = (label: string, on: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', on); row.appendChild(b); };
  if (data) {
    const json = JSON.stringify(data);
    const name = `playlog-${data.char}-A${data.asc}-${seedText(data.seed)}-${data.end?.phase ?? 'run'}.json`;
    const fights = data.entries.filter(e => e.t === 'battle');
    const inputs = fights.reduce((s, b) => s + b.log.filter(x => x.k !== 'turn').length, 0);
    const partial = data.entries.some(e => e.t === 'resume' && e.partial);
    msg.textContent = `戦闘 ${fights.length} 回・操作 ${inputs} 回（約${Math.ceil(json.length / 1024)}KB）${partial ? '。途中からの記録です' : ''}`;
    const file = () => new File([json], name, { type: 'application/json' });
    btn('ファイルに保存', () => {
      const a = document.createElement('a'), url = URL.createObjectURL(file());
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      msg.textContent = `${name} を保存しました`;
    });
    btn('コピー', () => {
      const failed = () => { msg.textContent = 'コピーできませんでした。「ファイルに保存」を使ってください'; };
      if (!navigator.clipboard) failed();
      else navigator.clipboard.writeText(json).then(() => { msg.textContent = 'コピーしました'; }, failed);
    });
    if (navigator.canShare?.({ files: [file()] })) btn('共有', () => { navigator.share({ files: [file()] }).catch(() => { /* cancelled */ }); });
  } else msg.textContent = 'このランの記録はありません';
  btn('閉じる', () => box.remove());
}
