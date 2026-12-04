// =============================================================
// views/chat.js — 채팅 화면
//  - 1:1 / 그룹 채팅, 스트리밍 응답, 응답 중단
//  - 메시지 수정·삭제·복사, 재생성(여러 버전 중 선택), 이어쓰기, 분기, 되돌리기
//  - AI가 먼저 진행, 사용자 응답 대신 생성(대리 응답), 상황 설명 추가
//  - 기억 패널, 채팅방 설정, 프롬프트 확인
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML, toast, popupMenu, confirmDialog, copyText, autoGrow, modal } from '../ui.js';
import { esc, formatTime, uid } from '../utils.js';
import { renderMarkdown, renderNarration } from '../markdown.js';
import { buildPrompt, stripNamePrefix } from '../prompt.js';
import { generate, resolveModel, LLMError } from '../llm.js';
import { maybeAutoSummarize } from '../memory.js';
import { navigate } from '../main.js';
import { titleOf } from './sidebar.js';
import { openDrawer } from './chat-panels.js';
import { getCharacters, getWorld, isBuiltin, rawId, affInfo, allMains } from '../game/chars.js';
import { stripTags, parseTags, syncMessageEffects, revertMessageEffects, detectMeetings } from '../game/tags.js';
import { game, saveGame, markMet, inventoryList, giveGift, charAvailable } from '../game/state.js';
import { findMonster } from '../game/combat.js';
import { item as getItem } from '../game/content.js';
import { pickModelSheet } from './model-sheet.js';
import { splitEnsemble, speakersOf, nameKeys } from '../ensemble.js';
import { sfx, setScene, audioSettings } from '../audio.js';
import { normalizeReply } from '../format.js';
import { formatKRW, budgetStatus } from '../budget.js';

const PAGE = 80;

/** 전투 결과를 대화 기록용 문장으로 (AI가 다음 응답에서 참고) */
export function battleNote(b, user) {
  if (b.over === 'win') return `[전투 기록] ${user}이(가) ${b.m.name}을(를) 쓰러뜨렸다.${b.result?.chapterUp ? ' 이야기가 새로운 장으로 넘어갔다.' : ''}`;
  if (b.over === 'lose') return `[전투 기록] ${user}은(는) ${b.m.name}에게 패배해 쓰러졌다. 정신을 차려 보니 학원 의무실이다.`;
  return `[전투 기록] ${user}은(는) ${b.m.name}에게서 도망쳤다.`;
}

