// =============================================================
// views/persona-edit.js — 페르소나 만들기/수정
// =============================================================
import * as store from '../store.js';
import { icon, toast, modal } from '../ui.js';
import { esc } from '../utils.js';
import { field, collect, imagePicker } from '../forms.js';
import { navigate, setLeaveGuard } from '../main.js';

export const STATUSES = ['공작가 자제', '후작가 자제', '백작가 자제', '자작가 자제', '남작가 자제', '몰락 귀족', '귀족의 서자', '기사 가문', '평민', '부유한 상인 가문', '천민 (재부)', '노예 (낙인)', '해방 노예', '외국인 (볼그라드)', '외국인 (메르카)', '외국인 (세이란)', '출신 불명'];

export async function render(el, [id]) {
  const isNew = id === 'new';
  const p = isNew ? store.newPersona() : await store.getOne('personas', id);
  if (!p) { el.innerHTML = `<div class="page"><div class="empty"><h3>페르소나를 찾을 수 없습니다</h3><a class="btn" href="#/personas">목록으로</a></div></div>`; return; }
  let dirty = false;
  el.innerHTML = `
    <div class="page narrow editor">
      <header class="page-head sticky">
        <a href="#/hero" class="icon-btn back-btn" style="display:inline-grid" aria-label="뒤로">${icon('back')}</a>
        <h2>${isNew ? '새 페르소나' : esc(p.name)}</h2>
        <div class="head-actions"><button class="btn primary" id="save">${icon('check', 16)} 저장</button></div>
      </header>
      <section class="card">
        <div class="avatar-row"><div id="av"></div>
          <div class="grow">${field('이름 *', 'name', p.name)}
          <div class="row2">${field('성별', 'gender', p.gender)}${field('나이', 'age', p.age)}</div></div></div>
        <div class="row2">
          <label class="field"><span>신분</span><input data-k="status" list="status-list" value="${esc(p.status || '')}" placeholder="목록에서 고르거나 직접 입력">
            <datalist id="status-list">${STATUSES.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
            <small>인물들이 당신을 대하는 태도가 신분에 따라 달라집니다.</small></label>
          ${field('출신 (가문·고향)', 'origin', p.origin, { placeholder: '예: 몰락한 베일 자작가 / 북부 국경 마을 하른' })}
        </div>
        ${field('외형', 'appearance', p.appearance, { rows: 2, placeholder: '키, 머리색, 눈, 흉터, 옷차림 등' })}
        ${field('성격', 'personality', p.personality, { rows: 3 })}
        ${field('말투', 'speech', p.speech, { rows: 2, placeholder: '예: 낮고 짧은 존댓말. 화가 나면 오히려 조용해진다' })}
        ${field('배경 이야기 (백스토리)', 'background', p.background, { rows: 6, placeholder: '어디서 태어나 어떻게 자랐고, 왜 학원에 왔는지' })}
        ${field('남들이 모르는 비밀 (선택)', 'secret', p.secret, { rows: 3, placeholder: '예: 사실 노예 출신이라는 것을 숨기고 있다', hint: '인물들은 모르는 것으로 취급되며, AI가 서술에서 은근히 암시할 수 있습니다.' })}
        ${field('다른 인물과의 관계 (선택)', 'relationship', p.relationship, { rows: 2, placeholder: '예: 카야와는 같은 마을 출신 / 루시앙에게 빚이 있다' })}
        ${field('기타 설정', 'other', p.other, { rows: 3 })}
        <p class="muted small">천민이나 노예 신분이라면 원래는 학원에 들어올 수 없습니다. 학장의 추천장 덕분에 입학한 것으로 이야기가 흘러가며, 신분을 숨기고 있는지는 위의 설정을 따릅니다.</p>
        <label class="check"><input type="checkbox" id="def" ${store.settings().defaultPersonaId === p.id ? 'checked' : ''}> 새 채팅의 기본 페르소나로 사용</label>
      </section>
    </div>`;
  await imagePicker(el.querySelector('#av'), { imageId: p.avatar, size: 120, maxSize: 640, onChange: (nid) => { p.avatar = nid; dirty = true; } });
  el.querySelector('.editor').addEventListener('input', () => { dirty = true; });

  const save = async () => {
    const v = collect(el.querySelector('.editor'));
    if (!v.name?.trim()) { toast('이름을 입력해 주세요.', 'error'); return false; }
    Object.assign(p, v, { name: v.name.trim() });
    await store.save('personas', p);
    const def = el.querySelector('#def').checked;
    if (def) await store.saveSettings({ defaultPersonaId: p.id });
    else if (store.settings().defaultPersonaId === p.id) await store.saveSettings({ defaultPersonaId: '' });
    await store.cleanupOrphanImages();
    dirty = false;
    toast('저장했습니다.', 'success');
    return true;
  };
  el.querySelector('#save').onclick = async () => { if (await save()) navigate(store.settings().defaultPersonaId === p.id ? '/hero' : '/personas'); };
  setLeaveGuard(async () => {
    if (!dirty) return true;
    const r = await modal({ title: '저장하지 않은 변경 사항', body: '<p>변경 내용을 저장할까요?</p>',
      actions: [{ label: '취소', value: 'cancel' }, { label: '저장 안 함', value: 'discard' }, { label: '저장', value: 'save', kind: 'primary' }] });
    if (r === 'save') return await save();
    return r === 'discard';
  });
}
