// =============================================================
// ensemble.js — 그룹 채팅 "한 번에 여러 인물" 응답
//  - AI 호출 한 번으로, AI가 장면에 맞는 1~N명을 골라 연기한다 (비용 절약)
//  - 응답 형식: 각 인물 부분은 "@이름" 한 줄로 시작
//      @카야
//      *씩 웃는다* 가 보자.
//      @루시앙
//      *눈살을 찌푸린다* 시끄럽군.
//  - 이 모듈은 형식 규칙, 이름 → 참여자 매칭, 응답 쪼개기를 담당한다.
// =============================================================

const NARRATOR_KEYS = ['운명의 서술자', '서술자', '내레이션', '나레이션', '해설', '장면'];

/** 참여자를 부를 수 있는 이름들 (긴 것부터: "카야 렌" → "카야") */
export function nameKeys(c) {
  const keys = new Set([c.name, ...(c.raw?.aliases || []), ...(c.aliases || [])]);
  const first = (c.name || '').split(/\s+/)[0];
  if (first && first.length >= 2) keys.add(first);
  if (c.narrator) NARRATOR_KEYS.forEach((k) => keys.add(k));
  return [...keys].filter(Boolean).sort((a, b) => b.length - a.length);
}

/** 응답에서 부를 대표 이름 (짧은 부르는 이름이 있으면 그것) */
export function tagName(c) {
  if (c.narrator) return '서술자';
  return c.raw?.aliases?.[0] || c.name;
}

/** "@..." 줄의 나머지에서 참여자 찾기 → { c, rest } */
function matchSpeaker(after, characters) {
  const t = after.trim();
  for (const c of characters) {
    for (const k of nameKeys(c)) {
      if (t === k || t.startsWith(k + ' ') || t.startsWith(k + ':') || t.startsWith(k + '：') || t.startsWith(k + ')')) {
        return { c, name: c.name, rest: t.slice(k.length).replace(/^[\s)]*[:：]?\s*/, '') };
      }
    }
  }
  // 참여자가 아닌 이름 (지나가던 인물 등): ":" 앞까지 또는 짧은 한 줄
  const m = t.match(/^([^:：]{1,14})[:：]\s*(.*)$/);
  if (m) return { c: null, name: m[1].trim(), rest: m[2] };
  if (t.length <= 14) return { c: null, name: t, rest: '' };
  return null;
}

/**
 * 응답 텍스트를 인물별 부분으로 나누기
 * @returns [{ c: 참여자|null, name, text }]
 *  - "@" 앞에 온 글(이름 없는 서술)은 서술자(있으면) 또는 이름 없는 장면 묘사로 처리
 */
export function splitEnsemble(text, characters) {
  const narrator = characters.find((c) => c.narrator) || null;
  const segs = [];
  let cur = { c: narrator, name: narrator?.name || '', text: '', scene: !narrator };
  for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const at = line.match(/^\s*(?:\*\*)?[@＠]\s*(.+?)(?:\*\*)?\s*$/);
    const hit = at ? matchSpeaker(at[1].replace(/\*\*/g, ''), characters) : null;
    if (hit) {
      if (cur.text.trim()) segs.push(cur);
      cur = { c: hit.c, name: hit.name, text: hit.rest ? hit.rest + '\n' : '', scene: false };
    } else {
      cur.text += line + '\n';
    }
  }
  if (cur.text.trim()) segs.push(cur);
  for (const s of segs) s.text = s.text.replace(/^\n+|\s+$/g, '');
  return segs;
}

/** 이 응답에서 말한 참여자들 (순서대로, 중복 없이) */
export function speakersOf(text, characters) {
  const out = [];
  for (const s of splitEnsemble(text, characters)) if (s.c && !out.includes(s.c)) out.push(s.c);
  return out;
}

/** AI에게 줄 형식 규칙 */
export function ensembleRules(characters, maxSpeakers = 3, { openCast = false } = {}) {
  const narrator = characters.find((c) => c.narrator);
  const people = characters.filter((c) => !c.narrator);
  const ex1 = people[0] ? tagName(people[0]) : '인물A';
  const ex2 = people[1] ? tagName(people[1]) : (narrator ? '서술자' : '인물B');
  const n = Math.max(1, Math.min(3, maxSpeakers));
  return `${characters.length > 1 ? '이 장면에는 여러 인물이 있다.' : '지금은 주로 아래 인물과의 장면이다.'} 참여자: ${characters.map((c) => `${c.name}(@${tagName(c)})`).join(', ')}, 그리고 {{user}}.${openCast ? `
- 흐름상 자연스러우면 참여자 목록에 없는 인물도 장면에 등장할 수 있다. 이름 있는 인물이 직접 말할 때는 그 인물의 "@이름" 부분으로 쓰고, 스쳐 가는 사람의 짧은 말은 서술 속 [이름] 대사로 쓴다. 맥락 없이 억지로 새 인물을 끌어들이지는 않는다.` : ''}
- 이번 응답에서는 지금 흐름상 말하거나 행동하는 게 자연스러운 인물만 골라 연기한다. 최대 ${n}명까지. 한 명만 답하는 게 자연스러우면 한 명만 쓴다. 모두가 매번 말할 필요는 없다. 한 명만 말해도 "@이름" 줄은 쓴다.
- {{user}}가 특정 인물에게 말을 걸었다면 그 인물이 먼저 답한다.
- 각 인물의 부분은 반드시 새 줄에 "@이름" 한 줄만 쓰고, 다음 줄부터 그 인물의 *지문*과 대사를 쓴다. 짧게 주고받는 장면이면 같은 인물이 다시 나와도 된다.
- 인물마다 성격·말투·서로의 관계를 지키고, 한 인물 부분에 다른 인물의 대사를 섞지 않는다.${narrator ? `
- @서술자 부분에는 장면 묘사와 단역(이름 없는 사람·잠깐 스치는 사람)만 쓴다. 단역의 대사는 [이름] 대사 형식으로 쓴다. ${openCast ? '이름 있는 주요 인물은 서술자 부분에서 대신 말하게 하지 말고, 그 인물의 "@이름" 부분으로 직접 말하게 한다 (서술자 지침의 [이름] 형식은 단역에만 적용).' : '참여자의 대사는 서술자 부분에 쓰지 않는다.'} 서술이 필요 없으면 @서술자는 생략한다.` : ''}
- 전체 길이는 평소 한 사람 응답과 비슷하게 짧게 유지한다. {{user}}의 대사·행동은 쓰지 않는다.
예:
@${ex1}
*고개를 든다* 왔어?
@${ex2}
*팔짱을 낀 채 창밖을 본다* …늦었군.`;
}
