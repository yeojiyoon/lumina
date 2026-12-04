// =============================================================
// format.js — AI 응답 정리 (형식 보정)
//
// AI(특히 Gemini 계열)는 지시한 형식을 자주 어긴다:
//   - "카야:", "**카야:**", "[카야]" 같은 이름 머리말을 붙임
//   - 대사를 "따옴표"로 감쌈, 행동을 **굵게**로 씀
//   - 서술을 별표 없이 그냥 씀, 제목(#)·구분선(---)·OOC 메모를 붙임
//   - 여러 인물 장면에서 @이름 대신 "이름:" 형식으로 씀
// 화면에 보여 주기 전과 저장하기 전에 이런 것들을 약속한 형식으로 고친다.
//   행동·생각 → *별표*,  대사 → 따옴표 없는 일반 글,  인물 구분 → @이름 (그룹)
// 원래 뜻은 바꾸지 않고, 확실한 경우에만 고친다.
// =============================================================
import { nameKeys } from './ensemble.js';

const NARR_KEYS = ['서술자', '운명의 서술자', '내레이션', '나레이션', '해설'];
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 이 이름들 중 하나로 시작하는 "이름 머리말" 찾기: 카야: / **카야:** / [카야] / 【카야】 / 카야 — */
function prefixRe(keys) {
  const alt = keys.map(escRe).join('|');
  return new RegExp(`^\\s*(?:\\*\\*|__)?(?:\\[|【|<)?(${alt})(?:\\]|】|>)?(?:\\*\\*|__)?\\s*(?:[:：]|\\]|】|—|-(?=\\s))\\s*(?:\\*\\*|__)?\\s*`);
}
function bracketRe(keys) {
  const alt = keys.map(escRe).join('|');
  return new RegExp(`^\\s*(?:\\[|【)(${alt})(?:\\]|】)\\s*`);
}

