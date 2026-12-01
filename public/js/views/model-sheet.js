// =============================================================
// views/model-sheet.js — 채팅 중 바로 모델을 고르는 창
//  - 등록된 모든 서비스의 모델을 한 목록으로 보여 준다
//  - 이번 달 사용액 / 예산 막대, 모델별 가격 미입력·무료 표시
// =============================================================
import * as store from '../store.js';
import { modal, icon } from '../ui.js';
import { esc } from '../utils.js';
import { PROVIDER_TYPES } from '../providers.js';
import { modelsOf } from '../modelpicker.js';
import { budgetStatus, formatKRW, isUnpriced, looksFree, fallbackModel } from '../budget.js';

/**
 * @param {object} o
 *  - title, current {providerId, model} (현재 쓰는 모델, 체크 표시)
 *  - inherit: { label, model } 이면 맨 위에 "기본 설정 따르기" 항목 표시
 *  - note: 목록 위 안내 문구
 * @returns Promise<{providerId, model} | 'inherit' | null>
 */
export async function pickModelSheet({ title = '모델 바꾸기', current = null, inherit = null, note = '' } = {}) {
  const provs = store.providers();
  const b = await budgetStatus();
  const fb = fallbackModel();
  const pct = b.budget ? Math.min(100, Math.round(b.ratio * 100)) : 0;

  const groups = provs.map((p) => {
    const list = modelsOf(p);
    // 지금 쓰는 모델이 목록에 없으면(직접 입력한 모델 등) 추가해서 보여 줌
    if (current?.providerId === p.id && current.model && !list.some((m) => m.id === current.model)) list.unshift({ id: current.model });
    return { p, list };
  }).filter((g) => g.list.length);

  const row = (p, m) => {
    const on = current && current.providerId === p.id && current.model === m.id;
    const tags = [
      looksFree(p.id, m.id) ? '<i class="tag ok">무료</i>' : '',
      fb && fb.providerId === p.id && fb.model === m.id ? '<i class="tag">예산 소진 시</i>' : '',
      isUnpriced(p.id, m.id) && !looksFree(p.id, m.id) ? '<i class="tag warn" title="설정 › 사용량에서 가격을 넣어야 비용이 계산됩니다">가격 미입력</i>' : '',
    ].join('');
    return `<button class="ms-row ${on ? 'on' : ''}" data-p="${esc(p.id)}" data-m="${esc(m.id)}">
      <span class="ms-name">${esc(m.name && m.name !== m.id ? m.name : m.id)}${m.name && m.name !== m.id ? `<small>${esc(m.id)}</small>` : ''}</span>
      <span class="ms-tags">${tags}${on ? icon('check', 16) : ''}</span></button>`;
  };

  const body = `
    <div class="ms-budget">
      <div class="ms-budget-top"><span>이번 달 사용</span><b>${formatKRW(b.spent)}${b.budget ? ` / ${formatKRW(b.budget)}` : ''}</b></div>
      ${b.budget ? `<div class="bar"><i style="width:${pct}%" class="${b.over ? 'over' : pct >= 80 ? 'warn' : ''}"></i></div>` : '<small class="muted">월 예산을 정하려면 설정 › 사용량에서 지정하세요.</small>'}
      ${b.over ? `<small class="${fb ? '' : 'warn'}">${fb ? `예산을 다 써서 지금은 <b>${esc(fb.model)}</b>(으)로 답합니다.` : '예산을 다 써서 대화가 멈춥니다. 설정 › 사용량에서 무료 모델을 지정하세요.'}</small>` : ''}
    </div>
    <p class="muted small">${note || '모델을 바꿔도 지금까지의 대화와 기억은 그대로 이어집니다.'}</p>
    <div class="ms-list">
      ${inherit ? `<button class="ms-row ${!current || inherit.active ? 'on' : ''}" data-inherit="1">
        <span class="ms-name">${esc(inherit.label)}<small>${esc(inherit.model || '모델 미설정')}</small></span>
        <span class="ms-tags">${inherit.active ? icon('check', 16) : ''}</span></button>` : ''}
      ${groups.map((g) => `<div class="ms-group">${esc(g.p.name || PROVIDER_TYPES[g.p.type]?.label || g.p.type)}</div>${g.list.map((m) => row(g.p, m)).join('')}`).join('')
        || '<p class="muted small">등록된 모델이 없습니다. 설정 › API 연결에서 서비스를 등록하고 "모델 불러오기"를 눌러 주세요.</p>'}
    </div>`;

  return modal({
    title, body,
    actions: [{ label: '설정 열기', value: '__settings', kind: 'ghost' }],
    onMount: (el, close) => {
      el.querySelectorAll('.ms-row').forEach((btn) => btn.addEventListener('click', () => {
        if (btn.dataset.inherit) close('inherit');
        else close({ providerId: btn.dataset.p, model: btn.dataset.m });
      }));
    },
  }).then((v) => {
    if (v === '__settings') { location.hash = '#/settings/usage'; return null; }
    return v;
  });
}
