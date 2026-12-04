// =============================================================
// views/map.js — 대륙 지도: 이동, 탐험(무작위 사건/전투), 보스, 휴식, 상점, 주변 인물
// 모두 기기 안에서 계산 (AI 호출 없음)
// =============================================================
import { sfx } from '../audio.js';
import * as store from '../store.js';
import { icon, toast, avatarHTML, confirmDialog } from '../ui.js';
import { esc } from '../utils.js';
import { navigate } from '../main.js';
import { content, region, monster, chapter, item } from '../game/content.js';
import { game, stats, saveGame, unlockedRegions, canTravel, travel, addCoins, addItem, markMet, isMet, markMinorMet, isMinorMet, charAvailable } from '../game/state.js';
import { randomMonster } from '../game/combat.js';
import { builtinChar } from '../game/chars.js';
import { openBattle } from './battle.js';
import { createChat } from './newchat.js';
import { battleNote } from './chat.js';

let selected = null;

export async function render(el) {
  selected = selected || game().location;
  el.innerHTML = `<div class="page map-page">
    <header class="page-head"><h2>${icon('map', 22)} 카일레스 대륙</h2>
      <div class="head-actions"><a class="btn sm" href="#/codex">${icon('book', 16)} 세계 기록</a></div></header>
    <div class="map-hud" id="hud"></div>
    <div class="map-wrap"><div class="map-svg" id="map"></div><aside class="region-panel" id="panel"></aside></div>
  </div>`;
  const draw = () => { drawHud(el); drawMap(el); drawPanel(el); };
  el.__redraw = draw;
  draw();
  const off = store.onChange((t) => { if (t === 'game') drawHud(el); });
  return off;
}

function drawHud(el) {
  const g = game(), s = stats(), ch = chapter(g.chapter);
  el.querySelector('#hud').innerHTML = `
    <div class="hud-cell"><span class="muted small">현재 위치</span><b>${icon('flame', 14)} ${esc(region(g.location)?.name)}</b></div>
    <div class="hud-cell grow"><span class="muted small">Lv.${g.level} · 체력 ${g.hp}/${s.maxHp} · MP ${g.mp}/${s.maxMp}</span>
      <span class="hud-bars"><i class="bar hp"><b style="width:${Math.round(g.hp / s.maxHp * 100)}%"></b></i><i class="bar mp"><b style="width:${Math.round(g.mp / s.maxMp * 100)}%"></b></i></span></div>
    <div class="hud-cell"><span class="muted small">코인</span><b>${icon('coin', 14)} ${g.coins}</b></div>
    <div class="hud-cell"><span class="muted small">${esc(ch.title.split('·')[0])}</span><b class="small">${esc(ch.objective)}</b></div>`;
}

