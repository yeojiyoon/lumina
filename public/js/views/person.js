// =============================================================
// views/person.js — 인물 프로필 (공개 정보 + 호감도로 알게 된 사실만 표시)
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML, toast, modal } from '../ui.js';
import { esc } from '../utils.js';
import { navigate } from '../main.js';
import { content, setCharMod, charMod, item } from '../game/content.js';
import { game, saveGame, isMet, aff, affLevel, relationVisible, charAvailable, inventoryList, giveGift, isMinorMet } from '../game/state.js';
import { builtinChar } from '../game/chars.js';
import { imagePicker } from '../forms.js';
import { talkTo } from './map.js';

const ROLE = { knight: '전위 · 검', mage: '후위 · 마법', healer: '치유', rogue: '기습 · 궁술' };

export async function render(el, [pid]) {
  const C = content();
  const minor = pid.startsWith('m:');
  const raw = minor ? C.minorMap.get(pid.slice(2)) : C.charMap.get(pid);
  const fullId = minor ? 'bi:' + pid : 'bi:' + pid;
  if (!raw || (!minor && !(isMet(raw.id) && charAvailable(raw))) || (minor && !isMinorMet(raw.id))) {
    el.innerHTML = `<div class="page"><div class="empty"><h3>아직 알지 못하는 인물입니다</h3><a class="btn" href="#/people">인물 도감</a></div></div>`;
    return;
  }
  const bc = builtinChar(fullId);
  await store.preloadImages([bc.avatar]);

  const draw = async () => {
    const g = game();
    const v = minor ? 0 : aff(raw.id), l = affLevel(v);
    const reveals = minor ? [] : raw.reveals || [];
    const rels = minor ? [] : C.relations.filter((r) => (r[0] === raw.id || r[1] === raw.id) && relationVisible(r));
    const mod = charMod(fullId);
    el.innerHTML = `<div class="page narrow person">
      <header class="page-head"><a href="#/people${minor ? '/minor' : ''}" class="icon-btn back-btn" style="display:inline-grid" aria-label="뒤로">${icon('back')}</a><h2>${esc(raw.name)}</h2></header>
      <section class="card profile">
        <div id="pf-av"></div>
        <div class="grow">
          <p class="title-line">${esc(minor ? raw.role : raw.title)}</p>
          ${minor ? '' : `<p class="muted small">${esc(raw.house)} · ${esc(raw.gender)}${raw.age ? ` · ${raw.age}세` : ''}</p>`}
          <p class="lore-text">${esc(minor ? raw.look : raw.public.look)}</p>
          ${minor ? '' : `<p>${esc(raw.public.intro)}</p>`}
        </div>
      </section>
      ${minor ? '' : `<section class="card">
        <div class="card-head"><h3>${icon('heart', 18)} 호감도</h3><b class="aff-num">${v} · ${l.label}</b></div>
        <div class="aff-bar big ${v < 0 ? 'neg' : ''}"><b style="width:${Math.abs(v)}%"></b></div>
        <p class="muted small">대화, 선물, 함께한 사건으로 변합니다. 높아질수록 이 인물에 대해 더 많이 알게 됩니다.</p>
        <h4>알게 된 사실</h4>
        <ul class="facts">${reveals.map((r) => v >= r.at ? `<li>${esc(r.text)}</li>` : `<li class="locked">🔒 호감도 ${r.at}에 알 수 있다</li>`).join('')}</ul>
        ${rels.length ? `<h4>알려진 관계</h4><ul class="facts">${rels.map(([a, b, label, hidden]) => { const o = C.charMap.get(a === raw.id ? b : a); return `<li>${hidden ? '✦ ' : ''}<a href="#/person/${o.id}">${esc(o.name)}</a> — ${esc(label)}</li>`; }).join('')}</ul>` : ''}
      </section>`}
      <div class="btn-row">
        <button class="btn primary" id="talk">${icon('chat', 16)} 대화하기</button>
        ${minor ? '' : `<button class="btn" id="gift">${icon('gift', 16)} 선물하기</button>`}
        ${!minor && raw.combat ? `<button class="btn" id="comp" ${v < 40 ? 'disabled' : ''}>${icon('sword', 16)} ${g.companion === raw.id ? '동행 해제' : '동행 요청'}</button>` : ''}
      </div>
      ${!minor && raw.combat ? `<p class="muted small">전투 역할: ${ROLE[raw.combat.role]}. 호감도 40 이상이면 전투에 함께할 수 있다.${g.companion === raw.id ? ' (현재 동행 중)' : ''}</p>` : ''}
      <details class="card adv"><summary>내가 덧붙이는 설정 (선택)</summary>
        <p class="muted small">이 인물에 대해 이야기에 반영하고 싶은 내용을 적으면 AI에게 함께 전달됩니다. (예: "나를 \'선배\'라고 부른다", "우리는 지난 축제에서 함께 춤을 췄다")</p>
        <textarea id="ainote" rows="3">${esc(mod.aiNote || '')}</textarea>
        <div class="row-end"><button class="btn sm primary" id="save-note">저장</button></div>
      </details>
    </div>`;
    await imagePicker(el.querySelector('#pf-av'), { imageId: bc.avatar, size: 128, maxSize: 640, onChange: async (id) => { await setCharMod(fullId, { avatar: id }); await store.cleanupOrphanImages(); store.emit('characters', null); } });
    el.querySelector('#talk').onclick = () => talkTo(fullId);
    el.querySelector('#save-note').onclick = async () => { await setCharMod(fullId, { aiNote: el.querySelector('#ainote').value.trim() }); toast('저장했습니다.', 'success'); };
    el.querySelector('#comp')?.addEventListener('click', async () => {
      g.companion = g.companion === raw.id ? null : raw.id; await saveGame();
      toast(g.companion ? `${raw.name}이(가) 동행한다.` : '동행을 해제했다.', 'success'); draw();
    });
    el.querySelector('#gift')?.addEventListener('click', async () => {
      const gifts = inventoryList().filter((x) => x.it.gift);
      if (!gifts.length) { toast('가진 선물이 없습니다. 로지의 골동품점 등에서 살 수 있어요.', 'info'); return; }
      let pick = null;
      const ok = await modal({ title: `${raw.name}에게 선물`, body: `<div class="gift-list">${gifts.map((x, k) => `<label class="gift-opt"><input type="radio" name="gf" value="${x.it.id}" ${k === 0 ? 'checked' : ''}><b>${esc(x.it.name)}</b> <span class="muted small">×${x.qty} · ${esc(x.it.desc)}</span></label>`).join('')}</div>`,
        actions: [{ label: '취소', value: false }, { label: '선물하기', value: true, kind: 'primary', onClick: (m) => { pick = m.querySelector('input[name=gf]:checked')?.value; } }] });
      if (!ok || !pick) return;
      const r = giveGift(raw.id, pick);
      await saveGame();
      const feel = { love: '눈이 반짝인다! 무척 기쁜 모양이다', like: '기뻐하는 것 같다', neutral: '고맙다며 받는다', hate: '애매한 표정으로 받는다' }[r.kind];
      toast(`${raw.name}: ${feel} (호감도 ${r.delta > 0 ? '+' : ''}${r.delta})`, r.delta > 0 ? 'success' : 'info', 4000);
      // 가장 최근 1:1 대화에 사건으로 기록
      const chats = await store.listChats();
      const ex = chats.find((c) => c.characterIds.length === 1 && c.characterIds[0] === fullId);
      const p = store.settings().defaultPersonaId ? await store.getOne('personas', store.settings().defaultPersonaId) : null;
      if (ex) await store.saveMessage(store.newMessage({ chatId: ex.id, role: 'narrator', swipes: [{ content: `[${p?.name || '모험가'}이(가) ${raw.name}에게 '${item(pick).name}'을(를) 선물했다.]`, createdAt: Date.now() }] }));
      draw();
    });
  };
  await draw();
}
export { navigate };
