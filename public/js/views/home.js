// =============================================================
// views/home.js — PC 첫 화면: 모험 현황 대시보드
// (모바일에서는 이 영역 대신 이야기 목록이 전체 화면으로 표시됨)
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML } from '../ui.js';
import { esc } from '../utils.js';
import { game, stats } from '../game/state.js';
import { chapter, region } from '../game/content.js';
import { metMains, affInfo } from '../game/chars.js';

export async function render(el) {
  const g = game(), s = stats(), ch = chapter(g.chapter);
  const mains = metMains().filter((c) => c.tier === 'main');
  await store.preloadImages(mains.map((c) => c.avatar));
  const hasApi = store.providers().length > 0 && store.settings().gen.model;
  const last = g.lastChatId && await store.getOne('chats', g.lastChatId);
  el.innerHTML = `
    <div class="page home">
      <div class="hero">
        <div class="hero-logo"></div>
        <h1 class="title-font">LUMINA</h1>
        <p class="lore-text">끝나지 않는 황혼, 꺼지지 않는 잔화. 그리고 불씨 없는 당신.</p>
      </div>
      ${!hasApi ? `<div class="notice">${icon('key', 18)}<div><b>AI 연결이 필요합니다.</b><br>설정에서 API 키를 등록하고 기본 모델을 선택해 주세요.</div><a class="btn primary sm" href="#/settings/api">연결하기</a></div>` : ''}
      <section class="card chapter-card">
        <span class="muted small">현재 이야기</span>
        <h3>${esc(ch.title)}</h3>
        <p class="lore-text">${esc(ch.public)}</p>
        <p class="objective">${icon('flame', 14)} ${esc(ch.objective)}</p>
        <div class="btn-row">
          ${last ? `<a class="btn primary" href="#/chat/${last.id}">${icon('chat', 16)} 이어서: ${esc(last.title || '최근 이야기')}</a>` : ''}
          <a class="btn" href="#/map">${icon('map', 16)} 지도 (${esc(region(g.location)?.name)})</a>
        </div>
      </section>
      <div class="quick">
        <a class="quick-card" href="#/hero">${icon('sword', 24)}<b>Lv.${g.level}</b><span>체력 ${g.hp}/${s.maxHp} · ${g.coins}코인</span></a>
        <a class="quick-card" href="#/people">${icon('users', 24)}<b>인물 ${mains.length}명</b><span>도감 · 관계도</span></a>
        <a class="quick-card" href="#/new-chat">${icon('plus', 24)}<b>새 이야기</b><span>인물과 대화 시작</span></a>
        <a class="quick-card" href="#/codex">${icon('book', 24)}<b>세계 기록</b><span>설정 보기 · 추가</span></a>
      </div>
      ${mains.length ? `<h3 class="sec-title ornament">만난 인물</h3>
      <div class="char-row">${mains.map((c) => `
        <a class="char-chip" href="#/person/${c.raw.id}" title="${esc(c.name)}">${avatarHTML(c.avatar, c.name, 64)}<span>${esc(c.raw.aliases?.[0] || c.name)}</span><small>♥ ${affInfo(c.id).value}</small></a>`).join('')}
      </div>` : ''}
    </div>`;
}
