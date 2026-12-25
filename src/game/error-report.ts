/* ===== On-screen error report: phones have no console, so unexpected errors are shown in a box
   the player can read (and copy) instead of the game silently stopping. ===== */

let box: HTMLElement | null = null;
const seen = new Set<string>();

function text(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}\n${err.stack ?? ''}`;
  try { return typeof err === 'string' ? err : JSON.stringify(err); } catch { return String(err); }
}

/** show an error in a dismissible box (the same error is shown only once) */
export function reportError(err: unknown, where = '') {
  console.error(where, err);
  const body = `${where ? `[${where}] ` : ''}${text(err)}`.trim();
  if (seen.has(body)) return;
  seen.add(body);
  if (!box) {
    box = document.createElement('div');
    box.className = 'error-report';
    box.innerHTML = `<b>エラーが起きました</b><p>この内容を開発者に送ってください。「閉じる」でゲームを続けられます。</p><pre></pre><div class="error-report-row"><button type="button" data-k="copy">コピー</button><button type="button" data-k="close">閉じる</button></div>`;
    box.querySelector('[data-k="close"]')!.addEventListener('click', () => { box?.remove(); box = null; });
    box.querySelector('[data-k="copy"]')!.addEventListener('click', ev => {
      const t = box?.querySelector('pre')?.textContent ?? '';
      const b = ev.currentTarget as HTMLButtonElement;
      navigator.clipboard?.writeText(t).then(() => { b.textContent = 'コピーしました'; }, () => { b.textContent = '長押しで選択してください'; });
    });
    document.body.appendChild(box);
  }
  const pre = box.querySelector('pre')!;
  pre.textContent = (pre.textContent ? pre.textContent + '\n\n' : '') + body;
}

/** catch errors nobody else handled */
export function installErrorReporter() {
  window.addEventListener('error', ev => reportError(ev.error ?? ev.message, 'error'));
  window.addEventListener('unhandledrejection', ev => reportError(ev.reason, 'promise'));
}
