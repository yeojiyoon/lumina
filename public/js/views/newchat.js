// =============================================================
// views/newchat.js — 새 이야기(채팅방) 만들기: 서술자 / 만난 인물 / 직접 만든 캐릭터
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML, toast } from '../ui.js';
import { esc, fillVars } from '../utils.js';
import { navigate } from '../main.js';
import { builtinChar, metMains, metMinors, getCharacters, allMains } from '../game/chars.js';
import { game, saveGame } from '../game/state.js';

export async function render(el, [preselectId]) {
  const [userChars, personas, worlds] = await Promise.all([store.listCharacters(), store.listPersonas(), store.listWorlds()]);
  const narrator = builtinChar('bi:narrator');
  const mains = metMains();
  const minors = metMinors();
  const unmet = allMains().length - mains.length;
  await store.preloadImages([narrator, ...mains, ...minors, ...userChars].map((c) => c.avatar));
  const pre = preselectId ? decodeURIComponent(preselectId) : '';
  const selected = new Set(pre ? [pre] : []);
  const s = store.settings();

  const pick = (c) => `<button type="button" class="pick ${selected.has(c.id) ? 'on' : ''}" data-id="${esc(c.id)}">
      ${avatarHTML(c.avatar, c.name, 56)}<b>${esc(c.name)}</b><small>${esc(c.tagline || '')}</small>
      <span class="pick-check">${icon('check', 16)}</span></button>`;

  el.innerHTML = `
    <div class="page narrow">
      <header class="page-head"><a href="#/" class="icon-btn back-btn" aria-label="뒤로">${icon('back')}</a><h2>새 이야기</h2></header>
      <p class="muted">함께할 인물을 고르세요. 두 명 이상이면 그룹 대화가 됩니다. <b>서술자</b>를 고르면 세계 전체를 무대로 한 이야기 모드가 됩니다.</p>
      <h4 class="sec-title">이야기 모드</h4>
      <div class="pick-grid">${pick(narrator)}</div>
      <h4 class="sec-title">만난 인물 <span class="muted small">${mains.length}명${unmet ? ` · 아직 만나지 못한 인물 ${unmet}명 (지도에서 탐험하며 만날 수 있음)` : ''}</span></h4>
      <div class="pick-grid">${mains.map(pick).join('')}</div>
      ${minors.length ? `<details class="adv"><summary>주변 인물 ${minors.length}명</summary><div class="pick-grid">${minors.map(pick).join('')}</div></details>` : ''}
      ${userChars.length ? `<h4 class="sec-title">내가 만든 캐릭터</h4><div class="pick-grid">${userChars.map(pick).join('')}</div>` : ''}
      <div class="form-grid">
        <label class="field"><span>나 (페르소나)</span>
          <select id="nc-persona"><option value="">(이름 없는 모험가)</option>
          ${personas.map((p) => `<option value="${p.id}" ${p.id === s.defaultPersonaId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label class="field"><span>이야기 제목 (선택)</span><input id="nc-title" placeholder="비워두면 인물 이름"></label>
      </div>
      ${worlds.length ? `<details class="adv"><summary>직접 만든 세계관 연결</summary>
        ${worlds.map((w) => `<label class="check"><input type="checkbox" value="${w.id}" class="nc-world"> ${esc(w.name)}</label>`).join('')}</details>` : ''}
      <div class="actions-row"><button class="btn primary lg" id="nc-start">${icon('flame', 18)} 이야기 시작</button></div>
    </div>`;

  el.querySelectorAll('.pick').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.id;
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    el.querySelectorAll(`.pick[data-id="${CSS.escape(id)}"]`).forEach((x) => x.classList.toggle('on', selected.has(id)));
  }));
  el.querySelector('#nc-start').addEventListener('click', async () => {
    if (!selected.size) { toast('인물을 한 명 이상 선택해 주세요.', 'error'); return; }
    const chat = await createChat({
      characterIds: [...selected], personaId: el.querySelector('#nc-persona').value,
      title: el.querySelector('#nc-title').value.trim(),
      worldIds: [...el.querySelectorAll('.nc-world:checked')].map((x) => x.value),
    });
    navigate('/chat/' + chat.id);
  });
}

/** 채팅방 생성 + 첫 인사 메시지 */
export async function createChat({ characterIds, personaId = '', title = '', worldIds = [], greetingIndex = 0 }) {
  const chars = await getCharacters(characterIds);
  const persona = personaId ? await store.getOne('personas', personaId) : null;
  const chat = store.newChat({ characterIds, personaId, title, worldIds });
  let order = Date.now();
  let preview = '';
  for (const c of chars) {
    const greets = [c.greeting, ...(c.altGreetings || [])].filter((g) => g && g.trim());
    if (!greets.length) continue;
    const vars = { char: c.name, user: persona?.name || '모험가' };
    const swipes = (chars.length === 1 ? greets : [greets[0]]).map((g) => ({ content: fillVars(g, vars), createdAt: Date.now() }));
    const idx = chars.length === 1 ? Math.min(greetingIndex, swipes.length - 1) : 0;
    const m = store.newMessage({ chatId: chat.id, role: 'assistant', characterId: c.id, swipes, swipeIndex: idx, order: order++, greeting: true });
    await store.saveMessage(m);
    preview = swipes[idx].content;
  }
  chat.preview = preview.replace(/[*_~`#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  await store.save('chats', chat);
  game().lastChatId = chat.id;
  await saveGame();
  return chat;
}
