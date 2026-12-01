// =============================================================
// views/people.js — 인물 도감 / 관계도
// 만나지 못한 인물은 실루엣, 숨은 관계는 호감도가 오르면 공개된다.
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML } from '../ui.js';
import { esc } from '../utils.js';
import { content } from '../game/content.js';
import { game, isMet, aff, affLevel, relationVisible, charAvailable, isMinorMet } from '../game/state.js';
import { builtinChar } from '../game/chars.js';

const GROUPS = [
  ['학원 교수진', ['seraphine', 'morten', 'iris', 'gottfried', 'eline', 'oswald', 'wilhelm', 'astra', 'grim']],
  ['학생', ['kaya', 'lucien', 'clovis', 'noel', 'vivi', 'teo', 'adele', 'harin', 'marcus']],
  ['루멘홀드 · 브라임', ['rosie', 'bron', 'isolde', 'ophelia', 'pip']],
  ['귀족 · 교단 · 왕가', ['noiret', 'madeleine', 'ashar', 'eleanor']],
];

export async function render(el, [tab = 'book']) {
  const C = content();
  await store.preloadImages(C.characters.map((c) => builtinChar('bi:' + c.id).avatar));
  const metCount = C.characters.filter((c) => isMet(c.id)).length;
  el.innerHTML = `<div class="page">
    <header class="page-head"><h2>${icon('users', 22)} 인물</h2>
      <div class="head-actions"><span class="muted small">만난 인물 ${metCount} / ${C.characters.length}</span></div></header>
    <div class="seg big">
      <a href="#/people" class="${tab === 'book' ? 'on' : ''}">도감</a>
      <a href="#/people/graph" class="${tab === 'graph' ? 'on' : ''}">관계도</a>
      <a href="#/people/minor" class="${tab === 'minor' ? 'on' : ''}">주변 인물</a>
      <a href="#/characters">내 캐릭터</a>
    </div>
    <div id="pbody"></div></div>`;
  const body = el.querySelector('#pbody');
  if (tab === 'graph') return drawGraph(body);
  if (tab === 'minor') return drawMinors(body);
  drawBook(body);
}

function card(c) {
  const met = isMet(c.id) && charAvailable(c);
  if (!met) {
    const where = content().regionMap.get(c.region)?.name;
    return `<div class="person-card unknown"><span class="avatar avatar-sys silhouette" style="width:64px;height:64px">?</span>
      <div><b>???</b><p class="muted small">${charAvailable(c) ? `${esc(where)} 어딘가에 있다고 한다.` : '아직 이야기에 등장하지 않았다.'}</p></div></div>`;
  }
  const v = aff(c.id), l = affLevel(v);
  const bc = builtinChar('bi:' + c.id);
  return `<a class="person-card" href="#/person/${c.id}">${avatarHTML(bc.avatar, c.name, 64)}
    <div class="grow"><b>${esc(c.name)}</b><span class="muted small">${esc(c.title)}</span>
      <div class="aff-bar ${v < 0 ? 'neg' : ''}"><b style="width:${Math.abs(v)}%"></b></div>
      <span class="small aff-label">${icon('heart', 12)} ${v} · ${l.label}</span></div></a>`;
}

function drawBook(body) {
  const C = content();
  body.innerHTML = GROUPS.map(([title, ids]) => `<h3 class="sec-title ornament">${title}</h3>
    <div class="person-grid">${ids.map((id) => card(C.charMap.get(id))).join('')}</div>`).join('');
}

function drawMinors(body) {
  const C = content();
  const met = C.minors.filter((m) => isMinorMet(m.id));
  body.innerHTML = `<p class="muted">탐험 중에 알게 된 사람들입니다. 누르면 대화할 수 있어요. (${met.length} / ${C.minors.length})</p>
    <div class="person-grid">${met.map((m) => `<a class="person-card" href="#/person/m:${m.id}">${avatarHTML(builtinChar('bi:m:' + m.id).avatar, m.name, 48)}
      <div><b>${esc(m.name)}</b><span class="muted small">${esc(m.role)} · ${esc(C.regionMap.get(m.region)?.name)}</span></div></a>`).join('') || '<p class="muted">아직 아무도 없다. 지도에서 탐험해 보세요.</p>'}</div>`;
}

