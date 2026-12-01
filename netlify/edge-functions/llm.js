// =============================================================
// Netlify Edge Function — AI API 프록시 (/api/llm)
//
// 하는 일:
//  1. 요청 헤더의 접근 토큰(x-app-token)이 환경변수 APP_ACCESS_TOKEN과 같은지 확인 → 다른 사람은 사용 불가
//  2. 허용된 AI 서비스 주소/경로로만 전달 (임의의 주소로 요청을 보내는 악용 방지)
//  3. API 키는 Netlify 환경변수에서 꺼내 붙인다 → 브라우저에는 키가 전혀 노출되지 않음
//  4. 응답을 스트리밍 그대로 전달 (Edge Function은 실행 시간 제한이 없어 긴 응답도 끊기지 않음)
//  5. IP당 분당 요청 수 제한 (아래 config.rateLimit)
//
// 필요한 환경변수 (Netlify › Site configuration › Environment variables):
//   APP_ACCESS_TOKEN  (필수) 앱 설정에 입력할 비밀 토큰. 길고 무작위인 문자열 권장
//   OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, DEEPSEEK_API_KEY,
//   XAI_API_KEY, OPENROUTER_API_KEY  (쓰는 서비스만)
//   CUSTOM_BASE_URL, CUSTOM_API_KEY  (기타 OpenAI 호환 API를 프록시로 쓸 때)
// =============================================================

const PROVIDERS = {
  openai: { base: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', format: 'openai' },
  anthropic: { base: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY', format: 'anthropic' },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', env: 'GEMINI_API_KEY', format: 'gemini' },
  deepseek: { base: 'https://api.deepseek.com', env: 'DEEPSEEK_API_KEY', format: 'openai' },
  xai: { base: 'https://api.x.ai/v1', env: 'XAI_API_KEY', format: 'openai' },
  openrouter: { base: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', format: 'openai' },
  custom: { base: null, env: 'CUSTOM_API_KEY', format: 'openai' },
};

// 서비스 형식별로 허용하는 경로
const ALLOWED_PATHS = {
  openai: [/^\/chat\/completions$/, /^\/models$/],
  anthropic: [/^\/messages$/, /^\/models(\?limit=\d{1,3})?$/],
  gemini: [/^\/models(\?pageSize=\d{1,3})?$/, /^\/models\/[\w.\-]+:(generateContent|streamGenerateContent\?alt=sse)$/],
};

// 브라우저에서 넘어와도 되는 헤더만 통과
const PASS_HEADERS = ['content-type', 'anthropic-version', 'anthropic-beta', 'x-title'];
const MAX_BODY = 4 * 1024 * 1024;

const env = (k) => (globalThis.Netlify?.env?.get(k)) ?? '';

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

/** 시간 차이로 토큰을 추측하지 못하도록 항상 같은 시간 동안 비교 */
function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'POST만 허용됩니다.' });

  const expected = env('APP_ACCESS_TOKEN');
  if (!expected) return json(503, { error: '서버에 APP_ACCESS_TOKEN 환경변수가 설정되지 않았습니다. Netlify 환경변수를 설정한 뒤 다시 배포하세요.' });
  const token = request.headers.get('x-app-token') || '';
  if (!token || !safeEqual(token, expected)) return json(401, { error: 'Invalid app token (접근 토큰이 올바르지 않습니다).' });

  const len = +(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return json(413, { error: '요청이 너무 큽니다.' });

  let payload;
  try { payload = await request.json(); } catch { return json(400, { error: '잘못된 요청 형식입니다.' }); }

  // 연결 확인용
  if (payload.ping) {
    const configured = Object.entries(PROVIDERS).filter(([, p]) => env(p.env)).map(([k]) => k);
    return json(200, { ok: true, providers: configured });
  }

  const p = PROVIDERS[payload.provider];
  if (!p) return json(400, { error: '지원하지 않는 서비스입니다.' });
  const base = (p.base || env('CUSTOM_BASE_URL')).replace(/\/+$/, '');
  if (!base) return json(400, { error: '서버에 CUSTOM_BASE_URL 환경변수가 없습니다.' });
  const path = String(payload.path || '');
  if (!ALLOWED_PATHS[p.format].some((re) => re.test(path))) return json(400, { error: '허용되지 않은 경로입니다.' });
  const key = env(p.env);
  if (!key && payload.provider !== 'custom') return json(400, { error: `서버에 ${p.env} 환경변수가 설정되지 않았습니다.` });

  const method = payload.method === 'GET' ? 'GET' : 'POST';
  const headers = {};
  for (const [k, v] of Object.entries(payload.headers || {})) if (PASS_HEADERS.includes(k.toLowerCase())) headers[k] = String(v);
  if (key) {
    if (p.format === 'anthropic') headers['x-api-key'] = key;
    else if (p.format === 'gemini') headers['x-goog-api-key'] = key;
    else headers.authorization = `Bearer ${key}`;
  }

  let upstream;
  try {
    upstream = await fetch(base + path, {
      method, headers, body: method === 'POST' ? JSON.stringify(payload.body || {}) : undefined,
      signal: request.signal,
    });
  } catch {
    // 상세 오류(내부 주소 등)는 노출하지 않음
    return json(502, { error: 'AI 서비스에 연결하지 못했습니다.' });
  }

  // 응답 그대로 스트리밍 전달 (키가 담긴 요청 헤더는 응답에 포함되지 않음)
  const out = new Headers();
  out.set('content-type', upstream.headers.get('content-type') || 'application/json');
  out.set('cache-control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers: out });
};

export const config = {
  path: '/api/llm',
  // IP당 60초에 60회까지 (넘으면 429 오류). 필요하면 숫자를 조정하세요.
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
