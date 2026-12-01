// =============================================================
// forms.js — 편집 화면에서 공통으로 쓰는 입력 요소와 이미지 선택기
// =============================================================
import { esc, resizeImage, pickFile } from './utils.js';
import { icon, toast } from './ui.js';
import * as store from './store.js';

/** 텍스트 입력 필드 HTML. data-k 속성으로 값을 모은다 */
export function field(label, key, value = '', { rows = 0, hint = '', placeholder = '', type = 'text', attrs = '' } = {}) {
  const input = rows
    ? `<textarea data-k="${key}" rows="${rows}" placeholder="${esc(placeholder)}" ${attrs}>${esc(value)}</textarea>`
    : `<input data-k="${key}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs}>`;
  return `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
}

/** 컨테이너 안의 data-k 입력값을 객체로 모으기 */
export function collect(root) {
  const out = {};
  root.querySelectorAll('[data-k]').forEach((el) => {
    const k = el.dataset.k;
    if (el.type === 'checkbox') out[k] = el.checked;
    else if (el.type === 'number' || el.type === 'range') out[k] = el.value === '' ? null : +el.value;
    else out[k] = el.value;
  });
  return out;
}

/**
 * 이미지 선택기
 * @param host 넣을 요소
 * @param opts { imageId, name, size(px), shape:'circle'|'wide', maxSize(px), onChange(newId) }
 */
export async function imagePicker(host, opts) {
  let current = opts.imageId || '';
  const draw = async () => {
    const url = current ? await store.getImageURL(current) : '';
    host.innerHTML = `
      <div class="img-pick ${opts.shape === 'wide' ? 'wide' : ''}">
        <div class="img-prev" style="${opts.shape === 'wide' ? '' : `width:${opts.size || 96}px;height:${opts.size || 96}px`}">
          ${url ? `<img src="${url}" alt="">` : `<span class="img-ph">${icon('image', 28)}</span>`}
        </div>
        <div class="img-btns">
          <button type="button" class="btn sm" data-pick>${icon('upload', 16)} ${url ? '변경' : '이미지 선택'}</button>
          ${url ? `<button type="button" class="btn sm ghost" data-remove>${icon('trash', 16)} 제거</button>` : ''}
        </div>
      </div>`;
    host.querySelector('[data-pick]').onclick = async () => {
      const f = await pickFile('image/*');
      if (!f) return;
      try {
        const blob = await resizeImage(f, opts.maxSize || 512);
        const id = await store.saveImage(blob);
        const old = current;
        current = id;
        await opts.onChange?.(id, old);
        draw();
      } catch (e) {
        toast('이미지를 불러오지 못했습니다: ' + e.message, 'error');
      }
    };
    const rm = host.querySelector('[data-remove]');
    if (rm) rm.onclick = async () => { const old = current; current = ''; await opts.onChange?.('', old); draw(); };
  };
  await draw();
}

/** 여러 줄 입력 → 배열 (쉼표 또는 줄바꿈 구분) */
export function splitList(text) {
  return String(text || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}
