// =============================================================
// views/chat-panels.js — 채팅 화면 오른쪽(모바일은 전체 화면) 패널
//  1) 기억: 줄거리 요약, 기억 목록(정보/사건/관계/고정) 확인·수정·삭제
//  2) 채팅방 설정: 이름, 페르소나, 모델, 그룹 설정, 지침, 배경, 내보내기
//  3) 프롬프트 확인: AI에게 실제로 전달되는 내용과 토큰/예상 비용
// =============================================================
import * as store from '../store.js';
import { icon, toast, confirmDialog, avatarHTML } from '../ui.js';
import { esc, uid, formatUSD, formatDateTime } from '../utils.js';
import { modelPicker } from '../modelpicker.js';
import { imagePicker, splitList } from '../forms.js';
import { summarizeRange, resetSummary, isSummarizing } from '../memory.js';
import { calcCost } from '../tokens.js';
import { exportChat } from '../importexport.js';
import { navigate } from '../main.js';
import { metMains, metMinors, builtinChar } from '../game/chars.js';

const TITLES = { memory: '기억', settings: '채팅방 설정', prompt: '프롬프트 확인' };
const TYPE_LABEL = { fact: '정보', event: '사건', relationship: '관계 변화' };

export function openDrawer(kind, ctx) {
  document.querySelector('.drawer-back')?.remove();
  const back = document.createElement('div');
  back.className = 'drawer-back';
  back.innerHTML = `<aside class="drawer" role="dialog" aria-label="${TITLES[kind]}">
    <div class="drawer-head">
      <div class="seg">${Object.entries(TITLES).map(([k, t]) => `<button data-tab="${k}" class="${k === kind ? 'on' : ''}">${t}</button>`).join('')}</div>
      <button class="icon-btn" data-close aria-label="닫기">${icon('x')}</button>
    </div>
    <div class="drawer-body"></div></aside>`;
  document.body.appendChild(back);
  requestAnimationFrame(() => back.classList.add('show'));
  const close = () => { back.classList.remove('show'); setTimeout(() => back.remove(), 220); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  back.querySelector('[data-close]').onclick = close;
  const body = back.querySelector('.drawer-body');
  const show = (k) => {
    back.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
    body.innerHTML = '';
    ({ memory: memoryPanel, settings: settingsPanel, prompt: promptPanel })[k](body, { ...ctx, close });
  };
  back.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => show(b.dataset.tab));
  show(kind);
}

