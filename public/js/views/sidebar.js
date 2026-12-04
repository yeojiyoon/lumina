// =============================================================
// views/sidebar.js — 왼쪽 채팅방 목록 (검색, 정렬, 고정)
// 모바일에서는 첫 화면(홈)으로 전체 화면에 표시된다.
// =============================================================
import { audioSettings, applyVolumes, sfx } from '../audio.js';
import * as store from '../store.js';
import { icon, avatarHTML, popupMenu, promptDialog, confirmDialog, toast } from '../ui.js';
import { esc, formatTime } from '../utils.js';
import { characterMap } from '../game/chars.js';
import { game, stats } from '../game/state.js';
import { region } from '../game/content.js';

const state = { q: '', sort: 'recent', filterChar: '' };
let activeId = null;
let rootEl = null;

let lastTab = '';
export async function renderSidebar(el, { activeChatId = null, refreshOnly = false, tab } = {}) {
  rootEl = el;
  activeId = activeChatId;
  if (!refreshOnly) lastTab = tab || '';
  if (!refreshOnly || !el.querySelector('.chat-list')) {
    el.innerHTML = `
      <div class="side-head">
        <a href="#/" class="brand"><span class="brand-logo"></span><span class="brand-text">LUMINA<small>황혼의 아스트라리움</small></span></a>
        <button class="icon-btn sound-btn" id="sound-toggle" title="소리 켜기/끄기" data-sfx="">${icon(audioSettings().on ? 'volume' : 'mute', 18)}</button>
        <a href="#/new-chat" class="btn primary sm" title="새 이야기">${icon('plus', 18)}<span>새 이야기</span></a>
      </div>
      <a href="#/hero" class="hud" id="side-hud"></a>
      <div class="side-tools">
        <label class="search">${icon('search', 16)}<input type="search" placeholder="채팅방 검색" value="${esc(state.q)}" aria-label="채팅방 검색"></label>
        <select class="sort" aria-label="정렬">
          <option value="recent">최근 대화순</option>
          <option value="created">생성순</option>
          <option value="name">이름순</option>
        </select>
      </div>
      <div class="chat-list" role="list"></div>
      <nav class="side-nav">
        <a href="#/map" data-tab="map">${icon('map', 18)}<span>지도</span></a>
        <a href="#/people" data-tab="people">${icon('users', 18)}<span>인물</span></a>
        <a href="#/hero" data-tab="hero">${icon('sword', 18)}<span>모험가</span></a>
        <a href="#/codex" data-tab="codex">${icon('book', 18)}<span>세계 기록</span></a>
        <a href="#/settings" data-tab="settings">${icon('settings', 18)}<span>설정</span></a>
      </nav>`;
    el.querySelector('.sort').value = state.sort;
    el.querySelector('input[type=search]').addEventListener('input', (e) => { state.q = e.target.value; renderList(); });
    el.querySelector('.sort').addEventListener('change', (e) => { state.sort = e.target.value; renderList(); });
    // 소리 켜기/끄기 (설정 › 소리에서 음량 조절)
    el.querySelector('#sound-toggle').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const on = !audioSettings().on;
      await store.saveSettings({ audio: { ...audioSettings(), on } });
      applyVolumes(); if (on) sfx('notify');
      btn.innerHTML = icon(on ? 'volume' : 'mute', 18);
    });
  }
  el.querySelectorAll('.side-nav a').forEach((a) => a.classList.toggle('active', a.dataset.tab === lastTab));
  drawHud(el);
  await renderList();
}

export function drawHud(root = rootEl) {
  const h = root?.querySelector('#side-hud');
  if (!h) return;
  const g = game(), s = stats();
  h.innerHTML = `<span class="hud-loc">${icon('flame', 14)} ${esc(region(g.location)?.name || '')}</span>
    <span class="hud-bars"><i class="bar hp"><b style="width:${Math.round(g.hp / s.maxHp * 100)}%"></b></i><i class="bar mp"><b style="width:${Math.round(g.mp / s.maxMp * 100)}%"></b></i></span>
    <span class="hud-meta">Lv.${g.level} · ${icon('coin', 13)} ${g.coins}</span>`;
}