export async function render(el, [chatId]) {
  const chat = await store.getOne('chats', chatId);
  if (!chat) { el.innerHTML = `<div class="page"><div class="empty"><h3>채팅방을 찾을 수 없습니다</h3><a class="btn" href="#/">처음으로</a></div></div>`; return; }

  // ---------- 상태 ----------
  const S = {
    chat, messages: [], characters: [], persona: null, worlds: [], memories: [],
    generating: false, abort: null, showCount: PAGE, disposed: false,
  };

  async function loadContext() {
    S.characters = await getCharacters(S.chat.characterIds);
    S.persona = S.chat.personaId ? await store.getOne('personas', S.chat.personaId) : null;
    const worldIds = new Set([...(S.chat.worldIds || []), ...S.characters.flatMap((c) => c.worldIds || [])]);
    S.worlds = (await Promise.all([...worldIds].map((id) => getWorld(id)))).filter(Boolean);
    S.memories = await store.getMemories(S.chat.id);
    // 등장할 수 있는 인물 전체: 이 채팅방 인물 + (지금 장까지 열린) 내장 주요 인물 + 내가 만든 캐릭터
    const seen = new Set();
    S.pool = [...S.characters, ...allMains().filter((c) => charAvailable(c.raw)), ...(await store.listCharacters())]
      .filter((c) => !seen.has(c.id) && seen.add(c.id));
    await store.preloadImages([...S.pool.map((c) => c.avatar), S.persona?.avatar, S.chat.bg, ...S.characters.map((c) => c.bg)]);
  }
  await loadContext();
  S.messages = await store.getMessages(chatId);

  const isGroup = () => S.characters.length > 1;
  const charById = (id) => S.characters.find((c) => c.id === id) || S.pool.find((c) => c.id === id);
  // 자동 등장: 대화 흐름에 맞는 인물이 알아서 나와 말함 (채팅방 설정에서 끌 수 있음)
  const autoCast = () => S.chat.autoCast !== false;
  const useEnsemble = () => autoCast() || isGroup();
  const SCENE_KEEP = 6; // 마지막으로 말한 뒤 이 턴 수 동안은 "장면에 있는 인물"로 유지

  /** 이번 응답에서 연기할 인물: 채팅방 인물 + 최근 언급된 인물 + 방금까지 장면에 있던 인물 (추가 최대 4명) */
  function castActors(history, pending = '') {
    if (!autoCast()) return S.characters;
    const baseIds = new Set(S.characters.map((c) => c.id));
    const recent = [...history.slice(-4).map((m) => stripTags(store.msgText(m))), pending].join('\n');
    const scene = S.chat.scene || {}, turn = S.chat.sceneTurn || 0;
    const cands = S.pool.filter((c) => !baseIds.has(c.id) && !c.narrator);
    const mentioned = cands.filter((c) => nameKeys(c).some((k) => k.length >= 2 && recent.includes(k)));
    const inScene = cands.filter((c) => scene[c.id] !== undefined && turn - scene[c.id] < SCENE_KEEP).sort((a, b) => scene[b.id] - scene[a.id]);
    const extras = [...new Set([...mentioned, ...inScene])].slice(0, 4);
    return [...S.characters, ...extras];
  }
  /** 응답에서 말한 인물을 "장면에 있는 인물"로 기록 */
  async function updateScene(text) {
    if (!autoCast()) return;
    const baseIds = new Set(S.characters.map((c) => c.id));
    const turn = (S.chat.sceneTurn || 0) + 1;
    const scene = { ...(S.chat.scene || {}) };
    for (const c of speakersOf(stripTags(text), S.pool)) if (!baseIds.has(c.id) && !c.narrator) scene[c.id] = turn;
    for (const [id, t] of Object.entries(scene)) if (turn - t >= SCENE_KEEP + 2) delete scene[id];
    S.chat.scene = scene; S.chat.sceneTurn = turn;
    await store.save('chats', S.chat);
  }
  const sceneExtras = () => {
    const scene = S.chat.scene || {}, turn = S.chat.sceneTurn || 0;
    const baseIds = new Set(S.characters.map((c) => c.id));
    return Object.entries(scene).filter(([id, t]) => !baseIds.has(id) && turn - t < SCENE_KEEP).sort((a, b) => b[1] - a[1]).map(([id]) => charById(id)).filter(Boolean);
  };
  const userName = () => S.persona?.name || '나';

  // ---------- 레이아웃 ----------
  el.innerHTML = `
    <div class="chat">
      <div class="chat-bg"></div>
      <header class="chat-head">
        <a href="#/" class="icon-btn back-btn" aria-label="채팅 목록">${icon('back')}</a>
        <div class="ch-who"></div>
        <div class="ch-actions">
          <button class="icon-btn" data-panel="memory" title="기억" aria-label="기억">${icon('brain')}</button>
          <button class="icon-btn" data-panel="settings" title="채팅방 설정" aria-label="채팅방 설정">${icon('sliders')}</button>
          <button class="icon-btn" data-panel="prompt" title="프롬프트 확인" aria-label="프롬프트 확인">${icon('eye')}</button>
        </div>
      </header>
      <div class="msgs" id="msgs" aria-live="polite"></div>
      <div class="composer">
        <div class="speakers hidden" id="speakers"></div>
        <div class="comp-row">
          <button class="icon-btn" id="tools" title="도구" aria-label="도구">${icon('wand')}</button>
          <textarea id="input" rows="1" placeholder="메시지 입력…" aria-label="메시지 입력"></textarea>
          <button class="send-btn" id="send" aria-label="보내기">${icon('send', 20)}</button>
        </div>
      </div>
    </div>`;

  const msgsEl = el.querySelector('#msgs');
  const input = el.querySelector('#input');
  const sendBtn = el.querySelector('#send');
  const fit = autoGrow(input, 200);

  // 작성 중인 글 임시 저장 (다른 화면에 갔다 와도 유지)
  const draftKey = 'lumina-draft-' + chatId;
  input.value = sessionStorage.getItem(draftKey) || '';
  fit();
  input.addEventListener('input', () => sessionStorage.setItem(draftKey, input.value));

  function drawHeader() {
    const cs = S.characters;
    const m = resolveModel({ chat: S.chat, character: cs[0] });
    const prov = store.getProvider(m.providerId);
    el.querySelector('.ch-who').innerHTML = `
      <span class="av-stack">${cs.slice(0, 3).map((c) => avatarHTML(c.avatar, c.name, cs.length > 1 ? 30 : 38)).join('') || avatarHTML('', '?', 38)}${sceneExtras().slice(0, 3).map((c) => `<span class="scene-av" title="지금 장면에 있는 인물: ${esc(c.name)}">${avatarHTML(c.avatar, c.name, 24)}</span>`).join('')}</span>
      <span class="ch-title"><b>${esc(titleOf({ ch: S.chat, members: cs }))}</b>
      <small>${cs.length === 1 && cs[0].tier === 'main' ? `<span class="aff-mini" title="호감도">${icon('heart', 12)} ${affInfo(cs[0].id).value} · ${affInfo(cs[0].id).level.label}</span> · ` : ''}<button class="model-chip" id="model-chip" title="모델 바꾸기 (대화는 그대로 이어집니다)">${m.model ? esc(m.model) : '<span class="warn">모델 미설정</span>'} ${icon('down', 11)}</button>${S.persona ? ' · ' + esc(S.persona.name) : ''}</small></span>`;
    el.querySelector('#model-chip').onclick = (e) => { e.stopPropagation(); quickModel(); };
    const bgId = S.chat.bg || (cs.length === 1 ? cs[0].bg : '');
    const bgUrl = store.cachedImageURL(bgId);
    el.querySelector('.chat').classList.toggle('has-bg', !!bgUrl);
    el.querySelector('.chat-bg').style.backgroundImage = bgUrl ? `url(${bgUrl})` : '';
  }

  // 그룹 채팅에서 누가 말할지는 AI가 정한다 (직접 고르는 버튼 없음)
  function drawSpeakers() { el.querySelector('#speakers')?.classList.add('hidden'); }

  // ---------- 메시지 렌더링 ----------
  function nameOf(m) {
    if (m.role === 'user') return userName();
    if (m.role === 'narrator') return '상황';
    return charById(m.characterId)?.name || '(삭제된 캐릭터)';
  }
  function avatarOf(m) {
    if (m.role === 'user') return avatarHTML(S.persona?.avatar, userName(), 38);
    if (m.role === 'narrator') return `<span class="avatar avatar-sys" style="width:38px;height:38px">${icon('book', 18)}</span>`;
    const c = charById(m.characterId);
    if (c?.narrator && !c.avatar) return `<span class="avatar avatar-sys" style="width:38px;height:38px">${icon('book', 18)}</span>`;
    return avatarHTML(c?.avatar, c?.name || '?', 38);
  }

  /** 화면 표시용 형식 보정 (AI 응답만, 원문은 그대로 둠) */
  function tidy(text, m) {
    if (m.role !== 'assistant') return text;
    try { return normalizeReply(text, { speaker: charById(m.characterId), characters: m.ensemble ? S.pool : S.characters, ensemble: !!m.ensemble }); } catch { return text; }
  }

  /** 서술자(이야기 모드)의 응답인지 — 서술자 메시지는 책 페이지처럼, 인물 대사는 이름표로 구분해 표시 */
  const isNarr = (m) => m.role === 'assistant' && !!charById(m.characterId)?.narrator;

  /**
   * 여러 인물 응답 표시: "@이름"으로 나뉜 부분마다 그 인물의 프로필 사진·이름이 달린 말풍선
   * (서술자 부분은 책 페이지 형식, 참여자가 아닌 인물은 이름 첫 글자 아바타)
   */
  function renderEnsemble(text, ts, streaming = false) {
    const segs = splitEnsemble(text, S.pool);
    if (!segs.length) return streaming ? '' : '';
    return segs.map((g, i) => {
      const c = g.c;
      if (c?.narrator || g.scene) {
        return `<div class="ens-seg narr">${c ? `<div class="msg-name"><b>${esc(c.name)}</b></div>` : ''}<div class="seg-bubble">${renderNarration(g.text)}</div></div>`;
      }
      const av = c ? avatarHTML(c.avatar, c.name, 34) : avatarHTML('', g.name, 34);
      return `<div class="ens-seg">
        <div class="msg-av">${av}</div>
        <div class="seg-body"><div class="msg-name"><b>${esc(c?.name || g.name)}</b>${i === 0 && ts ? `<time>${formatTime(ts)}</time>` : ''}</div>
        <div class="seg-bubble">${renderMarkdown(g.text)}</div></div></div>`;
    }).join('');
  }

  function msgHTML(m, idx) {
    const sw = m.swipes || [];
    const cur = sw[m.swipeIndex] || { content: '' };
    const lastAssistant = idx === S.messages.length - 1 && m.role === 'assistant';
    const showSwipe = m.role === 'assistant' && (sw.length > 1 || lastAssistant);
    const meta = cur.meta;
    const narr = isNarr(m);
    const ens = !!m.ensemble;
    return `<div class="msg ${m.role} ${narr ? 'narr' : ''} ${ens ? 'ensemble' : ''} ${m.hidden ? 'hidden-msg' : ''}" data-id="${m.id}">
      ${ens ? '' : `<div class="msg-av">${avatarOf(m)}</div>`}
      <div class="msg-body">
        ${ens ? (m.hidden ? '<div class="msg-name"><i class="tag">AI 제외</i></div>' : '') : `<div class="msg-name"><b>${esc(nameOf(m))}</b><time>${formatTime(cur.createdAt || m.createdAt)}</time>${m.hidden ? '<i class="tag">AI 제외</i>' : ''}</div>`}
        <div class="msg-content md">${ens ? renderEnsemble(tidy(stripTags(cur.content), m), cur.createdAt || m.createdAt) : (narr ? renderNarration : renderMarkdown)(tidy(stripTags(cur.content), m))}</div>
        ${effectChips(cur.meta?.effects, m.id)}
        <div class="msg-foot">
          ${showSwipe ? `<span class="swipe">
            <button class="icon-btn xs" data-act="prev" ${m.swipeIndex <= 0 ? 'disabled' : ''} aria-label="이전 버전">${icon('left', 16)}</button>
            <span class="small">${m.swipeIndex + 1}/${sw.length}</span>
            <button class="icon-btn xs" data-act="next" aria-label="${m.swipeIndex >= sw.length - 1 && lastAssistant ? '새 버전 생성' : '다음 버전'}" ${m.swipeIndex >= sw.length - 1 && !lastAssistant ? 'disabled' : ''}>${icon('right', 16)}</button>
          </span>` : ''}
          <span class="msg-meta small">${meta ? esc(`${meta.model || ''}${meta.output ? ` · ${meta.estimated ? '≈' : ''}${meta.input}+${meta.output} 토큰` : ''}`) + (meta.cost != null && meta.output ? ` · <span class="cost" title="예상 비용">${formatKRW(meta.cost)}</span>` : '') + (meta.fellBack ? ' · <span class="fb" title="예산을 다 써서 무료 모델로 답함">무료 전환</span>' : '') : ''}</span>
          <span class="msg-tools">
            <button class="icon-btn xs" data-act="copy" title="복사" aria-label="복사">${icon('copy', 16)}</button>
            <button class="icon-btn xs" data-act="edit" title="수정" aria-label="수정">${icon('edit', 16)}</button>
            ${lastAssistant ? `<button class="icon-btn xs" data-act="regen" title="다시 생성" aria-label="다시 생성">${icon('refresh', 16)}</button>` : ''}
            <button class="icon-btn xs" data-act="more" title="더보기" aria-label="더보기">${icon('more', 16)}</button>
          </span>
        </div>
      </div>
    </div>`;
  }

  function effectChips(effects, mid) {
    if (!effects?.length) return '';
    return `<div class="fx-row">${effects.map((e, i) => {
      if (e.type === 'aff') return `<span class="fx ${e.delta > 0 ? 'up' : 'down'}">${icon('heart', 12)} ${esc(e.name)} ${e.delta > 0 ? '+' : ''}${e.delta}</span>`;
      if (e.type === 'coin') return `<span class="fx coin">${icon('coin', 12)} ${e.n > 0 ? '+' : ''}${e.n}</span>`;
      if (e.type === 'skill') return `<span class="fx skill">${icon('flame', 12)} 기술 습득: ${esc(e.name)}</span>`;
      if (e.type === 'battle') return e.done ? `<span class="fx">${icon('sword', 12)} 전투 종료</span>` : `<button class="fx battle" data-battle="${mid}" data-i="${i}">${icon('sword', 13)} 전투 시작${e.monster ? ': ' + esc(e.monster) : ''}</button>`;
      return '';
    }).join('')}</div>`;
  }

  function drawMessages({ keepScroll = false } = {}) {
    const start = Math.max(0, S.messages.length - S.showCount);
    const prevH = msgsEl.scrollHeight, prevTop = msgsEl.scrollTop;
    let html = '';
    if (start > 0) html += `<div class="load-more"><button class="btn sm ghost" id="more-msgs">이전 메시지 ${start}개 더 보기</button></div>`;
    if (S.chat.summary?.coveredCount && start === 0) html += `<div class="sys-note">${icon('brain', 14)} 앞의 메시지 ${S.chat.summary.coveredCount}개는 요약되어 기억에 저장되었습니다.</div>`;
    if (!S.messages.length) html += `<div class="sys-note">대화를 시작해 보세요.${S.characters[0] && !S.characters[0].greeting ? ' (이 캐릭터에는 첫 인사 메시지가 없습니다)' : ''}</div>`;
    for (let i = start; i < S.messages.length; i++) html += msgHTML(S.messages[i], i);
    msgsEl.innerHTML = html;
    el.querySelector('#more-msgs')?.addEventListener('click', () => { S.showCount += PAGE; drawMessages({ keepScroll: true }); });
    if (keepScroll) msgsEl.scrollTop = msgsEl.scrollHeight - prevH + prevTop;
    else scrollBottom(true);
  }

  function replaceMsg(m) {
    const idx = S.messages.findIndex((x) => x.id === m.id);
    const node = msgsEl.querySelector(`.msg[data-id="${m.id}"]`);
    if (!node || idx < 0) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = msgHTML(m, idx);
    node.replaceWith(tmp.firstElementChild);
  }

  const nearBottom = () => msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 120;
  function scrollBottom(force = false) {
    if (force || nearBottom()) msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  // ---------- 메시지 동작 ----------
  msgsEl.addEventListener('click', async (e) => {
    const bb = e.target.closest('[data-battle]');
    if (bb) return startBattleFromMsg(bb.dataset.battle, +bb.dataset.i);
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const node = btn.closest('.msg');
    const m = S.messages.find((x) => x.id === node?.dataset.id);
    if (!m) return;
    const act = btn.dataset.act;
    const idx = S.messages.indexOf(m);
    if (act === 'copy') copyText(store.msgText(m));
    if (act === 'edit') editMessage(m, node);
    if (act === 'prev' && m.swipeIndex > 0) { m.swipeIndex--; await afterSwipeChange(m); }
    if (act === 'next') {
      if (m.swipeIndex < m.swipes.length - 1) { m.swipeIndex++; await afterSwipeChange(m); }
      else if (idx === S.messages.length - 1 && !S.generating) regenerate(m);
    }
    if (act === 'regen' && !S.generating) regenerate(m);
    if (act === 'more') moreMenu(btn, m, idx);
  });

  async function afterSwipeChange(m) {
    sfx('swipe');
    if (syncMessageEffects(m)) await saveGame();
    await store.saveMessage(m); replaceMsg(m); updatePreview(); drawHeader();
  }

  async function moreMenu(btn, m, idx) {
    const isLast = idx === S.messages.length - 1;
    const v = await popupMenu(btn, [
      ...(m.role === 'assistant' && isLast ? [{ label: '다른 모델로 다시 생성', icon: 'refresh', value: 'regenWith', disabled: S.generating }] : []),
      ...(m.role === 'assistant' && isLast ? [{ label: '이어서 쓰기', icon: 'forward', value: 'continue', disabled: S.generating }] : []),
      { label: '여기서 분기 (새 채팅방)', icon: 'branch', value: 'branch' },
      ...(!isLast ? [{ label: '여기까지로 되돌리기', icon: 'refresh', value: 'rewind' }] : []),
      { label: m.hidden ? 'AI에게 다시 보이기' : 'AI에게 보내지 않기', icon: 'eye', value: 'hide' },
      'sep',
      ...(m.swipes.length > 1 ? [{ label: '이 버전만 삭제', icon: 'trash', value: 'delswipe', danger: true }] : []),
      { label: '메시지 삭제', icon: 'trash', value: 'delete', danger: true },
    ]);
    if (!v) return;
    if (v === 'continue') continueMessage(m);
    if (v === 'regenWith') regenerateWith(m);
    if (v === 'branch') branchAt(idx);
    if (v === 'rewind') rewindTo(idx);
    if (v === 'hide') { m.hidden = !m.hidden; await store.saveMessage(m); replaceMsg(m); }
    if (v === 'delswipe') {
      revertMessageEffects(m);
      m.swipes.splice(m.swipeIndex, 1);
      m.swipeIndex = Math.max(0, Math.min(m.swipeIndex, m.swipes.length - 1));
      syncMessageEffects(m); await saveGame();
      await store.saveMessage(m); replaceMsg(m); updatePreview();
    }
    if (v === 'delete') {
      if (!(await confirmDialog('이 메시지를 삭제할까요?', { danger: true, okLabel: '삭제' }))) return;
      revertMessageEffects(m); await saveGame();
      await store.deleteMessages([m.id]);
      S.messages.splice(idx, 1);
      await fixSummaryAfterRemoval(idx);
      drawMessages({ keepScroll: true }); updatePreview();
    }
  }

  /** 요약된 범위 안의 메시지가 지워지면 요약 위치를 보정 */
  async function fixSummaryAfterRemoval(fromIdx) {
    const cov = S.chat.summary?.coveredCount || 0;
    if (fromIdx < cov) { S.chat.summary.coveredCount = Math.max(0, cov - 1); await store.save('chats', S.chat); }
  }

  function editMessage(m, node) {
    const content = node.querySelector('.msg-content');
    const original = store.msgText(m);
    content.classList.add('editing');
    content.innerHTML = `<textarea class="edit-area">${esc(original)}</textarea>
      <div class="edit-actions"><button class="btn sm" data-e="cancel">취소</button><button class="btn sm primary" data-e="save">저장</button></div>`;
    const ta = content.querySelector('textarea');
    autoGrow(ta, 500); ta.focus();
    content.querySelector('[data-e=cancel]').onclick = () => replaceMsg(m);
    content.querySelector('[data-e=save]').onclick = async () => {
      m.swipes[m.swipeIndex].content = ta.value;
      await store.saveMessage(m);
      replaceMsg(m); updatePreview();
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') replaceMsg(m); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) content.querySelector('[data-e=save]').click(); });
  }

  async function branchAt(idx) {
    const copyMsgs = S.messages.slice(0, idx + 1);
    const nc = store.newChat({
      ...structuredClone(S.chat), id: uid(), title: (S.chat.title || titleOf({ ch: S.chat, members: S.characters })) + ' (분기)',
      branchedFrom: S.chat.id, pinned: false, createdAt: Date.now(),
    });
    if ((nc.summary?.coveredCount || 0) > copyMsgs.length) nc.summary = { text: '', coveredCount: 0, updatedAt: 0 };
    for (const m of copyMsgs) await store.saveMessage({ ...structuredClone(m), id: uid(), chatId: nc.id });
    for (const mem of S.memories) await store.saveMemory({ ...structuredClone(mem), id: uid(), chatId: nc.id });
    nc.preview = store.msgText(copyMsgs[copyMsgs.length - 1]).slice(0, 80);
    await store.save('chats', nc);
    toast('새 채팅방으로 분기했습니다.', 'success');
    navigate('/chat/' + nc.id);
  }

  async function rewindTo(idx) {
    const removed = S.messages.slice(idx + 1);
    if (!(await confirmDialog(`이 메시지 이후의 ${removed.length}개 메시지를 삭제하고 여기서부터 다시 시작할까요?\n(원본을 남기고 싶다면 "여기서 분기"를 사용하세요)`, { danger: true, okLabel: '되돌리기' }))) return;
    for (const r of removed) revertMessageEffects(r);
    await saveGame();
    await store.deleteMessages(removed.map((m) => m.id));
    S.messages = S.messages.slice(0, idx + 1);
    if ((S.chat.summary?.coveredCount || 0) > S.messages.length) {
      S.chat.summary = { text: '', coveredCount: 0, updatedAt: Date.now() };
      toast('요약된 범위가 사라져 줄거리 요약을 초기화했습니다. 기억 패널에서 불필요한 기억을 정리하세요.', 'info', 6000);
    }
    await store.save('chats', S.chat);
    drawMessages(); updatePreview();
  }

  async function updatePreview() {
    const last = S.messages[S.messages.length - 1];
    // 미리보기: 여러 인물 응답의 "@이름" 줄은 "이름:"으로, [[신호]]는 지움
    const pv = last ? stripTags(store.msgText(last)).replace(/^\s*[@＠]\s*(.+?)\s*$/gm, '$1:') : '';
    S.chat.preview = pv.replace(/[*_~`#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    await store.save('chats', S.chat);
  }

  // ---------- 생성 ----------
  function setGenerating(on) {
    S.generating = on;
    sendBtn.innerHTML = on ? icon('stop', 18) : icon('send', 20);
    sendBtn.classList.toggle('stop', on);
    sendBtn.setAttribute('aria-label', on ? '응답 중단' : '보내기');
    el.querySelector('#speakers')?.classList.toggle('busy', on);
  }

  /** 그룹 채팅에서 다음에 말할 캐릭터 고르기: 이름이 언급된 캐릭터 → 가장 오래 말하지 않은 캐릭터 */
  function pickSpeakers(userText, n = 1) {
    const cs = S.characters;
    if (cs.length <= 1) return cs.slice(0, 1);
    const keys = (c) => [c.name, ...(c.raw?.aliases || [])].filter((k) => k && k.length >= 2);
    const at = (c) => Math.min(...keys(c).map((k) => { const i = userText.indexOf(k); return i < 0 ? 1e9 : i; }));
    const mentioned = cs.filter((c) => userText && at(c) < 1e9).sort((a, b) => at(a) - at(b));
    const lastSpoke = (c) => { for (let i = S.messages.length - 1; i >= 0; i--) if (S.messages[i].characterId === c.id) return i; return -1; };
    let rest = cs.filter((c) => !mentioned.includes(c)).sort((a, b) => lastSpoke(a) - lastSpoke(b));
    if ((S.chat.group?.mode) === 'roundrobin') {
      const last = [...S.messages].reverse().find((m) => m.role === 'assistant');
      const i = cs.findIndex((c) => c.id === last?.characterId);
      rest = [...cs.slice(i + 1), ...cs.slice(0, i + 1)].filter((c) => !mentioned.includes(c));
    }
    return [...mentioned, ...rest].slice(0, Math.max(1, n));
  }

  async function sendUser() {
    if (S.generating) { S.abort?.abort(); return; }
    const text = input.value.trim();
    if (text) {
      const m = store.newMessage({ chatId: S.chat.id, role: 'user', personaId: S.persona?.id || '', swipes: [{ content: text, createdAt: Date.now() }] });
      sfx('send');
      await store.saveMessage(m);
      S.messages.push(m);
      input.value = ''; sessionStorage.removeItem(draftKey); fit();
      const prevLast = S.messages[S.messages.length - 2];
      if (prevLast) replaceMsg(prevLast);
      msgsEl.querySelector('.sys-note:last-child')?.remove();
      msgsEl.insertAdjacentHTML('beforeend', msgHTML(m, S.messages.length - 1));
      scrollBottom(true);
      await updatePreview();
    } else if (!S.messages.length || S.messages[S.messages.length - 1].role !== 'user') {
      // 빈 입력으로 보내기 = AI가 이어서 진행
      return runTurn({ mode: 'narrate' });
    }
    await runTurn({});
  }

  /** 한 차례 응답 (여러 캐릭터가 순서대로 말할 수 있음) */
  async function runTurn({ speakers, mode = 'normal' } = {}) {
    if (!S.characters.length) { toast('이 채팅방에 캐릭터가 없습니다. 채팅방 설정에서 캐릭터를 추가하세요.', 'error'); return; }
    // 그룹 채팅: AI 호출 한 번으로, 장면에 맞는 인물(최대 설정 인원)이 알아서 말함
    if (!speakers && useEnsemble()) return generateInto({ speaker: S.characters.find((c) => !c.narrator) || S.characters[0], mode, ensemble: true });
    speakers = speakers || pickSpeakers('', 1);
    for (const sp of speakers) {
      const ok = await generateInto({ speaker: sp, mode });
      if (!ok || S.disposed) break;
    }
  }

  function errorBox(err, retry) {
    const box = document.createElement('div');
    box.className = 'err-card';
    const isConfig = err.kind === 'config';
    box.innerHTML = `<div>${icon('info', 18)}<b>응답을 받지 못했습니다</b></div><p>${esc(err.message)}</p>
      ${err.detail ? `<details><summary>자세한 내용</summary><pre>${esc(err.detail)}</pre></details>` : ''}
      <div class="row-end">${isConfig ? `<a class="btn sm" href="#/settings/api">설정 열기</a>` : ''}<button class="btn sm" data-x>닫기</button>${retry ? '<button class="btn sm primary" data-retry>다시 시도</button>' : ''}</div>`;
    box.querySelector('[data-x]').onclick = () => box.remove();
    box.querySelector('[data-retry]')?.addEventListener('click', () => { box.remove(); retry(); });
    msgsEl.appendChild(box);
    scrollBottom(true);
  }

  /**
   * 생성 실행
   * @param target 기존 메시지 (재생성/이어쓰기 시). 없으면 새 메시지 생성
   */
  async function generateInto({ speaker, mode = 'normal', target = null, modelOnce = null, ensemble = false }) {
    const sp = speaker || S.characters[0];
    ensemble = ensemble && useEnsemble();
    // modelOnce: 이번 한 번만 다른 모델로 생성 (다른 모델로 다시 생성)
    const gen = modelOnce ? { ...resolveModel({ chat: S.chat, character: sp }), ...modelOnce } : resolveModel({ chat: S.chat, character: sp });
    // 재생성은 대상 메시지 이전까지만, 이어쓰기는 대상 포함
    const history = target ? S.messages.slice(0, S.messages.indexOf(target) + (mode === 'continue' ? 1 : 0)) : S.messages;
    S.memories = await store.getMemories(S.chat.id);
    // 여러 인물 모드: 이번 장면에 나올 수 있는 인물들 (자동 등장)
    const actors = ensemble ? castActors(history) : S.characters;
    const prompt = buildPrompt({
      chat: S.chat, characters: actors, speaker: sp, persona: S.persona, worlds: S.worlds,
      messages: history, memories: S.memories, mode, gen, ensemble, pool: S.pool, openCast: ensemble && autoCast(),
    });

    // 표시용 메시지 준비
    let m = target;
    let baseText = '';
    if (!m) {
      m = store.newMessage({ chatId: S.chat.id, role: 'assistant', characterId: sp.id, ...(ensemble ? { ensemble: true } : {}), swipes: [{ content: '', createdAt: Date.now() }] });
      const prevLast = S.messages[S.messages.length - 1];
      S.messages.push(m);
      if (prevLast) replaceMsg(prevLast); // 이전 마지막 메시지의 '다시 생성' 버튼 등 갱신
      msgsEl.querySelector(':scope > .sys-note:last-child')?.remove();
      msgsEl.insertAdjacentHTML('beforeend', msgHTML(m, S.messages.length - 1));
    } else if (mode === 'continue') {
      baseText = store.msgText(m);
    } else {
      m.swipes.push({ content: '', createdAt: Date.now() });
      m.swipeIndex = m.swipes.length - 1;
      replaceMsg(m);
    }
    const node = () => msgsEl.querySelector(`.msg[data-id="${m.id}"]`);
    node()?.classList.add('streaming');
    scrollBottom(true);

    let acc = '';
    let raf = 0;
    const paint = () => {
      raf = 0;
      let shown = ensemble ? stripTags(acc) : stripTags(stripNamePrefix(stripNamePrefix(acc, sp.name), sp.raw?.aliases?.[0] || ''));
      const c = node()?.querySelector('.msg-content');
      const full = baseText + (baseText && shown && !/^\s/.test(shown) ? (ensemble ? '\n' : ' ') : '') + shown;
      const shownFull = normalizeReply(full, { speaker: sp, characters: ensemble ? S.pool : S.characters, ensemble });
      if (c) c.innerHTML = (ensemble ? renderEnsemble(shownFull, m.createdAt, true) : (sp.narrator ? renderNarration : renderMarkdown)(shownFull)) + '<span class="caret"></span>';
      scrollBottom();
    };

    setGenerating(true);
    const ac = new AbortController();
    S.abort = ac;
    let result = null;
    let error = null;
    try {
      result = await generate({
        providerId: gen.providerId, model: gen.model, temperature: gen.temperature, maxTokens: gen.maxTokens, topP: gen.topP,
        system: prompt.system, systemStatic: prompt.systemStatic, systemDynamic: prompt.systemDynamic,
        messages: prompt.messages, signal: ac.signal, kind: 'chat', chatId: S.chat.id,
        onDelta: (t) => { acc += t; if (!raf) raf = requestAnimationFrame(paint); if (audioSettings().typing !== false) sfx('tick'); },
      });
    } catch (e) { error = e; }
    if (raf) cancelAnimationFrame(raf);
    setGenerating(false);
    S.abort = null;
    if (S.disposed) return false;

    let text = (result?.text ?? acc);
    // 모델이 붙인 "이름:" 같은 머리말 제거 (누가 말하는지는 화면에 이미 표시됨)
    if (!ensemble) for (const n of [sp.name, sp.raw?.aliases?.[0]]) if (n) text = stripNamePrefix(text, n);
    text = text.replace(/^\s+/, '');
    // 최대 출력에 걸려 문장 중간에 끊겼으면 마지막으로 끝난 문장까지만 남김
    if (result?.truncated && mode !== 'continue') text = trimToSentence(text);
    // 형식 보정해서 저장 (다음 대화에서 AI가 올바른 형식을 보고 따라 하도록)
    if (mode !== 'continue') text = normalizeReply(text, { speaker: sp, characters: ensemble ? S.pool : S.characters, ensemble });

    // 게임 신호 처리 (호감도, 코인, 전투) — 추가 AI 호출 없음
    // 여러 인물 응답: 호감도 신호의 기본 대상은 처음 말한 인물
    const firstSp = ensemble ? (speakersOf(stripTags(text), S.pool).find((c) => !c.narrator) || sp) : sp;
    const effects = parseTags(text, { speaker: firstSp, characters: ensemble ? actors : S.characters });
    text = stripTags(text);
    const met = detectMeetings(text);
    const meta = result ? { model: result.model || gen.model, fellBack: result.fellBack || undefined, input: result.usage?.input, output: result.usage?.output, cached: result.usage?.cached, estimated: result.estimated, cost: result.cost, effects } : (effects.length ? { effects } : null);
    if (mode === 'continue' && effects.length) {
      const cm = m.swipes[m.swipeIndex].meta || (m.swipes[m.swipeIndex].meta = {});
      revertMessageEffects(m);
      cm.effects = [...(cm.effects || []), ...effects];
    }
    if (mode === 'continue') {
      if (text) m.swipes[m.swipeIndex].content = baseText + (/^[\s.,!?…]/.test(text) ? '' : (ensemble ? '\n' : ' ')) + text;
    } else {
      m.swipes[m.swipeIndex].content = text;
      if (meta) m.swipes[m.swipeIndex].meta = meta;
    }

    const empty = !store.msgText(m).trim();
    if (empty) {
      // 아무것도 받지 못함 → 빈 버전/메시지 제거
      if (!target) { S.messages.pop(); node()?.remove(); }
      else if (mode !== 'continue') { m.swipes.pop(); m.swipeIndex = m.swipes.length - 1; replaceMsg(m); }
    } else {
      sfx('receive');
      if (ensemble) await updateScene(text);
      // 게임 효과음: 호감도·코인·기술·새 인물
      const fxs = [];
      for (const e of effects) {
        if (e.type === 'aff') fxs.push(e.delta >= 0 ? 'affUp' : 'affDown');
        if (e.type === 'coin') fxs.push(e.n >= 0 ? 'coin' : 'buy');
        if (e.type === 'skill') fxs.push('skill');
      }
      if (met.length) fxs.push('unlock');
      [...new Set(fxs)].forEach((n, i) => setTimeout(() => sfx(n), 500 + i * 450));
      if (syncMessageEffects(m) || met.length) await saveGame();
      if (met.length) toast(`새로운 인물을 알게 되었다: ${met.join(', ')}`, 'success', 3000);
      const learned = effects.find((e) => e.type === 'skill');
      if (learned) toast(`새 기술을 배웠다: ${learned.name} (모험가 › 기술)`, 'success', 4000);
      await store.saveMessage(m);
      node()?.classList.remove('streaming');
      drawHeader();
      replaceMsg(m);
      await updatePreview();
      S.chat.lastWindowStart = prompt.windowStart;
      await store.save('chats', S.chat);
    }
    if (error) {
      errorBox(error instanceof LLMError ? error : { message: error.message || String(error) },
        () => (target ? generateInto({ speaker: sp, mode, target, modelOnce, ensemble }) : generateInto({ speaker: sp, mode, modelOnce, ensemble })));
      return false;
    }
    if (result?.aborted) { toast('응답을 중단했습니다.', 'info', 1500); return false; }
    if (result?.fellBack) toast(`이번 달 예산을 다 써서 무료 모델(${result.fellBack.to})로 답했습니다.`, 'info', 4000);
    else budgetWarn();

    // 백그라운드 자동 요약 (실패해도 대화에는 영향 없음)
    maybeAutoSummarize(S.chat, prompt.windowStart, { characters: S.characters, persona: S.persona })
      .then((r) => {
        if (r && !r.skipped && !S.disposed) {
          toast(`오래된 대화를 요약했습니다${r.added ? ` (새 기억 ${r.added}개)` : ''}.`, 'success', 2500);
          store.getMemories(S.chat.id).then((mm) => { S.memories = mm; });
        }
      })
      .catch((e) => { if (!S.disposed) toast('자동 요약 실패: ' + e.message, 'error', 4000); });
    return true;
  }

  async function regenerate(m) {
    const sp = charById(m.characterId) || S.characters[0];
    await generateInto({ speaker: sp, mode: 'normal', target: m, ensemble: !!m.ensemble });
  }
  /** 마지막 답변을 고른 모델로 한 번 다시 생성 (채팅방 기본 모델은 그대로) */
  async function regenerateWith(m) {
    const sp = charById(m.characterId) || S.characters[0];
    const cur = resolveModel({ chat: S.chat, character: sp });
    const pick = await pickModelSheet({
      title: '다른 모델로 다시 생성', current: { providerId: cur.providerId, model: cur.model },
      note: '이 답변만 고른 모델로 새 버전을 만듭니다. ◀ ▶로 이전 버전과 비교할 수 있어요. 채팅방 모델은 바뀌지 않습니다.',
    });
    if (!pick || pick === 'inherit' || S.generating) return;
    await generateInto({ speaker: sp, mode: 'normal', target: m, modelOnce: pick, ensemble: !!m.ensemble });
  }

  /** 채팅 중 모델 바꾸기 → 이 채팅방의 모델로 저장 (지금까지의 대화·기억은 그대로) */
  async function quickModel() {
    const sp = S.characters[0];
    const cur = resolveModel({ chat: S.chat, character: sp });
    const base = resolveModel({ chat: null, character: sp });
    const hasOverride = !!(S.chat.modelOverride?.providerId && S.chat.modelOverride?.model);
    const pick = await pickModelSheet({
      current: hasOverride ? { providerId: cur.providerId, model: cur.model } : null,
      inherit: { label: '기본 설정 따르기', model: base.model, active: !hasOverride },
    });
    if (!pick) return;
    if (pick === 'inherit') S.chat.modelOverride = null;
    else S.chat.modelOverride = { ...(S.chat.modelOverride || {}), providerId: pick.providerId, model: pick.model };
    await store.save('chats', S.chat);
    drawHeader();
    toast(pick === 'inherit' ? '기본 모델로 돌아갔습니다.' : `이제 ${pick.model}(으)로 대화합니다. 이전 대화는 그대로 이어집니다.`, 'success', 2500);
  }

  /** 예산 80% / 100% 도달 알림 (한 달에 한 번씩) */
  let warned = '';
  async function budgetWarn() {
    const b = await budgetStatus();
    if (!b.budget) return;
    const level = b.over ? 'over' : b.ratio >= 0.8 ? '80' : '';
    const key = new Date().toISOString().slice(0, 7) + level;
    if (!level || warned === key || sessionStorage.getItem('lumina-bw') === key) return;
    warned = key; sessionStorage.setItem('lumina-bw', key);
    toast(b.over ? `이번 달 예산(${formatKRW(b.budget)})을 다 썼습니다.` : `이번 달 예산의 ${Math.round(b.ratio * 100)}%를 썼습니다 (${formatKRW(b.spent)} / ${formatKRW(b.budget)}).`, 'info', 4500);
  }

  async function continueMessage(m) {
    const sp = charById(m.characterId) || S.characters[0];
    await generateInto({ speaker: sp, mode: 'continue', target: m, ensemble: !!m.ensemble });
  }

  /** 사용자 응답 대신 생성 → 입력창에 채워 넣음 (보내기 전 수정 가능) */
  async function impersonate() {
    const sp = S.characters[0];
    const gen = resolveModel({ chat: S.chat, character: sp });
    const prompt = buildPrompt({ chat: S.chat, characters: S.characters, speaker: sp, persona: S.persona, worlds: S.worlds, messages: S.messages, memories: S.memories, mode: 'impersonate', gen });
    setGenerating(true);
    const ac = new AbortController(); S.abort = ac;
    input.value = ''; input.placeholder = `${userName()}의 응답을 생성하는 중…`;
    try {
      await generate({
        providerId: gen.providerId, model: gen.model, temperature: gen.temperature, maxTokens: Math.min(gen.maxTokens, 600), topP: gen.topP,
        system: prompt.system, messages: prompt.messages, signal: ac.signal, kind: 'impersonate', chatId: S.chat.id,
        onDelta: (t) => { input.value += t; fit(); },
      });
      input.value = stripTags(stripNamePrefix(input.value.trim(), userName()));
    } catch (e) {
      toast(e.message, 'error', 5000);
    } finally {
      setGenerating(false); S.abort = null; input.placeholder = '메시지 입력…'; fit(); input.focus();
      sessionStorage.setItem(draftKey, input.value);
    }
  }

  async function addNarration() {
    const r = await modal({
      title: '상황 설명 추가',
      body: `<p class="muted small">장면 전환, 시간 경과, 사건 발생 등을 서술합니다. AI는 이를 이야기의 사실로 받아들입니다.</p><textarea id="narr" rows="5" placeholder="예: 그날 밤, 갑자기 성문 밖에서 종소리가 울려 퍼졌다."></textarea>`,
      actions: [{ label: '취소', value: null }, { label: '추가', value: 'add', kind: 'primary', onClick: (mm) => { r_text = mm.querySelector('#narr').value.trim(); } }],
    });
    if (r !== 'add' || !r_text) return;
    const m = store.newMessage({ chatId: S.chat.id, role: 'narrator', swipes: [{ content: r_text, createdAt: Date.now() }] });
    await store.saveMessage(m); S.messages.push(m); drawMessages(); updatePreview();
  }
  let r_text = '';

  // ---------- 게임: 전투 / 선물 ----------
  async function addEventNote(text) {
    const m = store.newMessage({ chatId: S.chat.id, role: 'narrator', swipes: [{ content: text, createdAt: Date.now() }] });
    await store.saveMessage(m); S.messages.push(m); drawMessages(); updatePreview();
  }

  async function startBattleFromMsg(mid, i) {
    const m = S.messages.find((x) => x.id === mid);
    const e = m?.swipes[m.swipeIndex]?.meta?.effects?.[i];
    if (!e || e.done || S.generating) return;
    const mon = findMonster(e.monster, game().location);
    const { openBattle } = await import('./battle.js');
    openBattle(mon, {
      onEnd: async (b) => {
        e.done = true;
        await store.saveMessage(m); replaceMsg(m);
        await addEventNote(battleNote(b, userName()));
        drawHeader();
      },
    });
  }

  async function giftFlow() {
    const targets = S.characters.filter((c) => c.tier === 'main');
    if (!targets.length) { toast('선물은 이 세계의 주요 인물에게만 줄 수 있습니다.', 'info'); return; }
    const gifts = inventoryList().filter((x) => x.it.type === 'gift' || x.it.gift);
    if (!gifts.length) { toast('가진 선물이 없습니다. 시장의 상점에서 살 수 있어요.', 'info'); return; }
    let pickT = targets[0].id, pickI = gifts[0].it.id;
    const ok = await modal({
      title: '선물하기',
      body: `${targets.length > 1 ? `<label class="field"><span>받을 사람</span><select id="gf-t">${targets.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>` : `<p>받을 사람: <b>${esc(targets[0].name)}</b></p>`}
        <div class="gift-list">${gifts.map((x, k) => `<label class="gift-opt"><input type="radio" name="gf" value="${x.it.id}" ${k === 0 ? 'checked' : ''}><b>${esc(x.it.name)}</b> <span class="muted small">×${x.qty} · ${esc(x.it.desc)}</span></label>`).join('')}</div>`,
      actions: [{ label: '취소', value: false }, { label: '선물하기', value: true, kind: 'primary', onClick: (mm) => {
        pickT = mm.querySelector('#gf-t')?.value || targets[0].id;
        pickI = mm.querySelector('input[name=gf]:checked')?.value;
      } }],
    });
    if (!ok || !pickI) return;
    const target = targets.find((c) => c.id === pickT);
    const r = giveGift(rawId(target.id), pickI);
    sfx('gift');
    if (!r) return;
    await saveGame();
    const it = getItem(pickI);
    const feel = { love: '몹시 기뻐하는 것 같다', like: '기뻐하는 것 같다', neutral: '담담하게 받는다', hate: '썩 내키지 않는 눈치다' }[r.kind];
    toast(`${target.name}: 호감도 ${r.delta > 0 ? '+' : ''}${r.delta} (${feel})`, r.delta > 0 ? 'success' : 'info');
    await addEventNote(`[${userName()}이(가) ${target.name}에게 '${it.name}'을(를) 선물했다. (${it.desc})]`);
    drawHeader();
    runTurn({ speakers: [target] });
  }

  // ---------- 입력 ----------
  sendBtn.addEventListener('click', sendUser);
  input.addEventListener('keydown', (e) => {
    const coarse = matchMedia('(pointer: coarse)').matches;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && store.settings().enterToSend && !coarse) {
      e.preventDefault(); sendUser();
    }
  });
  el.querySelector('#tools').addEventListener('click', async (e) => {
    const v = await popupMenu(e.currentTarget, [
      { label: 'AI가 이야기 이어가기', icon: 'play', value: 'narrate', disabled: S.generating },
      { label: '내 응답 대신 생성', icon: 'user_wand', value: 'imp', disabled: S.generating },
      { label: '상황 설명 추가', icon: 'book', value: 'narr' },
      { label: '선물하기', icon: 'gift', value: 'gift', disabled: S.generating || !S.characters.some((c) => c.tier === 'main') },
      { label: '전투 (주변의 괴물)', icon: 'sword', value: 'fight', disabled: S.generating },
      'sep',
      { label: '기억 보기', icon: 'brain', value: 'memory' },
      { label: '채팅방 설정', icon: 'sliders', value: 'settings' },
    ]);
    if (v === 'narrate') runTurn({ mode: 'narrate' });
    if (v === 'imp') impersonate();
    if (v === 'narr') addNarration();
    if (v === 'gift') giftFlow();
    if (v === 'fight') {
      const mon = findMonster('', game().location);
      if (!mon || game().location === 'lumenhold') { toast('루멘홀드는 안전한 곳입니다. 지도에서 다른 지역으로 이동하세요.', 'info'); return; }
      const { openBattle } = await import('./battle.js');
      openBattle(mon, { onEnd: async (b) => { await addEventNote(battleNote(b, userName())); drawHeader(); } });
    }
    if (v === 'memory' || v === 'settings') showPanel(v);
  });

  // ---------- 패널(기억/설정/프롬프트) ----------
  function showPanel(kind) {
    openDrawer(kind, {
      S, el,
      onChanged: async (what) => {
        if (what === 'reload') { await loadContext(); drawHeader(); drawSpeakers(); drawMessages(); }
        if (what === 'header') { await loadContext(); drawHeader(); drawSpeakers(); }
      },
      buildPreview: () => {
        const sp = pickSpeakers('', 1)[0] || S.characters[0];
        const gen = resolveModel({ chat: S.chat, character: sp });
        const pending = input.value.trim() || undefined;
        return { prompt: buildPrompt({ chat: S.chat, characters: useEnsemble() ? castActors(S.messages, pending || '') : S.characters, speaker: sp, persona: S.persona, worlds: S.worlds, messages: S.messages, memories: S.memories, mode: 'normal', gen, ensemble: useEnsemble(), pool: S.pool, openCast: autoCast(), pendingUserText: pending }), gen, speaker: sp };
      },
    });
  }
  el.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', () => showPanel(b.dataset.panel)));

  game().lastChatId = S.chat.id; saveGame();
  drawHeader();
  drawSpeakers();
  drawMessages();
  if (!matchMedia('(pointer: coarse)').matches) input.focus();

  // 다른 곳(사이드바 이름 변경 등)에서 채팅방이 바뀌면 반영
  const off = store.onChange(async (type, d) => {
    if (type === 'chats' && d?.id === S.chat.id && !d.deleted && d !== S.chat) { Object.assign(S.chat, d); drawHeader(); }
  });

  return () => { S.disposed = true; S.abort?.abort(); off(); document.querySelector('.drawer-back')?.remove(); };
}

/** 끊긴 응답을 마지막으로 끝난 문장까지 자르기 (너무 많이 잘리면 그대로 둠) */
function trimToSentence(text) {
  const re = /[.!?…。~♪」』)\]](\*)?(?=\s|$)|[다요죠네까지군][.!?…]*(\*)?(?=\n)/g;
  let last = -1, mm;
  while ((mm = re.exec(text))) last = mm.index + mm[0].length;
  if (last < text.length * 0.35) return text;
  let out = text.slice(0, last).trimEnd();
  if ((out.match(/\*/g) || []).length % 2) out += '*'; // 닫히지 않은 지문 닫기
  return out;
}
