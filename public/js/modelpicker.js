// =============================================================
// modelpicker.js — "어떤 서비스의 어떤 모델을 쓸지" 고르는 공통 입력 요소
// =============================================================
import * as store from './store.js';
import { esc } from './utils.js';
import { PROVIDER_TYPES } from './providers.js';

/** 제공업체에 등록된 모델 목록 (불러온 목록 + 직접 추가한 모델) */
export function modelsOf(p) {
  if (!p) return [];
  const ids = new Map();
  for (const m of p.customModels || []) ids.set(m, { id: m, name: m + ' (직접 추가)' });
  for (const m of p.models || []) if (!ids.has(m.id)) ids.set(m.id, m);
  return [...ids.values()];
}

/**
 * @param host 넣을 요소
 * @param value { providerId, model, temperature, maxTokens } | null
 * @param opts { allowInherit: true면 "기본 설정 사용" 옵션 제공, showParams }
 * @returns { get(): value|null }
 */
export function modelPicker(host, value, { allowInherit = false, showParams = true, inheritLabel = '기본 설정 사용' } = {}) {
  const provs = store.providers();
  let v = value ? { ...value } : null;

  const draw = () => {
    const pid = v?.providerId || '';
    const p = provs.find((x) => x.id === pid);
    const models = modelsOf(p);
    const inList = models.some((m) => m.id === v?.model);
    host.innerHTML = `
      <div class="model-picker">
        <label class="field"><span>AI 서비스</span>
          <select data-mp="provider">
            ${allowInherit ? `<option value="">${esc(inheritLabel)}</option>` : '<option value="">선택하세요</option>'}
            ${provs.map((x) => `<option value="${x.id}" ${x.id === pid ? 'selected' : ''}>${esc(x.name || PROVIDER_TYPES[x.type]?.label)}</option>`).join('')}
          </select>
          ${!provs.length ? '<small>먼저 설정 › API 연결에서 서비스를 등록하세요.</small>' : ''}
        </label>
        ${p ? `
        <label class="field"><span>모델</span>
          <select data-mp="model">
            <option value="">선택하세요</option>
            ${models.map((m) => `<option value="${esc(m.id)}" ${m.id === v?.model ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? `${m.name} — ${m.id}` : m.id)}</option>`).join('')}
            <option value="__custom" ${v?.model && !inList ? 'selected' : ''}>직접 입력…</option>
          </select>
          ${!models.length ? '<small>모델 목록이 비어 있습니다. API 연결 화면에서 "모델 불러오기"를 누르거나 직접 입력하세요.</small>' : ''}
        </label>
        <label class="field ${v?.model && !inList ? '' : 'hidden'}" data-custom><span>모델 ID 직접 입력</span>
          <input data-mp="modelText" value="${esc(v?.model && !inList ? v.model : '')}" placeholder="예: gpt-4o-mini, claude-sonnet-4-5, gemini-2.5-flash"></label>
        ${showParams ? `
        <div class="row2">
          <label class="field"><span>Temperature (0~2)</span>
            <input type="number" step="0.05" min="0" max="2" data-mp="temperature" value="${v?.temperature ?? ''}" placeholder="기본값"></label>
          <label class="field"><span>최대 출력 토큰</span>
            <input type="number" min="16" step="1" data-mp="maxTokens" value="${v?.maxTokens ?? ''}" placeholder="기본값"></label>
        </div>` : ''}` : ''}
      </div>`;

    host.querySelector('[data-mp=provider]').onchange = (e) => {
      v = e.target.value ? { ...(v || {}), providerId: e.target.value, model: '' } : null;
      draw();
    };
    const ms = host.querySelector('[data-mp=model]');
    if (ms) ms.onchange = (e) => {
      if (e.target.value === '__custom') { host.querySelector('[data-custom]').classList.remove('hidden'); v.model = host.querySelector('[data-mp=modelText]').value.trim(); }
      else { host.querySelector('[data-custom]').classList.add('hidden'); v.model = e.target.value; }
    };
    const mt = host.querySelector('[data-mp=modelText]');
    if (mt) mt.oninput = (e) => { v.model = e.target.value.trim(); };
    const t = host.querySelector('[data-mp=temperature]');
    if (t) t.oninput = (e) => { v.temperature = e.target.value === '' ? undefined : +e.target.value; };
    const mx = host.querySelector('[data-mp=maxTokens]');
    if (mx) mx.oninput = (e) => { v.maxTokens = e.target.value === '' ? undefined : +e.target.value; };
  };
  draw();
  return { get: () => (v && v.providerId ? { ...v } : null) };
}
