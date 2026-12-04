// =============================================================
// views/battle.js — 전투 화면 (모달). 계산은 game/combat.js
// =============================================================
import { icon, toast } from '../ui.js';
import { esc } from '../utils.js';
import { Battle } from '../game/combat.js';
import { game, stats, saveGame, knownSkills, inventoryList } from '../game/state.js';
import { item, chapter } from '../game/content.js';
import { sfx, setScene, currentTrack } from '../audio.js';

const KIND = { undead: '망령', beast: '야수', human: '인간', arcane: '마력체' };

/**
 * @param mon 몬스터 데이터
 * @param opts { onEnd(battle) }
 */
export function openBattle(mon, { onEnd } = {}) {
  if (!mon) { toast('싸울 상대가 없습니다.', 'info'); return; }
  if (game().hp <= 0) { toast('체력이 없습니다. 휴식하거나 물약을 마시세요.', 'error'); return; }
  const b = new Battle(mon);
  // 전투 음악 (끝나면 원래 곡으로)
  const prevTrack = currentTrack();
  setScene(mon.boss ? 'boss' : 'battle');
  sfx('battleStart');
  const back = document.createElement('div');
  back.className = 'modal-back battle-back show';
  back.innerHTML = `<div class="battle ${mon.boss ? 'boss' : ''}" role="dialog" aria-label="전투"></div>`;
  document.body.appendChild(back);
  const box = back.querySelector('.battle');
  let menu = 'main';
  let shownLog = 0;

  const bar = (cur, max, cls) => `<div class="bar ${cls}"><b style="width:${Math.max(0, Math.round(cur / max * 100))}%"></b><span>${Math.max(0, cur)} / ${max}</span></div>`;

  const draw = () => {
    const g = game(), s = stats();
    const actions = b.over ? resultHTML() : menu === 'spell'
      ? `<div class="b-actions">${knownSkills().length ? '' : '<span class="muted small">아직 배운 기술이 없다. 교수들에게 배워 보자.</span>'}${knownSkills().map((sp) => `<button class="btn" data-spell="${sp.id}" ${g.mp < sp.mp ? 'disabled' : ''}>${esc(sp.name)} <small>MP ${sp.mp}</small></button>`).join('')}<button class="btn ghost" data-menu="main">뒤로</button></div>`
      : menu === 'item'
        ? `<div class="b-actions">${inventoryList('consumable').map((x) => `<button class="btn" data-item="${x.it.id}">${esc(x.it.name)} <small>×${x.qty}</small></button>`).join('') || '<span class="muted small">쓸 수 있는 소모품이 없다.</span>'}<button class="btn ghost" data-menu="main">뒤로</button></div>`
        : `<div class="b-actions">
            <button class="btn primary" data-act="attack">${icon('sword', 16)} 공격</button>
            <button class="btn" data-menu="spell">${icon('flame', 16)} 기술</button>
            <button class="btn" data-act="defend">${icon('shield', 16)} 방어</button>
            <button class="btn" data-menu="item">${icon('bag', 16)} 아이템</button>
            <button class="btn ghost" data-act="flee">도주</button>
          </div>`;
    box.innerHTML = `
      <div class="b-enemy">
        <div class="b-sigil">${mon.boss ? '✦' : '◆'}</div>
        <h3>${esc(mon.name)}</h3>
        <p class="muted small">Lv.${mon.level} · ${KIND[mon.kind] || ''}${mon.boss ? ' · 잔불 군주' : ''}</p>
        ${bar(b.mhp, b.ms.maxHp, 'enemy')}
      </div>
      <div class="b-log" aria-live="polite">${b.log.map((l, i) => `<p class="${l.kind} ${i >= shownLog ? 'new' : ''}">${esc(l.text)}</p>`).join('')}</div>
      <div class="b-player">
        <div class="b-stats"><b>당신</b> <span class="muted small">Lv.${g.level}${b.comp ? ` · 동행: ${esc(b.comp.name)}` : ''}${b.guard ? ' · 장막' : ''}</span></div>
        ${bar(g.hp, s.maxHp, 'hp')}${bar(g.mp, s.maxMp, 'mp')}
      </div>
      ${actions}`;
    shownLog = b.log.length;
    const log = box.querySelector('.b-log'); log.scrollTop = log.scrollHeight;
    box.querySelectorAll('[data-act]').forEach((x) => x.onclick = () => step(x.dataset.act));
    box.querySelectorAll('[data-spell]').forEach((x) => x.onclick = () => { menu = 'main'; step('spell', x.dataset.spell); });
    box.querySelectorAll('[data-item]').forEach((x) => x.onclick = () => { menu = 'main'; step('item', x.dataset.item); });
    box.querySelectorAll('[data-menu]').forEach((x) => x.onclick = () => { menu = x.dataset.menu; draw(); });
    box.querySelector('[data-close]')?.addEventListener('click', close);
  };

  const resultHTML = () => {
    const r = b.result || {};
    if (b.over === 'win') return `<div class="b-result win">
        <h3>${mon.boss ? '잔불 군주를 쓰러뜨렸다' : '승리'}</h3>
        <p>경험치 +${r.xp} · ${icon('coin', 14)} +${r.coins}${r.drops?.length ? ' · 획득: ' + r.drops.map((d) => esc(item(d)?.name || d)).join(', ') : ''}</p>
        ${r.ups ? `<p class="lvup">레벨 업! Lv.${r.level} — 체력과 MP가 모두 회복되었다.</p>` : ''}
        ${r.chapterUp ? `<p class="lvup">새로운 장이 열렸다: ${esc(chapter(game().chapter).title)}</p>` : ''}
        <button class="btn primary" data-close>계속</button></div>`;
    if (b.over === 'lose') return `<div class="b-result lose"><h3>쓰러졌다</h3><p>정신을 차려 보니 학원 의무실이다. 코인 ${r.lost}개를 잃어버렸다.</p><button class="btn primary" data-close>계속</button></div>`;
    return `<div class="b-result"><h3>도망쳤다</h3><button class="btn primary" data-close>계속</button></div>`;
  };

  const LOG_SFX = { crit: 'crit', hit: 'hit', hurt: 'enemyHit', magic: 'magic', heal: 'heal', ally: 'hit', warn: 'miss', win: 'victory', lose: 'defeat' };
  const step = async (act, arg) => {
    const before = b.log.length;
    b.act(act, arg);
    // 이번 턴에 일어난 일마다 효과음 (조금씩 간격을 두고)
    b.log.slice(before).forEach((l, i) => setTimeout(() => sfx(act === 'defend' && i === 0 ? 'guard' : (LOG_SFX[l.kind] || 'hit')), i * 260));
    if (b.over === 'win' && (b.result?.ups || b.result?.chapterUp)) setTimeout(() => sfx(b.result.chapterUp ? 'chapter' : 'levelUp'), 1200);
    draw();
    if (b.over) await saveGame();
  };
  const close = async () => {
    back.remove();
    if (prevTrack) import('../audio.js').then((a) => a.playTrack(prevTrack));
    await saveGame();
    onEnd?.(b);
  };
  draw();
  return b;
}
