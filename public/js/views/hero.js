// =============================================================
// views/hero.js — 모험가: 능력치, 장비, 소지품, 냉화 기술, 이야기 기록(장), 진행 초기화
// =============================================================
import { sfx } from '../audio.js';
import * as store from '../store.js';
import { icon, toast, confirmDialog, avatarHTML } from '../ui.js';
import { esc } from '../utils.js';
import { content, item, chapter } from '../game/content.js';
import { game, stats, saveGame, xpNeeded, inventoryList, equipItem, unequip, useItem, SKILLS, skillStatus, hasSkill, isMet, resetGame, markMet } from '../game/state.js';

const SLOT = { weapon: '무기', armor: '방어구', accessory: '장신구' };

export async function render(el) {
  const draw = async () => {
    const g = game(), s = stats(), C = content();
    const persona = store.settings().defaultPersonaId ? await store.getOne('personas', store.settings().defaultPersonaId) : null;
    await store.preloadImages([persona?.avatar]);
    const comp = g.companion && C.charMap.get(g.companion);
    el.innerHTML = `<div class="page narrow hero-page">
      <header class="page-head"><h2>${icon('sword', 22)} 모험가</h2></header>
      <section class="card profile">
        <a href="#/persona/${persona?.id || 'new'}" title="프로필 편집">${avatarHTML(persona?.avatar, persona?.name || '나', 88)}</a>
        <div class="grow">
          <h3>${esc(persona?.name || '이름 없는 모험가')}</h3>
          <p class="muted small">${esc([persona?.status, persona?.origin].filter(Boolean).join(' · ') || '신분 미설정')} · 아스트라리움 신입생 · 등불 없는 자 ${persona ? `· <a href="#/persona/${persona.id}" class="btn sm">프로필 편집</a>` : '· <a href="#/persona/new">페르소나 만들기</a>'} · <a href="#/personas">페르소나 목록</a></p>
          <div class="stat-row">
            <div class="stat"><b>Lv.${g.level}</b><span>경험치 ${g.xp}/${xpNeeded(g.level)}</span></div>
            <div class="stat"><b>${g.hp}/${s.maxHp}</b><span>체력</span></div>
            <div class="stat"><b>${g.mp}/${s.maxMp}</b><span>MP</span></div>
            <div class="stat"><b>${icon('coin', 15)} ${g.coins}</b><span>코인</span></div>
          </div>
          <p class="small">공격 <b>${s.atk}</b> · 마력 <b>${s.mag}</b> · 방어 <b>${s.def}</b>${comp ? ` · 동행: <a href="#/person/${comp.id}">${esc(comp.name)}</a>` : ''}</p>
        </div>
      </section>

      <section class="card">
        <h3>${icon('scroll', 18)} 이야기 기록</h3>
        ${C.chapters.filter((c) => c.n <= g.chapter).map((c) => `<div class="chapter ${c.n === g.chapter ? 'current' : 'done'}">
          <b>${esc(c.title)}</b><p class="lore-text">${esc(c.public)}</p>
          ${c.n === g.chapter ? `<p class="objective">${icon('flame', 14)} 목표: ${esc(c.objective)}</p>` : '<p class="muted small">✦ 완료</p>'}</div>`).join('')}
      </section>

      <section class="card">
        <h3>장비</h3>
        <div class="equip">${Object.entries(SLOT).map(([k, label]) => { const it = g.equip[k] && item(g.equip[k]); return `<div class="eq-slot"><span class="muted small">${label}</span><b>${it ? esc(it.name) : '—'}</b>${it ? `<button class="btn sm ghost" data-unequip="${k}">해제</button>` : ''}</div>`; }).join('')}</div>
      </section>

      <section class="card">
        <h3>${icon('bag', 18)} 소지품</h3>
        <div class="inv">${inventoryList().map(({ it, qty }) => `<div class="inv-item"><div><b>${esc(it.name)}</b> <span class="muted small">×${qty}</span><p class="muted small">${esc(it.desc)}</p></div>
          ${it.type === 'consumable' && !it.effect.flee && !it.effect.buff ? `<button class="btn sm" data-use="${it.id}">사용</button>` : ''}
          ${['weapon', 'armor', 'accessory'].includes(it.type) ? `<button class="btn sm" data-equip="${it.id}">장착</button>` : ''}</div>`).join('') || '<p class="muted">비어 있다.</p>'}</div>
        <p class="muted small">선물은 인물 프로필이나 대화 중 도구(지팡이 아이콘)에서 줄 수 있습니다.</p>
      </section>

      <section class="card">
        <h3>${icon('flame', 18)} 기술</h3>
        <p class="muted small">불씨 없는 당신은 스스로 마법을 깨우칠 수 없다. 교수들과 대화하며 <b>가르침을 청하세요.</b> 호감도를 쌓거나 과제를 해내면 기술을 전수해 준다. 앞 단계를 배워야 다음 단계를 배울 수 있다.</p>
        ${[...new Set(SKILLS.map((x) => x.school))].map((school) => {
          const list = SKILLS.filter((x) => x.school === school);
          const t = C.charMap.get(list[0].teacher);
          const known = isMet(t.id);
          return `<div class="skill-tree"><div class="st-head"><b>${esc(school)}</b><span class="muted small">스승: ${known ? `<a href="#/person/${t.id}">${esc(t.name)}</a>` : '???'}</span></div>
            <ol class="st-chain">${list.map((sk, i) => {
              const st = skillStatus(sk.id);
              const cls = hasSkill(sk.id) ? 'learned' : st.ok ? 'ready' : 'locked';
              return `<li class="${cls}"><span class="st-no">${i + 1}</span><div><b>${hasSkill(sk.id) || known ? esc(sk.name) : '???'}</b>${hasSkill(sk.id) ? ` <span class="muted small">MP ${sk.mp}</span><p class="muted small">${esc(sk.desc)}</p>`
                : !known ? '<p class="muted small">아직 스승을 만나지 못했다</p>' : `<p class="small ${st.ok ? 'ready-t' : 'muted'}">${st.ok ? '✦ 지금 배울 수 있다 — 스승에게 가르침을 청하자' : esc(st.missing.join(' · '))}</p>`}</div></li>`;
            }).join('')}</ol></div>`;
        }).join('')}
      </section>

      <section class="card">
        <h3>기록</h3>
        <p class="small">전투 ${g.stats.battles} · 처치 ${g.stats.kills} · 쓰러짐 ${g.stats.deaths} · 선물 ${g.stats.gifts} · 만난 인물 ${g.met.length - 1} · 쓰러뜨린 잔불 군주 ${g.bosses.length}</p>
      </section>
      <div class="danger-zone"><span></span><button class="btn danger ghost" id="reset">${icon('refresh', 16)} 모험 처음부터 (진행 초기화)</button></div>
    </div>`;
    el.querySelectorAll('[data-equip]').forEach((b) => b.onclick = async () => { equipItem(b.dataset.equip); sfx('equip'); await saveGame(); draw(); });
    el.querySelectorAll('[data-unequip]').forEach((b) => b.onclick = async () => { unequip(b.dataset.unequip); await saveGame(); draw(); });
    el.querySelectorAll('[data-use]').forEach((b) => b.onclick = async () => { const it = useItem(b.dataset.use); if (it) { sfx('heal'); toast(`${it.name} 사용.`, 'success', 1500); await saveGame(); draw(); } });
    el.querySelector('#reset').onclick = async () => {
      if (!(await confirmDialog('레벨, 코인, 소지품, 호감도, 만난 인물, 이야기 진행이 모두 처음으로 돌아갑니다.\n대화 기록과 직접 만든 캐릭터는 남습니다. 계속할까요?', { danger: true, okLabel: '초기화' }))) return;
      await resetGame();
      game().started = true; markMet('narrator'); markMet('kaya');
      await saveGame();
      toast('새로운 모험이 시작되었다.', 'success'); draw();
    };
  };
  await draw();
  const off = store.onChange((t) => { if (t === 'game') { /* 다른 화면에서 바뀌면 다시 그림 */ } });
  return off;
}
export { chapter };