/** 관계도 (SVG) */
function drawGraph(body) {
  const C = content();
  const nodes = C.characters.filter((c) => isMet(c.id) && charAvailable(c));
  const order = GROUPS.flatMap(([, ids]) => ids).filter((id) => nodes.some((n) => n.id === id));
  const pos = new Map();
  const R = Math.min(300, 120 + order.length * 9);
  const W = 900, H = Math.round(R * 2 * 0.86 + 170), cx = W / 2, cy = H / 2;
  order.forEach((id, i) => {
    const a = (i / order.length) * Math.PI * 2 - Math.PI / 2;
    pos.set(id, { x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R * 0.86 });
  });
  const rels = C.relations.filter((r) => relationVisible(r));
  const affColor = (v) => v >= 60 ? 'var(--accent)' : v >= 30 ? 'var(--gold-soft)' : v < 0 ? 'var(--danger)' : 'var(--text-3)';
  const defs = order.map((id) => `<clipPath id="cp-${id}"><circle cx="${pos.get(id).x}" cy="${pos.get(id).y}" r="24"/></clipPath>`).join('');
  const edges = rels.map(([a, b, label, hidden]) => {
    const p = pos.get(a), q = pos.get(b);
    const mx = (p.x + q.x) / 2 + (cy - (p.y + q.y) / 2) * 0.18, my = (p.y + q.y) / 2 + ((p.x + q.x) / 2 - cx) * 0.18;
    return `<path d="M${p.x},${p.y} Q${mx},${my} ${q.x},${q.y}" class="rel ${hidden ? 'secret' : ''}"/>
      <text x="${(p.x + 2 * mx + q.x) / 4}" y="${(p.y + 2 * my + q.y) / 4}" class="rel-label">${hidden ? '✦ ' : ''}${esc(label)}</text>`;
  }).join('');
  const playerEdges = order.map((id) => { const p = pos.get(id), v = aff(id); return `<line x1="${cx}" y1="${cy}" x2="${p.x}" y2="${p.y}" class="pl" style="stroke:${affColor(v)};stroke-width:${1 + Math.max(0, v) / 30}"/>`; }).join('');
  const nodesSvg = order.map((id) => {
    const c = C.charMap.get(id), p = pos.get(id), bc = builtinChar('bi:' + id);
    const url = store.cachedImageURL(bc.avatar);
    return `<a href="#/person/${id}" class="gnode"><circle cx="${p.x}" cy="${p.y}" r="27" class="gring" style="stroke:${affColor(aff(id))}"/>
      ${url ? `<image href="${url}" x="${p.x - 24}" y="${p.y - 24}" width="48" height="48" clip-path="url(#cp-${id})" preserveAspectRatio="xMidYMid slice"/>` : `<circle cx="${p.x}" cy="${p.y}" r="24" class="gfill"/><text x="${p.x}" y="${p.y + 6}" class="ginit">${esc(c.name[0])}</text>`}
      <text x="${p.x}" y="${p.y + 44}" class="gname">${esc(c.aliases?.[0] || c.name)}</text>
      <text x="${p.x}" y="${p.y + 58}" class="gaff">♥ ${aff(id)}</text></a>`;
  }).join('');
  const hidden = C.relations.filter((r) => isMet(r[0]) && isMet(r[1]) && !relationVisible(r)).length;
  body.innerHTML = `<p class="muted small">중앙은 당신. 선의 색과 굵기는 호감도입니다. ✦ 표시는 호감도를 쌓아 알아낸 숨은 관계. ${hidden ? `아직 드러나지 않은 관계가 ${hidden}개 있다.` : ''} ${C.characters.length - nodes.length ? `만나지 못한 인물 ${C.characters.length - nodes.length}명.` : ''}</p>
    <div class="graph-wrap"><svg viewBox="0 0 ${W} ${H}" class="graph">
      <defs>${defs}</defs>
      ${playerEdges}${edges}
      <circle cx="${cx}" cy="${cy}" r="30" class="me"/><text x="${cx}" y="${cy + 5}" class="me-t">나</text>
      ${nodesSvg}
    </svg></div>`;
}
