// =============================================================
// game/combat.js — 턴제 전투 엔진 (기기 안에서만 계산, AI 호출 없음)
// =============================================================
import { content, monster as getMonster, item } from './content.js';
import { game, stats, SKILLS, knownSkills, gainXp, addCoins, addItem, aff, defeatBoss, xpNeeded } from './state.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const ri = (a, b) => Math.floor(rnd(a, b + 1));

/** 몬스터 레벨 → 능력치 */
export function monsterStats(m) {
  const L = m.level, boss = m.boss ? 1 : 0;
  return {
    maxHp: Math.round((28 + L * 16) * (boss ? 3.2 : 1)),
    atk: Math.round((5 + L * 2.6) * (boss ? 1.15 : 1)),
    def: Math.round(2 + L * 1.4),
    xp: Math.round((10 + L * 7) * (boss ? 5 : 1)),
    coins: [L * 4 * (boss ? 6 : 1), L * 7 * (boss ? 6 : 1)],
  };
}

/** 지역의 랜덤 몬스터 */
export function randomMonster(regionId) {
  const r = content().regionMap.get(regionId);
  const list = r?.monsters || [];
  return list.length ? getMonster(list[ri(0, list.length - 1)]) : null;
}
/** 이름으로 몬스터 찾기 (AI 신호용) — 없으면 현재 지역 랜덤 */
export function findMonster(name, regionId) {
  const n = (name || '').trim();
  if (n) {
    const hit = content().monsters.find((m) => !m.boss && (m.name === n || m.name.includes(n) || n.includes(m.name)));
    if (hit) return hit;
  }
  return randomMonster(regionId) || randomMonster('mistwood');
}

/** 동행 인물 정보 */
export function companionInfo() {
  const id = game().companion;
  if (!id) return null;
  const c = content().charMap.get(id);
  if (!c?.combat || aff(id) < 40) return null;
  return { id, name: c.name, role: c.combat.role, power: c.combat.power };
}

export class Battle {
  constructor(mon) {
    this.m = mon;
    this.ms = monsterStats(mon);
    this.mhp = this.ms.maxHp;
    this.log = [];
    this.turn = 0;
    this.guard = 0;       // 장막 남은 턴
    this.defending = false;
    this.stunned = false;
    this.burn = stats().burn;
    this.over = null;     // 'win' | 'lose' | 'fled'
    this.comp = companionInfo();
    this.say(`${mon.name}이(가) 나타났다! ${mon.desc}`);
    if (this.comp) this.say(`${this.comp.name}이(가) 당신 곁에서 함께 싸운다.`, 'ally');
  }
  say(text, kind = '') { this.log.push({ text, kind }); }

  weakMult(elem) {
    const k = this.m.kind;
    let x = 1;
    if (k === 'undead' && elem === 'holy') x = 1.6;
    if (k === 'undead' && this.burn) x *= 1.3;
    if (k === 'arcane' && elem === 'cold') x = 1.2;
    return x;
  }

  playerAttack() {
    const s = stats();
    const crit = Math.random() < 0.12;
    let dmg = s.atk * rnd(0.9, 1.15) * (crit ? 1.7 : 1) * this.weakMult('phys') - this.ms.def * 0.5;
    dmg = Math.max(1, Math.round(dmg));
    this.mhp -= dmg;
    this.say(`당신의 공격! ${crit ? '치명타! ' : ''}${dmg}의 피해.`, crit ? 'crit' : 'hit');
  }

  castSpell(id) {
    const sp = SKILLS.find((x) => x.id === id);
    const g = game(), s = stats();
    if (!sp || !knownSkills().includes(sp)) return false;
    if (g.mp < sp.mp) { this.say('MP가 부족하다.', 'warn'); return false; }
    g.mp -= sp.mp;
    if (sp.kind === 'heal') {
      const h = Math.round(s.mag * sp.mult * rnd(0.9, 1.1) + 10);
      g.hp = Math.min(s.maxHp, g.hp + h);
      this.say(`${sp.name}! 체력을 ${h} 회복했다.`, 'heal');
    } else if (sp.kind === 'guard') {
      this.guard = 3;
      this.say(`${sp.name}! 금빛 장막이 당신을 감싼다.`, 'heal');
    } else {
      const base = sp.stat === 'atk' ? s.atk : s.mag;
      const und = sp.undead && this.m.kind === 'undead' ? sp.undead : 1;
      const mult = this.weakMult(sp.elem) * und;
      const dmg = Math.max(1, Math.round(base * sp.mult * rnd(0.9, 1.1) * mult - this.ms.def * (sp.stat === 'atk' ? 0.5 : 0.25)));
      this.mhp -= dmg;
      this.say(`${sp.name}! ${dmg}의 피해.${mult > 1.25 ? ' 효과가 뛰어나다!' : ''}`, 'magic');
      if (sp.kind === 'drain') { const h = Math.round(dmg / 2); g.hp = Math.min(s.maxHp, g.hp + h); this.say(`체력을 ${h} 빨아들였다.`, 'heal'); }
      if (sp.stun && Math.random() < sp.stun && !this.m.boss) { this.stunned = true; this.say(`${this.m.name}이(가) 얼어붙었다!`, 'magic'); }
    }
    return true;
  }

