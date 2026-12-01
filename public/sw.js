// =============================================================
// sw.js — 서비스 워커: 앱 파일을 저장해 두어 오프라인에서도 열리고 빠르게 실행되게 함
// 앱 파일은 항상 서버의 최신 버전을 먼저 받아오고, 인터넷이 없을 때만 저장된 사본을 씁니다.
// 큰 업데이트를 배포할 때 VERSION을 올리면 사용자에게 "새 버전" 안내가 표시됩니다. (사용자 데이터는 지워지지 않음)
// =============================================================
const VERSION = 'lumina-v2.2.0';
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/main.js', 'js/db.js', 'js/store.js', 'js/utils.js', 'js/ui.js', 'js/theme.js', 'js/lock.js',
  'js/markdown.js', 'js/tokens.js', 'js/providers.js', 'js/llm.js', 'js/prompt.js', 'js/memory.js',
  'js/forms.js', 'js/modelpicker.js', 'js/budget.js', 'js/importexport.js', 'js/sync.js',
  'js/views/sidebar.js', 'js/views/home.js', 'js/views/chat.js', 'js/views/chat-panels.js', 'js/views/newchat.js',
  'js/views/characters.js', 'js/views/character-edit.js', 'js/views/worlds.js', 'js/views/world-edit.js',
  'js/views/personas.js', 'js/views/persona-edit.js', 'js/views/settings.js', 'js/views/model-sheet.js',
  'js/views/map.js', 'js/views/battle.js', 'js/views/shop.js', 'js/views/people.js', 'js/views/person.js', 'js/views/hero.js', 'js/views/codex.js',
  'js/game/content.js', 'js/game/content.dat.js', 'js/game/state.js', 'js/game/chars.js', 'js/game/tags.js', 'js/game/combat.js', 'js/game/gameprompt.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // 다른 사이트(AI API 등)와 서버 함수(/api/)는 캐시하지 않음
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // 앱 파일: 네트워크 우선(항상 최신 버전), 오프라인이거나 응답이 늦으면 저장된 사본 사용
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await Promise.race([
        fetch(req, { cache: 'no-cache' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
      ]);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
      return Response.error();
    }
  })());
});
