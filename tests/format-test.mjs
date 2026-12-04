// AI 응답 형식 보정 테스트 — Gemini 등이 실제로 자주 내는 "형식 어긴" 응답 모음
// 실행: node tests/format-test.mjs
import { normalizeReply } from '../public/js/format.js';
import { splitEnsemble } from '../public/js/ensemble.js';

const kaya = { id: 'bi:kaya', name: '카야 렌', raw: { aliases: ['카야'] } };
const lucien = { id: 'bi:lucien', name: '루시앙 드 라벨', raw: { aliases: ['루시앙'] } };
const narr = { id: 'bi:narrator', name: '운명의 서술자', narrator: true };
const results = [];
const ok = (name, cond, info = '') => { results.push([name, !!cond]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : `\n   → ${JSON.stringify(info)}`)); };
const one = (t) => normalizeReply(t, { speaker: kaya, characters: [kaya] });
const grp = (t, chars = [narr, kaya, lucien]) => normalizeReply(t, { characters: chars, ensemble: true });
const segs = (t, chars = [narr, kaya, lucien]) => splitEnsemble(t, chars).map((s) => [s.c?.name || s.name || '(장면)', s.text]);

// ---------- 1:1 ----------
let r;
r = one('카야: *씩 웃으며* "그래, 가 보자!"');
ok('이름 머리말 + 따옴표 제거', r === '*씩 웃으며* 그래, 가 보자!', r);
r = one('**카야 렌:** "안녕?" *손을 흔든다*');
ok('굵은 이름 머리말 제거', r === '안녕? *손을 흔든다*', r);
r = one('[카야] 뭐야, 왜 그렇게 봐?');
ok('[이름] 머리말 제거', r === '뭐야, 왜 그렇게 봐?', r);
r = one('카야는 고개를 갸웃거렸다. 그녀의 붉은 머리가 바람에 흔들렸다.\n\n뭐야, 너 길 잃었어?');
ok('별표 없는 3인칭 서술 → 지문', r === '*카야는 고개를 갸웃거렸다. 그녀의 붉은 머리가 바람에 흔들렸다.*\n\n뭐야, 너 길 잃었어?', r);
r = one('좋다. 그럼 내일 보자.');
ok('"~다"로 끝나는 대사는 그대로', r === '좋다. 그럼 내일 보자.', r);
r = one('**카야가 당신의 손을 잡아끈다.** 이쪽이야!');
ok('굵은 행동 → 지문', r === '*카야가 당신의 손을 잡아끈다.* 이쪽이야!', r);
r = one('## 장면 1\n---\n*하품한다* 졸려.\n\n(OOC: 이 장면은 분위기 전환입니다)');
ok('제목·구분선·OOC 제거', r === '*하품한다* 졸려.', r);
r = one('*창밖을 보며 오늘은 비가 오네.');
ok('닫히지 않은 별표 닫기', r === '*창밖을 보며 오늘은 비가 오네.*', r);
r = one('(이 녀석, 은근 귀엽네…)\n뭐, 따라와.');
ok('괄호 속마음 → 지문', r === '*(이 녀석, 은근 귀엽네…)*\n뭐, 따라와.', r);
r = one('*하늘을 본다* 비 오겠다.\n\n그리고 이야기는 계속된다.');
ok('"이야기는 계속된다" 제거', r === '*하늘을 본다* 비 오겠다.', r);
r = one('*카야가 "좋아"라고 중얼거린다.*');
ok('지문 안의 따옴표는 그대로', r === '*카야가 "좋아"라고 중얼거린다.*', r);
r = one('그 "등불 없는 자"라는 소문, 진짜야?');
ok('문장 속 강조 따옴표는 그대로', r === '그 "등불 없는 자"라는 소문, 진짜야?', r);
r = one('응답: *눈을 깜빡인다* 응?');
ok('"응답:" 머리말 제거', r === '*눈을 깜빡인다* 응?', r);
r = one('「어서 와.」 *문을 연다*');
ok('「」 대사 괄호 제거', r === '어서 와. *문을 연다*', r);

r = one('## 학원 정문\n**카야 렌:** 야, 너! *가리킨다*\n카야: 따라와.');
ok('제목 다음 줄·여러 줄의 이름 머리말 제거', r === '야, 너! *가리킨다*\n따라와.', r);

// ---------- 여러 인물 ----------
r = grp('카야: *웃는다* 왔어?\n루시앙: *팔짱을 낀다* 늦었군.');
ok('그룹: "이름:" → 인물별 분리', JSON.stringify(segs(r)) === JSON.stringify([['카야 렌', '*웃는다* 왔어?'], ['루시앙 드 라벨', '*팔짱을 낀다* 늦었군.']]), segs(r));
r = grp('*바람이 분다.*\n[경비병] "지나가시오."\n[카야] 야, 가자!\n**루시앙 드 라벨**: …흥.');
ok('그룹: 서술 + 주변 인물 + [참여자] + 굵은 이름', JSON.stringify(segs(r)) === JSON.stringify([['운명의 서술자', '*바람이 분다.*\n[경비병] 지나가시오.'], ['카야 렌', '야, 가자!'], ['루시앙 드 라벨', '…흥.']]), segs(r));
r = grp('@카야 렌\n"좋아!" *뛰어간다*\n\n@루시앙\n루시앙은 한숨을 쉬었다. 그는 천천히 뒤따랐다.');
ok('그룹: 전체 이름 @, 따옴표·서술 정리', JSON.stringify(segs(r)) === JSON.stringify([['카야 렌', '좋아! *뛰어간다*'], ['루시앙 드 라벨', '*루시앙은 한숨을 쉬었다. 그는 천천히 뒤따랐다.*']]), segs(r));
r = grp('**@카야**\n*손을 흔든다* 여기야!');
ok('그룹: 굵은 @이름', JSON.stringify(segs(r)) === JSON.stringify([['카야 렌', '*손을 흔든다* 여기야!']]), segs(r));
r = grp('@서술자\n*종이 울린다.*\n@카야\n카야: 수업 시작이다!');
ok('그룹: @ 아래 또 이름 머리말', JSON.stringify(segs(r)) === JSON.stringify([['운명의 서술자', '*종이 울린다.*'], ['카야 렌', '수업 시작이다!']]), segs(r));
r = grp('서술자: *안개가 걷힌다.*\n카야 렌 — 저기 봐!', [narr, kaya]);
ok('그룹: "서술자:" / "이름 —"', JSON.stringify(segs(r, [narr, kaya])) === JSON.stringify([['운명의 서술자', '*안개가 걷힌다.*'], ['카야 렌', '저기 봐!']]), segs(r, [narr, kaya]));
r = grp('*정적이 흐른다.*', [kaya, lucien]);
ok('그룹(서술자 없음): 이름 없는 서술은 장면 묘사', segs(r, [kaya, lucien])[0][0] === '(장면)', segs(r, [kaya, lucien]));
r = grp('카야: 루시앙: 이건 이름이 두 번');
ok('그룹: 이상한 입력도 오류 없이', typeof r === 'string');

// ---------- 서술자 1인 ----------
r = normalizeReply('운명의 서술자: *마차가 멈춘다.*\n[카야] "도착!"', { speaker: narr, characters: [narr] });
ok('서술자: 머리말 제거, [이름] 대사 따옴표 제거', r === '*마차가 멈춘다.*\n[카야] 도착!', r);

const passed = results.filter((x) => x[1]).length;
console.log(`\n결과: ${passed}/${results.length} 통과`);
process.exit(passed === results.length ? 0 : 1);
