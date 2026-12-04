// =============================================================
// ui.js — 토스트 알림, 모달 창, 확인 창, 메뉴, 아이콘 등 공통 화면 요소
// =============================================================
import { esc } from './utils.js';
import { cachedImageURL } from './store.js';
import { sfx } from './audio.js';

// ---------- 아이콘 (선 아이콘, 24x24) ----------
const P = {
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2Z"/><path d="M4 19V5M8 7h7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  back: '<path d="M15 18 9 12l6-6"/>',
  left: '<path d="M15 18 9 12l6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M5 21h14"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10a6 6 0 0 1-6 6H8"/>',
  play: '<path d="M7 4v16l13-8Z"/>',
  forward: '<path d="m13 17 5-5-5-5M6 17l5-5-5-5"/>',
  wand: '<path d="m15 4 5 5L9 20l-5-5Z"/><path d="M13 6l5 5M5 3v3M3.5 4.5h3M19 15v3M17.5 16.5h3"/>',
  brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3Z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3 3h0a3 3 0 0 1-3-3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  moon: '<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M16 7l3 3M14 9l2 2"/>',
  pin: '<path d="M12 17v5M5 17h14l-2-4V5H7v8Z"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  cloud: '<path d="M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 1 0 6 17.7"/><path d="M6 19h11.5"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  palette: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/><circle cx="16" cy="10" r="1.2"/><path d="M12 21a2.5 2.5 0 0 1 0-5h2a3 3 0 0 0 3-3"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/>',
  user_wand: '<circle cx="10" cy="8" r="4"/><path d="M2 21a8 8 0 0 1 12-6.9M17 14l4 4M19 13v2M18 14h2"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8Z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2Z"/><path d="M9 4v14M15 6v14"/>',
  sword: '<path d="M14.5 3H21v6.5L10 20.5 3.5 14Z"/><path d="m3 21 3-3M5 15l4 4"/>',
  heart: '<path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9Z"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M12 7v10M9.5 9.5h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4"/>',
  bag: '<path d="M5 8h14l-1 13H6Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  flame: '<path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-3 3-5 5-5 8a7 7 0 0 0 7 7Z"/>',
  gift: '<rect x="3" y="8" width="18" height="5"/><path d="M5 13v8h14v-8M12 8v13M12 8S10 3 7.5 4 9 8 12 8Zm0 0s2-5 4.5-4S15 8 12 8Z"/>',
  scroll: '<path d="M6 3h11a2 2 0 0 1 2 2v12"/><path d="M8 21h10a2 2 0 0 0 2-2v-2H10v2a2 2 0 0 1-4 0V5a2 2 0 0 0-4 0v2h4"/>',
  graph: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="7" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8 7.5 16 7M7 8l4 8M17 9l-4 7"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/>',
};

export function icon(name, size = 20) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

// ---------- 아바타 ----------
export function avatarHTML(imageId, name = '', size = 40, cls = '') {
  const url = cachedImageURL(imageId);
  const initial = esc((name || '?').trim().charAt(0).toUpperCase() || '?');
  const hue = [...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  if (url) return `<img class="avatar ${cls}" src="${url}" alt="" style="width:${size}px;height:${size}px">`;
  return `<span class="avatar avatar-fallback ${cls}" style="width:${size}px;height:${size}px;--h:${hue};font-size:${Math.round(size * 0.42)}px">${initial}</span>`;
}

// ---------- 토스트 ----------
export function toast(message, type = 'info', ms = 3200) {
  let wrap = document.getElementById('toasts');
  if (!wrap) { wrap = document.createElement('div'); wrap.id = 'toasts'; document.body.appendChild(wrap); }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  if (type === 'error') sfx('error');
  el.setAttribute('role', 'status');
  el.textContent = message;
  wrap.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, ms);
}

// ---------- 모달 ----------
/**
 * 모달 창 열기.
 * @param {object} o { title, body(HTML), actions:[{label, value, kind}], wide, onMount(el, close) }
 * @returns Promise<value> — 누른 버튼의 value (닫으면 null)
 */
