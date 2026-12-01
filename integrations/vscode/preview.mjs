const { name } = document.body.dataset;
const locale = document.documentElement.lang;
const chinese = locale.startsWith('zh');
const state = document.querySelector('#state');
const status = document.querySelector('#status');
const target = document.querySelector('#preview');
const retry = document.querySelector('#retry');
const vscode = acquireVsCodeApi();

let requestId = 0;
let timer;
let viewer;

function open() {
  requestId++;
  clearTimeout(timer);
  viewer?.destroy();
  viewer = undefined;
  target.hidden = true;
  state.classList.remove('is-slow');
  state.hidden = false;
  retry.hidden = true;
  status.textContent = chinese ? '正在打开文件…' : 'Opening file…';
  timer = setTimeout(() => {
    state.classList.toggle('is-slow', !target.hidden);
    state.hidden = false;
    status.textContent = chinese ? '打开时间较长，可以等待或重试。' : 'Opening is taking longer than expected. You can wait or retry.';
    retry.hidden = false;
  }, 20000);
  vscode.postMessage({ type: 'open', requestId });
}

function showError(message) {
  clearTimeout(timer);
  target.hidden = true;
  state.classList.remove('is-slow');
  state.hidden = false;
  status.textContent = `${chinese ? '预览失败' : 'Preview failed'} — ${message}`;
  retry.hidden = false;
}

window.addEventListener('message', async ({ data }) => {
  if (data?.requestId !== requestId) return;
  if (typeof data.error === 'string') {
    showError(data.error);
    return;
  }
  if (!(data.bytes instanceof ArrayBuffer)) return;

  try {
    const { createPreview } = await import('./filens.js');
    if (data.requestId !== requestId) return;
    if (!state.hidden && !retry.hidden) state.classList.add('is-slow');
    else state.hidden = true;
    target.hidden = false;
    viewer = createPreview(target, {
      src: new File([data.bytes], name),
      name,
      locale,
      toolbar: false,
      onRendered() {
        clearTimeout(timer);
        state.hidden = true;
      },
      onError: error => showError(error.message)
    });
  } catch (error) {
    if (data.requestId === requestId) showError(error.message);
  }
});
window.addEventListener('keydown', event => {
  if (target.hidden || event.code !== 'KeyF' || event.ctrlKey || event.metaKey || event.altKey
    || event.repeat || event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  vscode.postMessage('toggleFullscreen');
});
window.addEventListener('pagehide', () => {
  requestId++;
  clearTimeout(timer);
  viewer?.destroy();
});
retry.addEventListener('click', open);
open();