async function renderList() {
  const el = rootEl?.querySelector('.chat-list');
  if (!el) return;
  const [chats, charMap] = await Promise.all([store.listChats(), characterMap()]);
  await store.preloadImages([...charMap.values()].map((c) => c.avatar));

  const q = state.q.trim().toLowerCase();
  let list = chats.map((ch) => ({ ch, members: ch.characterIds.map((id) => charMap.get(id)).filter(Boolean) }));
  if (q) list = list.filter(({ ch, members }) =>
    (ch.title || '').toLowerCase().includes(q) || (ch.preview || '').toLowerCase().includes(q) || members.some((m) => m.name.toLowerCase().includes(q)));
  if (state.sort === 'created') list.sort((a, b) => (b.ch.pinned - a.ch.pinned) || (b.ch.createdAt - a.ch.createdAt));
  else if (state.sort === 'name') list.sort((a, b) => (b.ch.pinned - a.ch.pinned) || titleOf(a).localeCompare(titleOf(b), 'ko'));

  if (!chats.length) {
    el.innerHTML = `<div class="side-empty">
      <p>아직 이야기가 없습니다.</p>
      <a class="btn sm" href="#/new-chat">${icon('plus', 16)} 새 이야기</a>
    </div>`;
    return;
  }
  if (!list.length) { el.innerHTML = `<div class="side-empty"><p>검색 결과가 없습니다.</p></div>`; return; }

  el.innerHTML = list.map(({ ch, members }) => {
    const first = members[0];
    const av = members.length > 1
      ? `<span class="av-stack">${members.slice(0, 2).map((m) => avatarHTML(m.avatar, m.name, 30)).join('')}</span>`
      : avatarHTML(first?.avatar, first?.name || '?', 44);
    return `<a role="listitem" href="#/chat/${ch.id}" class="chat-item ${ch.id === activeId ? 'active' : ''}" data-id="${ch.id}">
      ${av}
      <span class="ci-body">
        <span class="ci-top"><b>${esc(titleOf({ ch, members }))}</b>${ch.pinned ? icon('pin', 13) : ''}<time>${formatTime(ch.updatedAt)}</time></span>
        <span class="ci-preview">${esc(ch.preview || '')}</span>
      </span>
      <button class="icon-btn ci-more" data-more="${ch.id}" aria-label="채팅방 메뉴">${icon('more', 18)}</button>
    </a>`;
  }).join('');

  el.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', async (e) => {
    e.preventDefault(); e.stopPropagation();
    const ch = chats.find((c) => c.id === b.dataset.more);
    const v = await popupMenu(b, [
      { label: ch.pinned ? '고정 해제' : '상단 고정', icon: 'pin', value: 'pin' },
      { label: '이름 변경', icon: 'edit', value: 'rename' },
      'sep',
      { label: '삭제', icon: 'trash', value: 'delete', danger: true },
    ]);
    if (v === 'pin') { ch.pinned = !ch.pinned; await store.save('chats', ch); }
    if (v === 'rename') {
      const t = await promptDialog('채팅방 이름', ch.title || '', { title: '이름 변경' });
      if (t !== null) { ch.title = t.trim(); await store.save('chats', ch); }
    }
    if (v === 'delete') {
      if (await confirmDialog(`"${titleOf({ ch, members: ch.characterIds.map((id) => charMap.get(id)).filter(Boolean) })}" 채팅방과 모든 메시지, 기억을 삭제할까요?\n이 작업은 되돌릴 수 없습니다.`, { danger: true, okLabel: '삭제' })) {
        await store.deleteChat(ch.id);
        toast('삭제했습니다.');
        if (activeId === ch.id) location.hash = '/';
      }
    }
  }));
}

export function titleOf({ ch, members }) {
  return ch.title || members.map((m) => m.name).join(', ') || '(캐릭터 없음)';
}
