// =============================================================
// views/world-edit.js — 세계관 편집 + 로어북
//  - 세계관 항목마다 "항상 포함 / 관련 있을 때만 / 사용 안 함"을 고를 수 있다
//  - "관련 있을 때만"은 "이름: 설명" 형식의 줄 중 대화에 그 이름이 나온 줄만 AI에게 전달 → 비용 절약
//  - 로어북 항목: 키워드가 최근 대화에 등장하면 내용이 자동으로 프롬프트에 포함됨
// =============================================================
import * as store from '../store.js';
import { icon, toast, confirmDialog, modal, avatarHTML } from '../ui.js';
import { esc } from '../utils.js';
import { field, collect, imagePicker, splitList } from '../forms.js';
import { estimateTokens } from '../tokens.js';
import { navigate, setLeaveGuard } from '../main.js';
import { exportWorld } from '../importexport.js';

const MODES = [['always', '항상 포함'], ['relevant', '관련 있을 때만'], ['off', '사용 안 함']];

export async function render(el, [id]) {
  const isNew = id === 'new';
  const w = isNew ? store.newWorld() : await store.getOne('worlds', id);
  if (!w) { el.innerHTML = `<div class="page"><div class="empty"><h3>세계관을 찾을 수 없습니다</h3><a class="btn" href="#/worlds">목록으로</a></div></div>`; return; }
  const chars = await store.listCharacters();
  await store.preloadImages(chars.map((c) => c.avatar));
  const members = new Set(chars.filter((c) => (c.worldIds || []).includes(w.id)).map((c) => c.id));
  const entries = structuredClone(w.entries || []);
  let dirty = false;

  el.innerHTML = `
    <div class="page narrow editor">
      <header class="page-head sticky">
        <a href="#/worlds" class="icon-btn back-btn" aria-label="뒤로">${icon('back')}</a>
        <h2>${isNew ? '새 세계관' : esc(w.name)}</h2>
        <div class="head-actions"><span class="muted small" id="tok"></span><button class="btn primary" id="save">${icon('check', 16)} 저장</button></div>
      </header>

      <section class="card">
        <h3>기본</h3>
        ${field('세계관 이름 *', 'name', w.name)}
        <div class="field"><span>대표 이미지 (선택)</span><div id="cover"></div></div>
        <label class="check"><input type="checkbox" data-k="enabled" ${w.enabled !== false ? 'checked' : ''}> 이 세계관 사용 (끄면 AI에게 전달하지 않음)</label>
      </section>

      <section class="card">
        <h3>세계관 설정</h3>
        <p class="muted small">"관련 있을 때만" 항목은 한 줄에 하나씩 <code>이름: 설명</code> 형식으로 쓰세요. 대화에 그 이름(또는 <code>/</code>로 구분한 별칭)이 나오면 그 줄만 AI에게 전달됩니다.</p>
        ${store.WORLD_FIELDS.map((f) => `
          <div class="wf">
            <div class="wf-head"><b>${esc(f.label)}</b>
              <select data-mode="${f.key}" aria-label="${esc(f.label)} 포함 방식">${MODES.map(([v, l]) => `<option value="${v}" ${(w.fieldModes?.[f.key] || f.mode) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            </div>
            <textarea data-k="${f.key}" rows="${f.mode === 'always' ? 3 : 4}" placeholder="${esc(f.hint)}">${esc(w[f.key] || '')}</textarea>
          </div>`).join('')}
      </section>

      <section class="card">
        <div class="card-head"><h3>로어북</h3><button type="button" class="btn sm" id="add-entry">${icon('plus', 14)} 항목 추가</button></div>
        <p class="muted small">키워드가 최근 대화(설정 › 메모리의 "검색 범위")에 등장하면 내용이 자동으로 AI에게 전달됩니다. "항상 포함"을 켜면 키워드와 관계없이 항상 전달됩니다.</p>
        <label class="search wide">${icon('search', 16)}<input type="search" id="lore-q" placeholder="로어북 검색"></label>
        <div id="entries"></div>
      </section>

      <section class="card">
        <h3>소속 캐릭터</h3>
        <div class="checks">${chars.length ? chars.map((c) => `<label class="check av-check"><input type="checkbox" class="m-check" value="${c.id}" ${members.has(c.id) ? 'checked' : ''}> ${avatarHTML(c.avatar, c.name, 24)} ${esc(c.name)}</label>`).join('') : '<span class="muted small">캐릭터가 없습니다.</span>'}</div>
      </section>

      ${isNew ? '' : `<div class="danger-zone">
        <button class="btn ghost" id="export">${icon('download', 16)} 내보내기</button>
        <button class="btn danger ghost" id="delete">${icon('trash', 16)} 세계관 삭제</button></div>`}
    </div>`;

  await imagePicker(el.querySelector('#cover'), { imageId: w.cover, shape: 'wide', maxSize: 1200, onChange: (nid) => { w.cover = nid; dirty = true; } });

  // ---------- 로어북 항목 ----------
  const box = el.querySelector('#entries');
  let loreQ = '';
  const drawEntries = () => {
    const q = loreQ.toLowerCase();
    const shown = entries.map((e, i) => ({ e, i })).filter(({ e }) => !q || (e.title + ' ' + e.keys.join(' ') + ' ' + e.content).toLowerCase().includes(q));
    box.innerHTML = shown.length ? shown.map(({ e, i }) => `
      <div class="lore ${e.enabled === false ? 'off' : ''}" data-i="${i}">
        <div class="lore-head">
          <input class="lore-title" data-f="title" value="${esc(e.title)}" placeholder="항목 이름 (예: 마탑)">
          <label class="check sm"><input type="checkbox" data-f="enabled" ${e.enabled !== false ? 'checked' : ''}> 사용</label>
          <label class="check sm"><input type="checkbox" data-f="constant" ${e.constant ? 'checked' : ''}> 항상 포함</label>
          <button type="button" class="icon-btn" data-del aria-label="삭제">${icon('trash', 16)}</button>
        </div>
        <input data-f="keys" value="${esc((e.keys || []).join(', '))}" placeholder="키워드 (쉼표로 구분, 예: 마탑, 마법사의 탑, 탑주)">
        <textarea data-f="content" rows="3" placeholder="이 키워드가 나오면 AI에게 전달할 설정">${esc(e.content)}</textarea>
        <div class="lore-foot"><label class="small">우선순위 <input type="number" data-f="priority" value="${e.priority ?? 50}" min="0" max="999" class="num-sm"></label><span class="muted small">약 ${estimateTokens(e.content)} 토큰</span></div>
      </div>`).join('') : `<p class="muted small">${entries.length ? '검색 결과가 없습니다.' : '로어북 항목이 없습니다.'}</p>`;
    box.querySelectorAll('.lore').forEach((row) => {
      const e = entries[+row.dataset.i];
      row.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => {
        const f = inp.dataset.f;
        if (f === 'keys') e.keys = splitList(inp.value);
        else if (inp.type === 'checkbox') { e[f] = inp.checked; row.classList.toggle('off', e.enabled === false); }
        else if (f === 'priority') e.priority = +inp.value;
        else e[f] = inp.value;
        dirty = true; updateTok();
      }));
      row.querySelector('[data-del]').onclick = async () => {
        if (await confirmDialog('이 로어북 항목을 삭제할까요?', { danger: true, okLabel: '삭제' })) { entries.splice(+row.dataset.i, 1); dirty = true; drawEntries(); }
      };
    });
  };
  drawEntries();
  el.querySelector('#lore-q').addEventListener('input', (e) => { loreQ = e.target.value; drawEntries(); });
  el.querySelector('#add-entry').onclick = () => {
    entries.unshift(store.newLoreEntry()); loreQ = ''; el.querySelector('#lore-q').value = ''; dirty = true; drawEntries();
    box.querySelector('.lore-title')?.focus();
  };

  const updateTok = () => {
    const v = collect(el.querySelector('.editor'));
    let always = 0;
    for (const f of store.WORLD_FIELDS) if (el.querySelector(`[data-mode=${f.key}]`).value === 'always') always += estimateTokens(v[f.key]);
    always += entries.filter((e) => e.constant && e.enabled !== false).reduce((a, e) => a + estimateTokens(e.content), 0);
    el.querySelector('#tok').textContent = `항상 포함: 약 ${always} 토큰`;
  };
  el.querySelector('.editor').addEventListener('input', () => { dirty = true; updateTok(); });
  el.querySelector('.editor').addEventListener('change', () => { dirty = true; updateTok(); });
  updateTok();

  const save = async () => {
    const v = collect(el.querySelector('.editor'));
    if (!v.name?.trim()) { toast('이름을 입력해 주세요.', 'error'); return false; }
    // data-k 중 로어북 내부 입력은 data-f를 쓰므로 섞이지 않는다
    Object.assign(w, v, { name: v.name.trim(), entries });
    w.fieldModes = {};
    for (const f of store.WORLD_FIELDS) w.fieldModes[f.key] = el.querySelector(`[data-mode=${f.key}]`).value;
    await store.save('worlds', w);
    // 소속 캐릭터 갱신
    const checked = new Set([...el.querySelectorAll('.m-check:checked')].map((x) => x.value));
    for (const c of chars) {
      const has = (c.worldIds || []).includes(w.id);
      if (checked.has(c.id) && !has) { c.worldIds = [...(c.worldIds || []), w.id]; await store.save('characters', c); }
      if (!checked.has(c.id) && has) { c.worldIds = c.worldIds.filter((x) => x !== w.id); await store.save('characters', c); }
    }
    await store.cleanupOrphanImages();
    dirty = false;
    toast('저장했습니다.', 'success');
    return true;
  };
  el.querySelector('#save').onclick = async () => { if (await save() && isNew) navigate('/world/' + w.id); };
  el.querySelector('#export')?.addEventListener('click', () => exportWorld(w));
  el.querySelector('#delete')?.addEventListener('click', async () => {
    if (await confirmDialog(`"${w.name}" 세계관을 삭제할까요?`, { danger: true, okLabel: '삭제' })) {
      dirty = false; await store.deleteWorld(w.id); toast('삭제했습니다.'); navigate('/worlds');
    }
  });

  const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } };
  document.addEventListener('keydown', onKey);
  setLeaveGuard(async () => {
    if (!dirty) return true;
    const r = await modal({ title: '저장하지 않은 변경 사항', body: '<p>변경 내용을 저장할까요?</p>',
      actions: [{ label: '취소', value: 'cancel' }, { label: '저장 안 함', value: 'discard' }, { label: '저장', value: 'save', kind: 'primary' }] });
    if (r === 'save') return await save();
    return r === 'discard';
  });
  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', beforeUnload); };
}