function drawMap(el) {
  const C = content(), g = game(), open = unlockedRegions();
  const target = chapter(g.chapter).boss;
  const node = (r) => {
    const unlocked = open.has(r.id);
    const here = g.location === r.id;
    const visited = g.visited.includes(r.id);
    const cleared = g.bosses.includes(r.id);
    return `<g class="node ${unlocked ? '' : 'locked'} ${here ? 'here' : ''} ${visited ? 'visited' : ''} ${selected === r.id ? 'sel' : ''}" data-r="${r.id}" tabindex="0" role="button" aria-label="${esc(unlocked ? r.name : '미지의 땅')}">
      <circle r="${r.hub ? 22 : 17}" cx="${r.x}" cy="${r.y}" class="ring"/>
      <circle r="${r.hub ? 13 : 9}" cx="${r.x}" cy="${r.y}" class="core"/>
      ${cleared ? `<text x="${r.x + 16}" y="${r.y - 14}" class="cleared">✦</text>` : ''}
      ${here ? `<circle r="30" cx="${r.x}" cy="${r.y}" class="pulse"/>` : ''}
      <text x="${r.x}" y="${r.y + (r.hub ? 42 : 36)}" class="label">${esc(unlocked ? r.name : '???')}</text>
      ${unlocked ? `<text x="${r.x}" y="${r.y + (r.hub ? 58 : 51)}" class="sub">권장 Lv.${r.level}</text>` : ''}
    </g>`;
  };
  const drawn = new Set();
  const links = C.regions.flatMap((r) => r.links.map((l) => {
    const key = [r.id, l].sort().join('-');
    if (drawn.has(key)) return '';
    drawn.add(key);
    const o = C.regionMap.get(l);
    const known = open.has(r.id) && open.has(l);
    return `<path d="M${r.x},${r.y} Q${(r.x + o.x) / 2 + (r.y - o.y) * 0.12},${(r.y + o.y) / 2 + (o.x - r.x) * 0.12} ${o.x},${o.y}" class="road ${known ? '' : 'unknown'}"/>`;
  })).join('');
  // 길잡이 불꽃: 현재 위치 → 이번 장의 목표 지역
  const here = C.regionMap.get(g.location), goal = target && C.regionMap.get(target);
  const guide = goal && goal.id !== here.id && open.has(goal.id) ? `<path d="M${here.x},${here.y} L${goal.x},${goal.y}" class="guide"/>` : '';
  el.querySelector('#map').innerHTML = `<svg viewBox="0 0 1000 700" role="img" aria-label="대륙 지도">
    <defs>
      <radialGradient id="land" cx="55%" cy="50%" r="70%"><stop offset="0" stop-color="var(--map-land1)"/><stop offset="1" stop-color="var(--map-land2)"/></radialGradient>
      <filter id="glow"><feGaussianBlur stdDeviation="4"/></filter>
    </defs>
    <rect width="1000" height="700" class="sea"/>
    <path class="land" d="M170 40 C320 8 700 18 965 60 L985 690 L210 692 C150 610 40 570 52 470 C62 400 24 330 92 255 C126 180 100 96 170 40 Z"/>
    <path class="coast" d="M170 40 C320 8 700 18 965 60 M210 692 C150 610 40 570 52 470 C62 400 24 330 92 255 C126 180 100 96 170 40"/>
    <g class="deco">
      <text x="610" y="330">⛰</text><text x="650" y="300">⛰</text><text x="880" y="280">⛰</text><text x="400" y="260">⛰</text>
      <text x="260" y="460">♣</text><text x="350" y="470">♣</text><text x="290" y="330">♣</text><text x="200" y="350">♣</text>
      <text x="30" y="160" class="sea-txt">잿빛 바다</text><text x="880" y="660" class="sea-txt">동방 세이란 →</text>
      <text x="560" y="34" class="sea-txt">↑ 북방 볼그라드</text><text x="420" y="690" class="sea-txt">↓ 메르카 자유도시</text>
    </g>
    ${links}${guide}
    ${C.regions.map(node).join('')}
    <g class="compass" transform="translate(920,610)"><circle r="34"/><path d="M0,-30 L6,0 L0,30 L-6,0 Z"/><text y="-38">N</text></g>
  </svg>`;
  el.querySelectorAll('.node').forEach((n) => {
    const go = () => { selected = n.dataset.r; drawMap(el); drawPanel(el); };
    n.addEventListener('click', go);
    n.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

function drawPanel(el) {
  const C = content(), g = game();
  const r = region(selected);
  const panel = el.querySelector('#panel');
  const unlocked = unlockedRegions().has(r.id);
  if (!unlocked) {
    panel.innerHTML = `<h3>미지의 땅</h3><p class="muted">짙은 안개에 가려 있다. 이야기가 진행되면 길이 열린다.</p>`;
    return;
  }
  const here = g.location === r.id;
  const mains = C.characters.filter((c) => c.region === r.id && charAvailable(c));
  const minors = C.minors.filter((m) => m.region === r.id);
  const boss = r.boss && monster(r.boss);
  panel.innerHTML = `
    <div class="rp-head"><h3>${esc(r.name)}</h3><span class="muted small">${esc(r.sub)} · 권장 Lv.${r.level}</span></div>
    <p class="lore-text">${esc(r.desc)}</p>
    ${here ? `<p class="here-tag">${icon('flame', 14)} 현재 이곳에 있다</p>` : ''}
    <div class="btn-row">
      ${!here ? `<button class="btn primary" data-a="travel" ${canTravel(r.id) ? '' : 'disabled'}>${icon('compass', 16)} 이동</button>` : ''}
      ${here ? `<button class="btn primary" data-a="explore">${icon('compass', 16)} 탐험</button>` : ''}
      ${here && r.rest != null ? `<button class="btn" data-a="rest">휴식 ${r.rest ? `(${r.rest}코인)` : '(무료)'}</button>` : ''}
      ${here && boss && !g.bosses.includes(r.id) ? `<button class="btn danger" data-a="boss">${icon('sword', 16)} ${esc(boss.name)}에게 도전</button>` : ''}
      ${here ? `<button class="btn" data-a="story">${icon('scroll', 16)} 이곳에서 이야기 모드</button>` : ''}
    </div>
    ${!here && !canTravel(r.id) ? '<p class="muted small">아직 이곳으로 가는 길을 모른다. 이웃한 지역을 먼저 방문하세요.</p>' : ''}
    ${here && r.shops?.length ? `<h4>상점</h4><div class="btn-row">${r.shops.map((id) => { const sh = C.shops.find((x) => x.id === id); return sh && (id !== 'marcus' || g.chapter >= 2) ? `<a class="btn sm" href="#/shop/${id}">${icon('bag', 14)} ${esc(sh.name)}</a>` : ''; }).join('')}</div>` : ''}
    ${r.monsters.length ? `<h4>출몰하는 존재</h4><p class="muted small">${r.monsters.map((id) => esc(monster(id).name)).join(' · ')}${boss ? ` · <b>${g.bosses.includes(r.id) ? '✦ ' : ''}${esc(boss.name)}</b>` : ''}</p>` : ''}
    <h4>이곳의 인물</h4>
    <div class="people-mini">
      ${mains.map((c) => isMet(c.id)
        ? `<button class="pm" data-talk="bi:${c.id}">${avatarHTML(builtinChar('bi:' + c.id).avatar, c.name, 34)}<span>${esc(c.name)}</span></button>`
        : `<button class="pm unknown" data-meet="${c.id}" ${here ? '' : 'disabled'} title="${esc(c.public.look)}"><span class="avatar avatar-sys" style="width:34px;height:34px">?</span><span>낯선 인물</span></button>`).join('')}
      ${minors.map((m) => isMinorMet(m.id)
        ? `<button class="pm minor" data-talk="bi:m:${m.id}">${avatarHTML(builtinChar('bi:m:' + m.id).avatar, m.name, 28)}<span>${esc(m.name)}</span></button>` : '').join('')}
    </div>
    ${here ? `<p class="muted small">탐험하다 보면 이곳의 다른 사람들도 만날 수 있다. 낯선 인물을 누르면 말을 건다.</p>` : ''}
    <div class="log-box" id="evlog"></div>`;

  panel.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => action(el, r, b.dataset.a));
  panel.querySelectorAll('[data-talk]').forEach((b) => b.onclick = () => talkTo(b.dataset.talk));
  panel.querySelectorAll('[data-meet]').forEach((b) => b.onclick = async () => {
    const c = C.charMap.get(b.dataset.meet);
    const ok = await confirmDialog(`${c.public.look}\n\n이 사람에게 말을 걸어 볼까?`, { title: '낯선 인물', okLabel: '말을 건다' });
    if (!ok) return;
    markMet(c.id); await saveGame();
    toast(`${c.name}을(를) 만났다.`, 'success');
    talkTo('bi:' + c.id);
  });
}

function log(el, html) {
  const box = el.querySelector('#evlog');
  if (box) box.innerHTML = `<p class="ev">${html}</p>` + box.innerHTML;
}

/** 인물과 대화: 가장 최근의 1:1 채팅을 열거나 새로 만든다 */
export async function talkTo(charId) {
  const chats = await store.listChats();
  const ex = chats.find((c) => c.characterIds.length === 1 && c.characterIds[0] === charId);
  if (ex) { navigate('/chat/' + ex.id); return; }
  const chat = await createChat({ characterIds: [charId], personaId: store.settings().defaultPersonaId });
  navigate('/chat/' + chat.id);
}

async function action(el, r, a) {
  const g = game();
  if (a === 'travel') {
    if (travel(r.id)) { sfx('travel'); await saveGame(); toast(`${r.name}(으)로 이동했다.`, 'success'); el.__redraw(); log(el, esc(r.flavor[Math.floor(Math.random() * r.flavor.length)])); }
    return;
  }
  if (a === 'rest') {
    if (r.rest && g.coins < r.rest) { toast('코인이 부족하다.', 'error'); return; }
    addCoins(-(r.rest || 0)); sfx('heal');
    const s = stats(); g.hp = s.maxHp; g.mp = s.maxMp;
    await saveGame(); el.__redraw();
    log(el, r.hub ? '기숙사의 딱딱한 침대에서 잠이 들었다. 몸이 개운하다.' : '여관의 따뜻한 수프와 침대. 체력이 모두 회복되었다.');
    return;
  }
  if (a === 'boss') {
    if (g.level < r.level - 1 && !(await confirmDialog(`권장 레벨은 ${r.level + 2} 이상입니다. 그래도 도전할까요?`, { okLabel: '도전' }))) return;
    openBattle(monster(r.boss), { onEnd: (b) => afterBattle(el, b) });
    return;
  }
  if (a === 'story') {
    const chats = await store.listChats();
    const ex = chats.find((c) => c.characterIds.length === 1 && c.characterIds[0] === 'bi:narrator');
    if (ex) {
      const m = store.newMessage({ chatId: ex.id, role: 'narrator', swipes: [{ content: `[장소 이동] 이제 ${r.name}에 있다. ${r.desc}`, createdAt: Date.now() }] });
      await store.saveMessage(m);
      navigate('/chat/' + ex.id);
    } else {
      const chat = await createChat({ characterIds: ['bi:narrator'], personaId: store.settings().defaultPersonaId, title: `이야기 · ${r.name}` });
      navigate('/chat/' + chat.id);
    }
    return;
  }
  if (a === 'explore') explore(el, r);
}

async function afterBattle(el, b) {
  const g = game();
  if (g.lastChatId) {
    const chat = await store.getOne('chats', g.lastChatId);
    if (chat) {
      const p = store.settings().defaultPersonaId ? await store.getOne('personas', store.settings().defaultPersonaId) : null;
      const m = store.newMessage({ chatId: chat.id, role: 'narrator', swipes: [{ content: battleNote(b, p?.name || '모험가'), createdAt: Date.now() }] });
      await store.saveMessage(m);
    }
  }
  if (b.result?.chapterUp) toast(`새로운 장: ${chapter(g.chapter).title}`, 'success', 5000);
  selected = g.location;
  el.__redraw();
}

/** 탐험: 무작위 사건 */
async function explore(el, r) {
  const g = game();
  const roll = Math.random();
  const C = content();
  if (!r.hub && roll < 0.5) {
    const m = randomMonster(r.id);
    log(el, `${esc(m.name)}이(가) 앞을 가로막는다!`);
    openBattle(m, { onEnd: (b) => afterBattle(el, b) });
    return;
  }
  const r2 = Math.random();
  // 아직 못 만난 인물과의 조우
  const unmetMain = C.characters.filter((c) => c.region === r.id && charAvailable(c) && !isMet(c.id));
  const unmetMinor = C.minors.filter((m) => m.region === r.id && !isMinorMet(m.id));
  if (r2 < 0.3 && (unmetMain.length || unmetMinor.length)) {
    if (unmetMain.length && (Math.random() < 0.45 || !unmetMinor.length)) {
      const c = unmetMain[Math.floor(Math.random() * unmetMain.length)];
      log(el, `누군가와 마주쳤다. <i>${esc(c.public.look)}</i> <button class="btn sm" data-meet2="${c.id}">말을 건다</button>`);
      el.querySelector(`[data-meet2="${c.id}"]`).onclick = async () => { markMet(c.id); await saveGame(); toast(`${c.name}을(를) 만났다.`, 'success'); talkTo('bi:' + c.id); };
    } else {
      const m = unmetMinor[Math.floor(Math.random() * unmetMinor.length)];
      markMinorMet(m.id); await saveGame();
      log(el, `${esc(m.name)}(${esc(m.role)})을(를) 알게 되었다. <i>${esc(m.look)}</i>`);
      drawPanel(el);
      el.querySelector('#evlog').innerHTML = `<p class="ev">${esc(m.name)}(${esc(m.role)})을(를) 알게 되었다. <i>${esc(m.look)}</i></p>`;
    }
    return;
  }
  if (r2 < 0.55) {
    const n = Math.round(r.level * (3 + Math.random() * 4) + 5);
    addCoins(n); sfx('coin'); await saveGame(); drawHud(el);
    log(el, `${esc(r.flavor[Math.floor(Math.random() * r.flavor.length)])} 바닥에서 ${icon('coin', 13)} ${n}코인을 주웠다.`);
    return;
  }
  if (r2 < 0.75) {
    const pool = ['potion-s', 'ether-s', 'antidote', 'g-herb', 'g-curio', g.chapter >= 2 ? 'potion-m' : 'potion-s', 'g-lily'];
    const id = pool[Math.floor(Math.random() * pool.length)];
    addItem(id); await saveGame();
    log(el, `무언가를 발견했다: <b>${esc(item(id).name)}</b>`);
    return;
  }
  log(el, esc(r.flavor[Math.floor(Math.random() * r.flavor.length)]));
}