// =============================================================
// 1) 기억 패널
// =============================================================
async function memoryPanel(body, { S }) {
  const draw = async () => {
    S.memories = await store.getMemories(S.chat.id);
    const sum = S.chat.summary || { text: '', coveredCount: 0 };
    const total = S.messages.filter((m) => !m.hidden).length;
    const groups = { pinned: S.memories.filter((m) => m.pinned), fact: [], event: [], relationship: [] };
    for (const m of S.memories) if (!m.pinned) (groups[m.type] || groups.fact).push(m);

    body.innerHTML = `
      <section>
        <div class="card-head"><h4>줄거리 요약</h4><span class="muted small">메시지 ${sum.coveredCount}/${total}개 요약됨</span></div>
        <textarea id="sum" rows="7" placeholder="아직 요약이 없습니다. 대화가 길어지면 자동으로 만들어집니다.">${esc(sum.text)}</textarea>
        <div class="row-end">
          <button class="btn sm ghost" id="sum-reset">${icon('refresh', 14)} 초기화</button>
          <button class="btn sm" id="sum-run" ${isSummarizing(S.chat.id) ? 'disabled' : ''}>${icon('sparkle', 14)} 지금 요약</button>
          <button class="btn sm primary" id="sum-save">저장</button>
        </div>
        <p class="muted small">요약은 AI가 오래된 대화를 기억하는 방법입니다. 직접 고쳐 써도 됩니다. "지금 요약"은 최근 대화 몇 개를 제외한 나머지를 요약합니다.</p>
      </section>
      <section>
        <div class="card-head"><h4>기억 목록</h4><button class="btn sm" id="mem-add">${icon('plus', 14)} 직접 추가</button></div>
        <p class="muted small">📌 고정 기억은 항상 AI에게 전달됩니다. 나머지는 최근 대화와 관련 있을 때만 전달됩니다.</p>
        <div id="mem-form"></div>
        ${['pinned', 'relationship', 'event', 'fact'].map((g) => groups[g].length ? `
          <h5 class="mem-group">${g === 'pinned' ? '📌 고정' : TYPE_LABEL[g]} <span class="muted">${groups[g].length}</span></h5>
          ${groups[g].map(memRow).join('')}` : '').join('') || '<p class="muted small">저장된 기억이 없습니다.</p>'}
      </section>`;

    body.querySelector('#sum-save').onclick = async () => {
      S.chat.summary = { ...(S.chat.summary || {}), text: body.querySelector('#sum').value, updatedAt: Date.now() };
      await store.save('chats', S.chat); toast('요약을 저장했습니다.', 'success');
    };
    body.querySelector('#sum-reset').onclick = async () => {
      if (await confirmDialog('줄거리 요약을 지우고 처음부터 다시 요약하도록 할까요? (기억 목록은 유지됩니다)', { okLabel: '초기화' })) { await resetSummary(S.chat); draw(); }
    };
    body.querySelector('#sum-run').onclick = async (e) => {
      const upTo = Math.max(0, total - 8);
      if (upTo <= (S.chat.summary?.coveredCount || 0)) { toast('새로 요약할 메시지가 없습니다. (최근 8개는 원문 그대로 전달)', 'info'); return; }
      e.target.disabled = true; e.target.textContent = '요약 중…';
      try {
        const r = await summarizeRange(S.chat, {
          upTo, characters: S.characters, persona: S.persona,
          onProgress: (a, b) => { e.target.textContent = `요약 중… ${a}/${b}`; },
        });
        if (!r.skipped) toast(`요약 완료${r.added ? ` · 새 기억 ${r.added}개` : ''}`, 'success');
      } catch (err) { toast('요약 실패: ' + err.message, 'error', 6000); }
      draw();
    };
    body.querySelector('#mem-add').onclick = () => memForm(body.querySelector('#mem-form'), null, draw, S.chat.id);
    body.querySelectorAll('[data-mem]').forEach((row) => {
      const m = S.memories.find((x) => x.id === row.dataset.mem);
      row.querySelector('[data-pin]').onclick = async () => { m.pinned = !m.pinned; await store.saveMemory(m); draw(); };
      row.querySelector('[data-edit]').onclick = () => memForm(body.querySelector('#mem-form'), m, draw, S.chat.id);
      row.querySelector('[data-del]').onclick = async () => { if (await confirmDialog('이 기억을 삭제할까요?', { danger: true, okLabel: '삭제' })) { await store.deleteMemory(m.id); draw(); } };
    });
  };
  await draw();
}

function memRow(m) {
  return `<div class="mem" data-mem="${m.id}">
    <div class="mem-text">${esc(m.content)}${m.keywords?.length ? `<div class="tags">${m.keywords.map((k) => `<i class="tag">${esc(k)}</i>`).join('')}</div>` : ''}
      <small class="muted">${m.source === 'auto' ? '자동' : '직접'} · ${formatDateTime(m.createdAt)}</small></div>
    <div class="mem-btns">
      <button class="icon-btn xs ${m.pinned ? 'on' : ''}" data-pin title="${m.pinned ? '고정 해제' : '고정'}">${icon('pin', 15)}</button>
      <button class="icon-btn xs" data-edit title="수정">${icon('edit', 15)}</button>
      <button class="icon-btn xs" data-del title="삭제">${icon('trash', 15)}</button>
    </div></div>`;
}

