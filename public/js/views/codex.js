// =============================================================
// views/codex.js — 세계 기록: 공개된 세계관 정보 열람 + 사용자 수정/추가
// 수정한 내용과 추가한 항목은 AI 프롬프트(로어북)에 반영된다. 숨은 설정은 보이지 않는다.
// =============================================================
import { icon, toast, modal, confirmDialog } from '../ui.js';
import { esc, uid } from '../utils.js';
import { content, getMods, saveMods } from '../game/content.js';
import { unlockedRegions } from '../game/state.js';
import { splitList } from '../forms.js';

export async function render(el) {
  const draw = () => {
    const C = content(), mods = getMods();
    const entries = C.codex.filter((e) => e.public);
    const cats = [...new Set(entries.map((e) => e.cat))];
    const open = unlockedRegions();
    el.innerHTML = `<div class="page narrow codex">
      <header class="page-head"><h2>${icon('book', 22)} 세계 기록</h2>
        <div class="head-actions"><button class="btn sm primary" id="add">${icon('plus', 14)} 설정 추가</button></div></header>
      <section class="card"><h3 class="ornament">${esc(C.world.name)}</h3><p class="lore-text pre">${esc(C.world.overview)}</p></section>
      ${mods.codexAdded.length ? `<h3 class="sec-title ornament">내가 추가한 설정</h3>${mods.codexAdded.map((e) => `
        <div class="codex-entry mine"><div class="ce-head"><b>${esc(e.title)}</b>
          <span class="muted small">${e.constant ? '항상 반영' : `키워드: ${esc((e.keys || []).join(', '))}`}</span>
          <button class="icon-btn xs" data-edit-added="${e.id}">${icon('edit', 15)}</button><button class="icon-btn xs" data-del-added="${e.id}">${icon('trash', 15)}</button></div>
          <p>${esc(e.public)}</p></div>`).join('')}` : ''}
      ${cats.map((cat) => `<h3 class="sec-title ornament">${esc(cat)}</h3>${entries.filter((e) => e.cat === cat).map((e) => {
        const edited = mods.codex[e.id] != null;
        return `<div class="codex-entry"><div class="ce-head"><b>${esc(e.title)}</b>${edited ? '<span class="tag">수정됨</span>' : ''}
          <button class="icon-btn xs" data-edit="${e.id}" title="수정">${icon('edit', 15)}</button></div>
          <p>${esc(mods.codex[e.id] ?? e.public)}</p></div>`;
      }).join('')}`).join('')}
      <h3 class="sec-title ornament">지역</h3>
      ${C.regions.map((r) => `<div class="codex-entry"><div class="ce-head"><b>${open.has(r.id) ? esc(r.name) : '???'}</b><span class="muted small">${open.has(r.id) ? esc(r.sub) : '아직 알려지지 않은 땅'}</span></div>${open.has(r.id) ? `<p>${esc(r.desc)}</p>` : ''}</div>`).join('')}
      <p class="muted small">✎ 수정한 내용은 이후 대화에서 AI에게 반영됩니다. 이 세계에는 아직 드러나지 않은 비밀도 많습니다.</p>
      <p class="small"><a href="#/worlds">직접 만든 다른 세계관 관리 →</a></p>
    </div>`;

    el.querySelector('#add').onclick = () => editAdded(null).then(draw);
    el.querySelectorAll('[data-edit]').forEach((b) => b.onclick = async () => {
      const e = C.codex.find((x) => x.id === b.dataset.edit);
      let val = null;
      const r = await modal({
        title: `${e.title} 수정`,
        body: `<textarea id="cx" rows="7">${esc(mods.codex[e.id] ?? e.public)}</textarea><p class="muted small">원래 내용으로 되돌리려면 "원래대로"를 누르세요.</p>`,
        actions: [{ label: '원래대로', value: 'reset' }, { label: '취소', value: null }, { label: '저장', value: 'save', kind: 'primary', onClick: (m) => { val = m.querySelector('#cx').value.trim(); } }],
      });
      if (r === 'reset') delete mods.codex[e.id];
      if (r === 'save') mods.codex[e.id] = val;
      if (r) { await saveMods(); toast('저장했습니다.', 'success'); draw(); }
    });
    el.querySelectorAll('[data-edit-added]').forEach((b) => b.onclick = () => editAdded(mods.codexAdded.find((x) => x.id === b.dataset.editAdded)).then(draw));
    el.querySelectorAll('[data-del-added]').forEach((b) => b.onclick = async () => {
      if (!(await confirmDialog('이 설정을 삭제할까요?', { danger: true, okLabel: '삭제' }))) return;
      mods.codexAdded = mods.codexAdded.filter((x) => x.id !== b.dataset.delAdded); await saveMods(); draw();
    });
  };
  draw();
}

async function editAdded(e) {
  const mods = getMods();
  const isNew = !e;
  e = e || { id: uid(), cat: '추가 설정', title: '', keys: [], public: '', constant: false };
  let ok = false;
  await modal({
    title: isNew ? '세계 설정 추가' : '설정 수정', wide: true,
    body: `<label class="field"><span>이름</span><input id="ea-title" value="${esc(e.title)}" placeholder="예: 학원 축제 '불꽃의 밤'"></label>
      <label class="field"><span>키워드 (쉼표로 구분)</span><input id="ea-keys" value="${esc(e.keys.join(', '))}" placeholder="예: 축제, 불꽃의 밤"><small>대화에 키워드가 나오면 AI에게 전달됩니다.</small></label>
      <label class="check"><input type="checkbox" id="ea-const" ${e.constant ? 'checked' : ''}> 항상 반영 (키워드와 관계없이 — 짧게 쓰는 것을 권장)</label>
      <label class="field"><span>내용</span><textarea id="ea-body" rows="6" placeholder="예: 매년 겨울, 학원은 잔화 아스트라에 소원을 비는 축제를 연다…">${esc(e.public)}</textarea></label>`,
    actions: [{ label: '취소', value: null }, { label: '저장', value: true, kind: 'primary', onClick: (m) => {
      e.title = m.querySelector('#ea-title').value.trim();
      e.keys = splitList(m.querySelector('#ea-keys').value);
      e.constant = m.querySelector('#ea-const').checked;
      e.public = m.querySelector('#ea-body').value.trim();
      if (!e.title || !e.public) { toast('이름과 내용을 입력하세요.', 'error'); return false; }
      if (!e.constant && !e.keys.length) e.keys = [e.title];
      ok = true;
    } }],
  });
  if (!ok) return;
  if (isNew) mods.codexAdded.push(e);
  await saveMods();
  toast('저장했습니다. 이후 대화에 반영됩니다.', 'success');
}
