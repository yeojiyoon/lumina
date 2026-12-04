// 테스트용 가짜 AI 서버 (OpenAI / Anthropic / Gemini 형식 흉내)
// 실제 API 키 없이 앱의 대화·스트리밍·요약 기능을 검증하기 위해 사용
import http from 'node:http';
import { writeFileSync } from 'node:fs';

const port = +(process.env.MOCK_PORT || 9999);
const log = [];
let counter = 0;

function cors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
}

const MESSY = {
  1: '카야: *씩 웃으며* "그래, 가 보자!"\n\n카야는 앞장서서 걸어갔다. 그녀의 붉은 머리가 노을빛에 반짝였다.\n\n"여기가 아스트라리움이야. 생각보다 크지?"\n\n**카야가 뒤를 돌아보며 손짓한다.** 빨리 와!',
  2: '## 학원 정문\n---\n**카야 렌:** 야, 너! *손가락으로 당신을 가리킨다*\n\n(이 녀석, 진짜 길 잃은 거 맞네…)\n\n"내가 안내해 줄게. 대신 나중에 밥 사."\n\n(OOC: 다음 장면에서 루시앙이 등장할 수 있습니다)\n\n그리고 이야기는 계속된다.',
  3: '*바람이 분다. 학원의 종이 낮게 울린다.*\n[경비병] "신입생은 저쪽으로."\n[카야] 야, 가자! 늦겠다!\n**루시앙 드 라벨**: …시끄럽군. *책을 덮는다*',
  4: '카야: *하품하며* 졸려…\n루시앙: 수업 중이다. 조용히 해.\n카야: 쳇, 깐깐하긴.',
  5: '운명의 서술자: *마차가 멈춘다. 절벽 위의 학원이 보인다.*\n\n마부가 문을 열었다. "도착했습니다, 손님."\n\n[카야] "어이, 신입생!"',
};

function replyFor(body, sys) {
  counter++;
  if (/기록 담당자/.test(sys)) {
    return JSON.stringify({
      summary: `요약 #${counter}: 사용자와 캐릭터가 대화를 나누었다.`,
      memories: [
        { type: 'event', content: `테스트 사건 ${counter}이 일어났다.`, keywords: ['사건'] },
        { type: 'relationship', content: '두 사람은 조금 더 친해졌다.', keywords: ['친구'] },
      ],
    });
  }
  const msgs = body.messages || body.contents || [];
  const last = msgs[msgs.length - 1];
  const lastText = last?.content ?? last?.parts?.[0]?.text ?? '';
  // 형식을 어긴 "Gemini 같은" 응답 (#messy1 ~ #messy5)
  const messy = String(lastText).match(/#messy(\d)/);
  if (messy) return MESSY[+messy[1]] || MESSY[1];
  let tags = '';
  if (/고마워|좋아해/.test(lastText)) tags += '\n[[호감 +3]]';
  if (/벨, 칭찬/.test(lastText)) tags += '\n[[호감 벨 +2]]';
  if (/보상/.test(lastText)) tags += '\n[[코인 +20]]';
  if (/싸우자/.test(lastText)) tags += '\n[[전투 회색 안개늑대]]';
  if (/서약 파쇄/.test(lastText)) tags += '\n[[기술 서약 파쇄]]';
  else if (/가르쳐/.test(lastText)) tags += '\n[[기술 쇠망치 베기]]';
  if (/루시앙 이야기/.test(lastText)) tags += '\n*멀리서 루시앙이 이쪽을 노려본다.*';
  // 그룹 채팅(여러 인물 장면): 참여자 목록의 @이름으로 1~2명이 말하는 형식
  if (/여러 인물 장면/.test(sys)) {
    const names = [...sys.matchAll(/\(@([^)]+)\)/g)].map((m) => m[1]).filter((n) => n !== '서술자');
    const nar = /\(@서술자\)/.test(sys);
    const two = /둘 다|모두/.test(lastText);
    let out = '';
    if (nar && /둘러/.test(lastText)) out += `@서술자\n*바람이 분다.*\n[경비병] 지나가시오.\n`;
    const first = names.find((n) => lastText.includes(n)) || names[0] || '인물';
    const second = names.find((n) => n !== first);
    const said = String(lastText).split('\n\n(응답 형식 확인')[0].slice(0, 40);
    out += `@${first}\n*씩 웃는다* (테스트 응답 ${counter}) 나야! ${said}\n`;
    if (two && second) out += `@${second}\n*팔짱을 낀다* …시끄럽군.\n`;
    if (/#cameo/.test(lastText)) out += `@노엘\n*책을 끼고 지나가다 멈춘다* …여기서 뭐 해?\n`;
    return out.trim() + tags;
  }
  return `*고개를 살짝 기울이며* (테스트 응답 ${counter}) ${String(lastText).replace(/[\[\]]/g, '').slice(0, 24)}… 그렇구나. *잠시 생각에 잠긴다*${tags}`;
}

function chunks(text) { const out = []; for (let i = 0; i < text.length; i += 6) out.push(text.slice(i, i + 6)); return out; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://x');
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  log.push({ path: url.pathname + url.search, headers: req.headers, body });
  writeFileSync(new URL('./output/mock-log.json', import.meta.url), JSON.stringify(log, null, 1));

  if (url.pathname === '/__log') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(log)); return; }
  const auth = req.headers.authorization || req.headers['x-api-key'] || req.headers['x-goog-api-key'];
  if (auth && /bad/.test(auth)) { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Incorrect API key provided: bad-key' } })); return; }

  // ----- OpenAI 호환 -----
  if (url.pathname.endsWith('/v1/models') && !url.pathname.includes('anthropic')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'mock-small' }, { id: 'mock-large', pricing: { prompt: '0.000001', completion: '0.000002' } }] }));
    return;
  }
  if (url.pathname.endsWith('/v1/chat/completions')) {
    const sys = body.messages?.find((m) => m.role === 'system')?.content || '';
    const text = replyFor(body, sys);
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const c of chunks(text)) { if (res.destroyed) return; res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`); await sleep(25); }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 321, completion_tokens: 45 } })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }
  // ----- Anthropic -----
  if (url.pathname === '/anthropic/v1/messages') {
    const text = replyFor(body, body.system || '');
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ content: [{ type: 'text', text }], usage: { input_tokens: 50, output_tokens: 10 }, stop_reason: 'end_turn' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 222, output_tokens: 1 } } })}\n\n`);
    for (const c of chunks(text)) { res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: c } })}\n\n`); await sleep(15); }
    res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 33 } })}\n\n`);
    res.write(`event: message_stop\ndata: {"type":"message_stop"}\n\n`);
    res.end();
    return;
  }
  // ----- Gemini -----
  const gm = url.pathname.match(/^\/gemini\/v1beta\/models\/([^:]+):(streamGenerateContent|generateContent)$/);
  if (gm) {
    const text = replyFor(body, body.systemInstruction?.parts?.[0]?.text || '');
    if (gm[2] === 'generateContent') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 12 } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '(생각)', thought: true }] } }] })}\n\n`);
    for (const c of chunks(text)) { res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: c }] } }] })}\n\n`); await sleep(15); }
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 111, candidatesTokenCount: 22 } })}\n\n`);
    res.end();
    return;
  }
  if (url.pathname === '/gemini/v1beta/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ models: [{ name: 'models/gemini-mock', displayName: 'Gemini Mock', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'not found ' + url.pathname } }));
}).listen(port, () => console.log('mock llm on', port));