export function modal({ title = '', body = '', actions = [], wide = false, onMount = null, dismissible = true }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `
      <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head"><h3>${esc(title)}</h3>${dismissible ? `<button class="icon-btn" data-close aria-label="닫기">${icon('x')}</button>` : ''}</div>
        <div class="modal-body">${body}</div>
        ${actions.length ? `<div class="modal-actions">${actions.map((a, i) => `<button class="btn ${a.kind || ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}
      </div>`;
    document.body.appendChild(back);
    requestAnimationFrame(() => back.classList.add('show'));
    sfx('open');
    let done = false;
    const close = (val = null) => {
      if (done) return; done = true;
      back.classList.remove('show');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => back.remove(), 200);
      resolve(val);
    };
    const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(null); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back && dismissible) close(null); });
    back.querySelector('[data-close]')?.addEventListener('click', () => close(null));
    back.querySelectorAll('.modal-actions [data-i]').forEach((b) => b.addEventListener('click', async () => {
      const a = actions[+b.dataset.i];
      if (a.onClick) { const r = await a.onClick(back.querySelector('.modal'), close); if (r === false) return; }
      close(a.value !== undefined ? a.value : a.label);
    }));
    onMount?.(back.querySelector('.modal'), close);
    setTimeout(() => back.querySelector('input,textarea,select')?.focus(), 50);
  });
}

export async function confirmDialog(message, { title = '확인', okLabel = '확인', danger = false } = {}) {
  const r = await modal({
    title,
    body: `<p class="pre">${esc(message)}</p>`,
    actions: [{ label: '취소', value: false }, { label: okLabel, value: true, kind: danger ? 'danger' : 'primary' }],
  });
  return r === true;
}

export async function promptDialog(message, defaultValue = '', { title = '입력', multiline = false, placeholder = '' } = {}) {
  let val = null;
  const r = await modal({
    title,
    body: `<label class="field"><span>${esc(message)}</span>${multiline
      ? `<textarea rows="6" id="pd-in" placeholder="${esc(placeholder)}">${esc(defaultValue)}</textarea>`
      : `<input id="pd-in" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}">`}</label>`,
    actions: [{ label: '취소', value: false }, { label: '확인', value: true, kind: 'primary', onClick: (m) => { val = m.querySelector('#pd-in').value; } }],
    onMount: (m, close) => {
      const inp = m.querySelector('#pd-in');
      if (!multiline) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { val = inp.value; close(true); } });
    },
  });
  return r ? val : null;
}

// ---------- 팝업 메뉴 ----------
/** items: [{label, icon, value, danger, disabled}] | 'sep' — 선택한 value 반환 */
export function popupMenu(anchor, items) {
  return new Promise((resolve) => {
    document.querySelectorAll('.popup-menu').forEach((m) => m.remove());
    const menu = document.createElement('div');
    menu.className = 'popup-menu';
    menu.innerHTML = items.map((it, i) => it === 'sep' ? '<hr>' :
      `<button data-i="${i}" class="${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled' : ''}>${it.icon ? icon(it.icon, 18) : ''}<span>${esc(it.label)}</span></button>`).join('');
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let left = Math.min(r.right - mw, window.innerWidth - mw - 8);
    left = Math.max(8, left);
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    requestAnimationFrame(() => menu.classList.add('show'));
    const close = (v) => { menu.remove(); document.removeEventListener('mousedown', outside, true); resolve(v); };
    const outside = (e) => { if (!menu.contains(e.target)) close(null); };
    setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
    menu.querySelectorAll('button[data-i]').forEach((b) => b.addEventListener('click', () => close(items[+b.dataset.i].value)));
  });
}

/** 클립보드 복사 */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('복사했습니다.', 'success', 1500); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('복사했습니다.', 'success', 1500); } catch { toast('복사하지 못했습니다.', 'error'); }
    ta.remove();
  }
}

/** textarea 높이를 내용에 맞게 자동 조절 */
export function autoGrow(ta, max = 220) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(max, ta.scrollHeight) + 'px'; };
  ta.addEventListener('input', fit);
  fit();
  return fit;
}