function memForm(host, m, done, chatId) {
  const isNew = !m;
  m = m || { id: uid(), type: 'fact', content: '', keywords: [], pinned: true, source: 'user', createdAt: Date.now() };
  host.innerHTML = `<div class="mem-form card">
    <select id="mf-type">${Object.entries(TYPE_LABEL).map(([k, l]) => `<option value="${k}" ${m.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <textarea id="mf-content" rows="3" placeholder="예: {{user}}는 고양이 알레르기가 있다.">${esc(m.content)}</textarea>
    <input id="mf-keys" value="${esc((m.keywords || []).join(', '))}" placeholder="키워드 (쉼표로 구분, 선택)">
    <label class="check"><input type="checkbox" id="mf-pin" ${m.pinned ? 'checked' : ''}> 고정 (항상 AI에게 전달)</label>
    <div class="row-end"><button class="btn sm" id="mf-cancel">취소</button><button class="btn sm primary" id="mf-save">${isNew ? '추가' : '저장'}</button></div></div>`;
  host.querySelector('#mf-content').focus();
  host.querySelector('#mf-cancel').onclick = () => { host.innerHTML = ''; };
  host.querySelector('#mf-save').onclick = async () => {
    const content = host.querySelector('#mf-content').value.trim();
    if (!content) { toast('내용을 입력하세요.', 'error'); return; }
    Object.assign(m, { content, type: host.querySelector('#mf-type').value, keywords: splitList(host.querySelector('#mf-keys').value), pinned: host.querySelector('#mf-pin').checked });
    m.chatId = m.chatId || chatId;
    await store.saveMemory(m);
    host.innerHTML = '';
    done();
  };
}

// =============================================================
// 2) 채팅방 설정
// =============================================================
async function settingsPanel(body, { S, onChanged, close }) {
  const [personas, userChars, worlds] = await Promise.all([store.listPersonas(), store.listCharacters(), store.listWorlds()]);
  const chars = [builtinChar('bi:narrator'), ...metMains(), ...metMinors(), ...userChars];
  await store.preloadImages(chars.map((c) => c.avatar));
  const ch = S.chat;
  const g = ch.group || { mode: 'auto', autoReplies: 1 };
  body.innerHTML = `
    <section>
      <label class="field"><span>채팅방 이름</span><input id="cs-title" value="${esc(ch.title || '')}" placeholder="비워두면 캐릭터 이름"></label>
      <label class="field"><span>내 페르소나</span><select id="cs-persona"><option value="">(없음: "사용자")</option>
        ${personas.map((p) => `<option value="${p.id}" ${p.id === ch.personaId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    </section>
    <section>
      <h4>참여 캐릭터</h4>
      <div class="checks">${chars.map((c) => `<label class="check av-check"><input type="checkbox" class="cs-char" value="${c.id}" ${ch.characterIds.includes(c.id) ? 'checked' : ''}> ${avatarHTML(c.avatar, c.name, 24)} ${esc(c.name)}</label>`).join('')}</div>
      <div id="cs-group" class="${ch.characterIds.length > 1 ? '' : 'hidden'}">
        <label class="field"><span>그룹 채팅 발언 방식</span><select id="cs-mode">
          <option value="auto" ${g.mode === 'auto' ? 'selected' : ''}>자동 (이름이 불린 캐릭터 → 오래 말하지 않은 캐릭터)</option>
          <option value="roundrobin" ${g.mode === 'roundrobin' ? 'selected' : ''}>순서대로 돌아가며</option>
          <option value="manual" ${g.mode === 'manual' ? 'selected' : ''}>직접 선택 (메시지 보낸 뒤 캐릭터를 눌러 발언)</option>
        </select></label>
        <label class="field"><span>메시지 하나에 응답할 캐릭터 수</span><input type="number" id="cs-replies" min="1" max="10" value="${g.autoReplies || 1}"></label>
      </div>
    </section>
    <section>
      <h4>이 채팅방 전용 AI 모델</h4>
      <div id="cs-model"></div>
    </section>
    <section>
      <label class="field"><span>채팅방 전용 지침 (작가 노트)</span>
        <textarea id="cs-note" rows="4" placeholder="예: 지금은 비 오는 밤의 숲속. 긴장감 있는 분위기로.">${esc(ch.authorNote || '')}</textarea>
        <small>이 채팅방에서만 AI에게 매번 전달됩니다. 현재 상황이나 원하는 전개를 적어 두세요.</small></label>
      <h4>추가 세계관</h4>
      <div class="checks">${worlds.length ? worlds.map((w) => `<label class="check"><input type="checkbox" class="cs-world" value="${w.id}" ${(ch.worldIds || []).includes(w.id) ? 'checked' : ''}> ${esc(w.name)}</label>`).join('') : '<span class="muted small">세계관이 없습니다.</span>'}</div>
      <p class="muted small">캐릭터에 연결된 세계관은 자동으로 포함됩니다.</p>
    </section>
    <section><h4>채팅 배경</h4><div id="cs-bg"></div></section>
    <div class="row-end sticky-bottom"><button class="btn primary" id="cs-save">${icon('check', 16)} 저장</button></div>
    <section>
      <h4>내보내기</h4>
      <div class="btn-row">
        <button class="btn sm" data-exp="txt">${icon('download', 14)} 텍스트</button>
        <button class="btn sm" data-exp="md">${icon('download', 14)} Markdown</button>
        <button class="btn sm" data-exp="json">${icon('download', 14)} JSON (다시 가져오기 가능)</button>
      </div>
    </section>
    <section class="danger-zone"><button class="btn danger ghost" id="cs-delete">${icon('trash', 16)} 채팅방 삭제</button></section>`;

  const mp = modelPicker(body.querySelector('#cs-model'), ch.modelOverride, { allowInherit: true, inheritLabel: '캐릭터/기본 설정 사용' });
  let bg = ch.bg;
  await imagePicker(body.querySelector('#cs-bg'), { imageId: ch.bg, shape: 'wide', maxSize: 1600, onChange: (id) => { bg = id; } });
  body.querySelectorAll('.cs-char').forEach((x) => x.onchange = () => {
    body.querySelector('#cs-group').classList.toggle('hidden', body.querySelectorAll('.cs-char:checked').length < 2);
  });

  body.querySelector('#cs-save').onclick = async () => {
    const ids = [...body.querySelectorAll('.cs-char:checked')].map((x) => x.value);
    if (!ids.length) { toast('캐릭터를 한 명 이상 선택하세요.', 'error'); return; }
    // 기존 순서 유지 + 새로 추가된 캐릭터는 뒤에
    ch.characterIds = [...ch.characterIds.filter((id) => ids.includes(id)), ...ids.filter((id) => !ch.characterIds.includes(id))];
    Object.assign(ch, {
      title: body.querySelector('#cs-title').value.trim(),
      personaId: body.querySelector('#cs-persona').value,
      group: { mode: body.querySelector('#cs-mode').value, autoReplies: Math.max(1, +body.querySelector('#cs-replies').value || 1) },
      modelOverride: mp.get(),
      authorNote: body.querySelector('#cs-note').value,
      worldIds: [...body.querySelectorAll('.cs-world:checked')].map((x) => x.value),
      bg,
    });
    await store.save('chats', ch);
    await store.cleanupOrphanImages();
    toast('저장했습니다.', 'success');
    await onChanged('reload');
  };
  body.querySelectorAll('[data-exp]').forEach((b) => b.onclick = () => exportChat(ch, b.dataset.exp));
  body.querySelector('#cs-delete').onclick = async () => {
    if (await confirmDialog('이 채팅방과 모든 메시지, 기억을 삭제할까요? 되돌릴 수 없습니다.', { danger: true, okLabel: '삭제' })) {
      close(); await store.deleteChat(ch.id); toast('삭제했습니다.'); navigate('/');
    }
  };
}

// =============================================================
// 3) 프롬프트 확인
// =============================================================
function promptPanel(body, { buildPreview }) {
  const { prompt, gen, speaker } = buildPreview();
  const d = prompt.debug;
  const total = d.systemTokens + d.historyTokens;
  const cost = calcCost(gen.providerId, gen.model, total, gen.maxTokens);
  body.innerHTML = `
    <section>
      <div class="stat-row">
        <div class="stat"><b>${total.toLocaleString()}</b><span>입력 토큰(추정)</span></div>
        <div class="stat"><b>${d.historyCount}</b><span>보낼 대화 / 전체 ${d.totalMessages}</span></div>
        <div class="stat"><b>${cost != null ? formatUSD(cost) : '—'}</b><span>1회 최대 예상 비용</span></div>
      </div>
      <p class="muted small">다음 응답 화자: <b>${esc(speaker?.name || '')}</b> · 모델: ${esc(gen.model || '미설정')}${cost == null ? ' · 비용을 보려면 설정 › 사용량에서 모델 가격을 입력하세요.' : ''}</p>
      <p class="muted small">입력창에 쓴 내용이 있으면 그것을 보낸다고 가정하고 계산합니다. 로어북과 관련 기억은 최근 대화의 키워드에 따라 달라집니다.</p>
    </section>
    <section>
      <h4>시스템 프롬프트 구성</h4>
      ${d.sections.map((s) => `<details class="psec ${s.hidden ? 'locked' : ''}"><summary><span>${s.hidden ? '🔒 ' : ''}${esc(s.title)}</span><span class="muted small">${s.dyn ? '' : '고정 · '}${s.tokens} 토큰</span></summary><pre>${s.hidden
        ? '숨겨진 설정입니다. (이 세계의 비밀은 이야기 속에서 직접 알아내세요!)'
        : s.lines ? esc(s.lines.map((l) => l.hidden ? `- 🔒 숨겨진 항목 (${l.title.split(' › ').pop()})` : `- ${l.text}`).join('\n')) : esc(s.text)}</pre></details>`).join('')}
      <p class="muted small">"고정" 섹션은 매번 같은 내용이라 프롬프트 캐싱으로 두 번째 요청부터 비용이 크게 줄어듭니다(지원 서비스 한정).</p>
    </section>
    <section>
      <h4>대화 기록 (${d.historyCount}개, 약 ${d.historyTokens} 토큰)</h4>
      <div class="phist">${prompt.messages.map((m) => `<div class="ph ${m.role}"><b>${m.role === 'user' ? 'user' : 'assistant'}</b><pre>${esc(m.content.length > 600 ? m.content.slice(0, 600) + ' …' : m.content)}</pre></div>`).join('')}</div>
    </section>`;
}