/** 제목·구분선·OOC·"계속" 같은 군더더기 줄 지우기 */
function stripJunk(text) {
  return text
    .replace(/```[a-z]*\n?|```/gi, '')
    .replace(/^\s*(?:응답|답변|대답|출력|Response|Reply)\s*[:：]\s*/i, '')
    .split('\n')
    .filter((l) => !/^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/.test(l))           // 구분선
    .filter((l) => !/^\s*\(?\s*(?:OOC|ooc)\b/.test(l))                         // OOC 메모
    .filter((l) => !/^\s*[(（]?\s*(?:계속|To be continued|이야기는 계속된다|그리고 이야기는 계속된다)[.…)）\s]*$/i.test(l))
    .filter((l) => !/^\s*#{1,6}\s+/.test(l))                                   // 제목 줄 (장면 제목 등)
    .join('\n');
}

/** 대사의 따옴표 벗기기 (별표 안의 서술은 건드리지 않음) */
function unquote(line) {
  return line.split(/(\*[^*\n]+\*)/).map((part, i) => {
    if (i % 2 === 1) return part;
    return part.replace(/(^|[\s(])["“”]([^"“”\n]{1,400})["“”](?=$|[\s.,!?…)~])/g, '$1$2')
      .replace(/(^|[\s(])「([^」\n]{1,400})」/g, '$1$2');
  }).join('');
}

/** **굵은 행동** → *행동* (짧은 강조·이름은 그대로) */
function boldToItalic(line) {
  return line.replace(/\*\*([^*\n]{6,}?)\*\*/g, (m, inner) => (/\s/.test(inner) ? `*${inner}*` : m));
}

/** 별표 짝 맞추기: 문단 안에서 홀수면 끝에 닫기 */
function balance(par) {
  const n = (par.replace(/\*\*/g, '').match(/\*/g) || []).length;
  return n % 2 ? par.replace(/\s*$/, '*') : par;
}

/**
 * 별표 없는 서술 문단을 *지문*으로: 인물을 3인칭(이름·그·그녀)으로 가리키고
 * 모든 문장이 "~다."로 끝나는 서술형이면 대사가 아니라 서술로 본다.
 */
function italicizeNarration(par, names) {
  if (!par.trim() || par.includes('*') || /[?？]/.test(par)) return par;
  if (/^\s*@/.test(par) || /^\s*\[/.test(par)) return par;
  const third = new RegExp(`(?:^|[\\s"'(])(?:${[...names.map(escRe), '그녀', '그는', '그가', '그의', '그를', '그에게'].join('|')})(?:[은는이가을를의도와과에게께서]|$|\\s)`);
  if (!third.test(par)) return par;
  const sentences = par.split(/(?<=[.!…])\s+/).map((s) => s.trim()).filter(Boolean);
  if (!sentences.length) return par;
  const narrative = sentences.every((s) => /(?:[었았였했겼렸났쳤졌]다|[ㄴ는한운린인친진핀]다|[가나다라마바사아자차카타파하]다|다)[.!…]*["']?$/.test(s));
  return narrative ? `*${par.trim()}*` : par;
}

/** 괄호 속마음 한 줄 → *(속마음)* */
function parenThought(line) {
  return /^\s*[(（][^()（）]{2,200}[)）]\s*$/.test(line) && !line.includes('*') ? `*${line.trim()}*` : line;
}

/**
 * 한 인물(또는 서술자) 부분 정리
 * @param text  본문
 * @param c     말하는 인물 (없으면 null)
 */
function cleanPart(text, c) {
  const names = c ? nameKeys(c) : [];
  let lines = text.split('\n');
  // 자기 이름 머리말 지우기 (카야: … / **카야:** … / [카야] …) — 줄마다
  if (c && lines.length) {
    const re = prefixRe(c.narrator ? [...names, ...NARR_KEYS] : names);
    const br = c.narrator ? null : bracketRe(names);
    lines = lines.map((l) => { const x = l.replace(re, ''); return br ? x.replace(br, '') : x; });
  }
  lines = lines.map((l) => {
    let x = boldToItalic(l);
    if (!c?.narrator) x = unquote(x);
    else x = x.replace(/^(\s*\[[^\]]{1,16}\]\s*)["“「]([^"”」\n]+)["”」]\s*$/, '$1$2'); // 서술자: [이름] "대사" → [이름] 대사
    return parenThought(x);
  });
  const pars = lines.join('\n').split(/\n{2,}/).map((p) => balance(c?.narrator ? p : italicizeNarration(p, names)));
  return pars.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 여러 인물 응답에서 "카야: …", "**카야**: …", "[카야] …" 처럼 쓴 줄을 @카야 형식으로 바꾸기
 * (참여자 이름일 때만. 서술자의 [경비병] 같은 주변 인물은 그대로)
 */
function toAtFormat(text, characters) {
  const people = characters.filter((c) => !c.narrator);
  const narr = characters.find((c) => c.narrator);
  const out = [];
  for (const line of text.split('\n')) {
    let hit = null;
    for (const c of people) {
      const keys = nameKeys(c);
      const m = line.match(prefixRe(keys)) || line.match(bracketRe(keys));
      if (m) { hit = { c, rest: line.slice(m[0].length) }; break; }
    }
    if (!hit && narr) {
      const m = line.match(prefixRe(NARR_KEYS));
      if (m) hit = { c: narr, rest: line.slice(m[0].length) };
    }
    if (hit) {
      out.push('@' + (hit.c.narrator ? '서술자' : (hit.c.raw?.aliases?.[0] || hit.c.name)));
      if (hit.rest.trim()) out.push(hit.rest);
    } else out.push(line);
  }
  return out.join('\n');
}

/**
 * AI 응답 정리 (저장 전·표시 전)
 * @param text
 * @param o { speaker, characters, ensemble }
 */
export function normalizeReply(text, { speaker = null, characters = [], ensemble = false } = {}) {
  if (!text) return text;
  let t = stripJunk(String(text).replace(/\r\n?/g, '\n'));
  if (ensemble) {
    t = toAtFormat(t, characters);
    // @이름 단위로 나눠 각 부분을 정리
    const blocks = [];
    let cur = { head: null, body: [] };
    for (const line of t.split('\n')) {
      const at = line.match(/^\s*(?:\*\*)?[@＠]\s*(.+?)(?:\*\*)?\s*$/);
      if (at) { blocks.push(cur); cur = { head: at[1].replace(/\*\*/g, '').trim(), body: [] }; }
      else cur.body.push(line);
    }
    blocks.push(cur);
    const byName = (n) => characters.find((c) => nameKeys(c).includes(n)) || (NARR_KEYS.includes(n) ? characters.find((c) => c.narrator) : null);
    return blocks.filter((b) => b.head || b.body.join('').trim()).map((b) => {
      const c = b.head ? byName(b.head) : (characters.find((x) => x.narrator) || null);
      const body = cleanPart(b.body.join('\n'), c);
      return b.head ? `@${b.head}\n${body}` : body;
    }).filter((x) => x.trim()).join('\n\n');
  }
  return cleanPart(t, speaker);
}