  useItem(id) {
    const it = item(id);
    const g = game(), s = stats();
    if (!it || !(g.inv[id] > 0)) return false;
    const e = it.effect;
    if (e.flee) { addItem(id, -1); this.over = 'fled'; this.say('부적이 빛나며 당신을 안전한 곳으로 이끈다.', 'warn'); return true; }
    if (e.buff === 'burn') { this.burn = true; this.say('무기에 소각 기름을 발랐다. 망령에게 더 강해진다.', 'magic'); }
    if (e.hp) { g.hp = Math.min(s.maxHp, g.hp + e.hp); this.say(`${it.name} 사용. 체력 ${e.hp} 회복.`, 'heal'); }
    if (e.mp) { g.mp = Math.min(s.maxMp, g.mp + e.mp); this.say(`${it.name} 사용. MP ${e.mp} 회복.`, 'heal'); }
    if (e.mpFull) { g.mp = s.maxMp; this.say(`${it.name}을(를) 깨뜨렸다. MP가 가득 찼다. 낯선 기억이 스친다…`, 'heal'); }
    addItem(id, -1);
    return true;
  }

  companionAct() {
    const c = this.comp;
    if (!c || this.mhp <= 0) return;
    const s = stats(), g = game();
    if (c.role === 'healer' && g.hp < s.maxHp * 0.6) {
      const h = Math.round(s.maxHp * 0.15 * c.power);
      g.hp = Math.min(s.maxHp, g.hp + h);
      this.say(`${c.name}의 치유! 체력 ${h} 회복.`, 'ally');
      return;
    }
    const base = c.role === 'mage' ? s.mag * 0.8 : c.role === 'healer' ? s.mag * 0.4 : s.atk * 0.7;
    const dmg = Math.max(1, Math.round(base * c.power * rnd(0.85, 1.15) * this.weakMult(c.role === 'mage' ? 'holy' : 'phys') - this.ms.def * 0.3));
    this.mhp -= dmg;
    this.say(`${c.name}의 ${({ knight: '검격', mage: '마법', rogue: '기습', healer: '빛의 일격' })[c.role] || '공격'}! ${dmg}의 피해.`, 'ally');
    if (c.role === 'rogue' && Math.random() < 0.2 && !this.m.boss) { this.stunned = true; this.say(`${this.m.name}이(가) 휘청인다!`, 'ally'); }
  }

  monsterAct() {
    if (this.mhp <= 0 || this.over) return;
    if (this.stunned) { this.stunned = false; this.say(`${this.m.name}은(는) 움직이지 못한다.`); return; }
    const s = stats(), g = game();
    const enraged = this.m.boss && this.mhp < this.ms.maxHp * 0.5;
    const skill = Math.random() < (this.m.boss ? 0.35 : 0.22);
    let dmg = this.ms.atk * rnd(0.85, 1.15) * (skill ? 1.5 : 1) * (enraged ? 1.2 : 1) - s.def * 0.6;
    if (this.defending) dmg *= 0.45;
    if (this.guard > 0) dmg *= 0.5;
    dmg = Math.max(1, Math.round(dmg));
    g.hp = Math.max(0, g.hp - dmg);
    this.say(`${this.m.name}의 ${skill ? `「${this.m.skill}」` : '공격'}! ${dmg}의 피해.${enraged && skill ? ' (분노)' : ''}`, 'hurt');
  }

  /** 행동 실행. action: attack | spell | item | defend | flee */
  act(action, arg) {
    if (this.over) return;
    this.turn++;
    this.defending = false;
    let ok = true;
    if (action === 'attack') this.playerAttack();
    else if (action === 'spell') ok = this.castSpell(arg);
    else if (action === 'item') ok = this.useItem(arg);
    else if (action === 'defend') { this.defending = true; this.say('몸을 낮추고 방어 자세를 취한다.'); }
    else if (action === 'flee') {
      if (this.m.boss) { this.say('이 적에게서는 도망칠 수 없다!', 'warn'); }
      else if (Math.random() < 0.6) { this.over = 'fled'; this.say('무사히 도망쳤다.', 'warn'); return; }
      else this.say('도망치지 못했다!', 'warn');
    }
    if (!ok) { this.turn--; return; }
    if (this.over) return;
    this.companionAct();
    if (this.mhp <= 0) return this.win();
    this.monsterAct();
    if (this.guard > 0) this.guard--;
    const g = game();
    g.mp = Math.min(stats().maxMp, g.mp + 2);
    if (g.hp <= 0) return this.lose();
  }

  win() {
    this.over = 'win';
    this.mhp = 0;
    const g = game();
    const coins = ri(this.ms.coins[0], this.ms.coins[1]);
    const ups = gainXp(this.ms.xp);
    addCoins(coins);
    const drops = [];
    const pool = ['potion-s', 'potion-s', 'ether-s', 'antidote', g.chapter >= 2 ? 'potion-m' : 'g-herb', 'g-curio'];
    if (Math.random() < (this.m.boss ? 1 : 0.35)) { const d = pool[ri(0, pool.length - 1)]; addItem(d); drops.push(d); }
    if (this.m.boss) { addItem('potion-l', 2); drops.push('potion-l', 'potion-l'); addItem('ember-stone'); drops.push('ember-stone'); }
    g.stats.kills++; g.stats.battles++;
    let chapterUp = false;
    if (this.m.boss) {
      const reg = content().regions.find((r) => r.boss === this.m.id);
      if (reg) chapterUp = defeatBoss(reg.id);
    }
    this.result = { xp: this.ms.xp, coins, drops, ups, level: g.level, chapterUp, nextXp: xpNeeded(g.level) };
    this.say(`${this.m.name}을(를) 쓰러뜨렸다!`, 'win');
  }

  lose() {
    this.over = 'lose';
    const g = game();
    const lost = Math.floor(g.coins * 0.2);
    g.coins -= lost;
    g.hp = Math.round(stats().maxHp * 0.5);
    g.location = 'lumenhold';
    g.stats.deaths++; g.stats.battles++;
    this.result = { lost };
    this.say('눈앞이 잿빛으로 물든다…', 'lose');
  }
}
