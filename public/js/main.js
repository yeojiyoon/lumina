// =============================================================
// main.js — 앱 시작점: 데이터 불러오기, 테마 적용, 화면 전환(라우터), PWA 등록
// =============================================================
import { initAudio, setScene } from './audio.js';
import * as account from './account.js';
import { connectHandlers, loginDialog } from './views/account-ui.js';
import * as store from './store.js';
import { openDB } from './db.js';
import { toast, icon, modal } from './ui.js';
import { renderSidebar, drawHud } from './views/sidebar.js';
import { applyTheme } from './theme.js';
import { checkLock } from './lock.js';
import { loadGame, game, saveGame, markMet } from './game/state.js';
import { loadMods } from './game/content.js';

// 화면(뷰) 모듈은 필요할 때만 불러온다 (첫 실행 속도 향상)
const ROUTES = [
  { re: /^\/?$/, view: () => import('./views/home.js'), home: true },
  { re: /^\/chat\/([^/]+)$/, view: () => import('./views/chat.js'), chat: true },
  { re: /^\/new-chat(?:\/([^/]+))?$/, view: () => import('./views/newchat.js') },
  { re: /^\/map$/, view: () => import('./views/map.js'), tab: 'map' },
  { re: /^\/shop\/([^/]+)$/, view: () => import('./views/shop.js'), tab: 'map' },
  { re: /^\/people(?:\/([^/]+))?$/, view: () => import('./views/people.js'), tab: 'people' },
  { re: /^\/person\/([^/]+)$/, view: () => import('./views/person.js'), tab: 'people' },
  { re: /^\/hero$/, view: () => import('./views/hero.js'), tab: 'hero' },
  { re: /^\/codex$/, view: () => import('./views/codex.js'), tab: 'codex' },
  { re: /^\/characters$/, view: () => import('./views/characters.js'), tab: 'people' },
  { re: /^\/character\/([^/]+)$/, view: () => import('./views/character-edit.js'), tab: 'people' },
  { re: /^\/worlds$/, view: () => import('./views/worlds.js'), tab: 'codex' },
  { re: /^\/world\/([^/]+)$/, view: () => import('./views/world-edit.js'), tab: 'codex' },
  { re: /^\/personas$/, view: () => import('./views/personas.js'), tab: 'hero' },
  { re: /^\/persona\/([^/]+)$/, view: () => import('./views/persona-edit.js'), tab: 'hero' },
  { re: /^\/settings(?:\/([^/]+))?$/, view: () => import('./views/settings.js'), tab: 'settings' },
];

let cleanup = null;
let routeToken = 0;

export function navigate(path) {
  if (location.hash !== '#' + path) location.hash = path;
  else route();
}

/** 저장되지 않은 변경이 있는 화면은 이 함수를 등록해 이동 전 확인을 받는다 */
let leaveGuard = null;
export function setLeaveGuard(fn) { leaveGuard = fn; }
let lastHash = location.hash;

async function route() {
  const path = location.hash.replace(/^#/, '') || '/';
  if (leaveGuard && location.hash !== lastHash) {
    const ok = await leaveGuard();
    if (!ok) { history.replaceState(null, '', lastHash || '#/'); return; }
  }
  leaveGuard = null;
  lastHash = location.hash;
  const token = ++routeToken;
  const r = ROUTES.find((x) => x.re.test(path)) || ROUTES[0];
  const params = path.match(r.re)?.slice(1) || [];

  document.body.classList.toggle('at-home', !!r.home);
  document.body.classList.toggle('in-chat', !!r.chat);
  renderTabbar(r.tab || (r.home ? 'chats' : r.chat ? 'chats' : ''));
  // 화면·장소에 맞는 배경음악
  const scene = r.home ? 'home' : r.chat ? 'chat' : path.startsWith('/map') ? 'map' : path.startsWith('/shop') ? 'shop'
    : path.startsWith('/codex') || path.startsWith('/world') ? 'codex' : r.tab === 'people' ? 'people' : r.tab === 'hero' ? 'hero' : '';
  if (scene) setScene(scene, { region: game().location });
  renderSidebar(document.getElementById('sidebar'), { activeChatId: r.chat ? params[0] : null, tab: r.tab });

  try { cleanup?.(); } catch (e) { console.error(e); }
  cleanup = null;
  const main = document.getElementById('main');
  let mod;
  try {
    // 느린 데이터망·새 버전 배포 직후에는 화면 파일을 못 받아올 수 있음 → 잠깐 뒤 한 번 더 시도
    mod = await r.view().catch(() => new Promise((res) => setTimeout(res, 1200)).then(() => r.view()));
  } catch (e) {
    console.error(e);
    if (token !== routeToken) return;
    main.innerHTML = `<div class="page"><div class="empty"><h3>화면 파일을 받아오지 못했습니다</h3><p>인터넷 연결이 느리거나 방금 새 버전이 올라온 경우입니다. 새로고침하면 대부분 해결됩니다.</p><button class="btn primary" onclick="location.reload()">새로고침</button></div></div>`;
    return;
  }
  if (token !== routeToken) return; // 그 사이 다른 화면으로 이동함
  main.scrollTop = 0;
  main.innerHTML = '';
  try {
    cleanup = (await mod.render(main, params)) || null;
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="page"><div class="empty"><h3>화면을 불러오지 못했습니다</h3><p>${String(e.message || e)}</p><a class="btn" href="#/">처음으로</a></div></div>`;
  }
}

function renderTabbar(active) {
  const tabs = [
    ['chats', '#/', 'chat', '이야기'],
    ['map', '#/map', 'map', '지도'],
    ['people', '#/people', 'users', '인물'],
    ['hero', '#/hero', 'sword', '모험가'],
    ['settings', '#/settings', 'settings', '설정'],
  ];
  document.getElementById('tabbar').innerHTML = tabs.map(([k, href, ic, label]) =>
    `<a href="${href}" class="${active === k ? 'active' : ''}">${icon(ic, 22)}<span>${label}</span></a>`).join('');
}

// ---------- PWA: 서비스 워커 등록 및 업데이트 안내 ----------
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const promptUpdate = (worker) => {
      const bar = document.createElement('div');
      bar.className = 'update-bar';
      bar.innerHTML = `<span>새 버전이 준비되었습니다.</span><button class="btn primary sm">업데이트</button>`;
      bar.querySelector('button').onclick = () => worker.postMessage('skipWaiting');
      document.body.appendChild(bar);
    };
    // 예전 버전에서 "업데이트" 버튼을 안 눌러 대기 중인 새 버전이 있으면 바로 적용
    if (reg.waiting) reg.waiting.postMessage('skipWaiting');
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) w.postMessage('skipWaiting');
      });
    });
    // 앱을 열 때, 다시 볼 때, 30분마다 새 버전 확인
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    void promptUpdate;
  }).catch((e) => console.warn('서비스 워커 등록 실패', e));
  // 업데이트로 새 서비스 워커가 활성화되면 새 버전으로 다시 불러오기 (첫 설치 때는 제외)
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

// ---------- 시작 ----------
async function boot() {
  try {
    await openDB();
    await store.loadSettings();
    await store.loadProviders();
    await loadGame();
    await loadMods();
    await account.init();
    initAudio();
  } catch (e) {
    document.getElementById('boot')?.remove();
    document.getElementById('main').innerHTML = `<div class="page"><div class="empty"><h3>데이터를 불러오지 못했습니다</h3><p>${e.message}</p><p class="muted">시크릿 모드이거나 브라우저 저장소가 꺼져 있으면 앱을 사용할 수 없습니다.</p></div></div>`;
    return;
  }
  applyTheme();
  store.onChange((type) => {
    if (type === 'settings') applyTheme();
    if (type === 'game') drawHud();
    if (['chats', 'characters', 'personas'].includes(type)) {
      const m = location.hash.match(/^#\/chat\/([^/]+)/);
      renderSidebar(document.getElementById('sidebar'), { activeChatId: m?.[1] || null, refreshOnly: true });
    }
  });
  await checkLock();
  // 로그인한 기기: 다른 기기에서 이어서 한 기록이 있으면 먼저 불러옴 (인터넷이 느리면 8초 뒤 그냥 시작)
  connectHandlers();
  if (account.isLoggedIn()) {
    const r = await Promise.race([account.check({ startup: true }).catch(() => 'none'), new Promise((res) => setTimeout(() => res('timeout'), 8000))]);
    if (r === 'pulled') return; // 불러온 뒤 새로고침됨
  }
  document.getElementById('boot')?.remove();
  window.addEventListener('hashchange', route);
  await route();
  registerSW();

  // 브라우저가 저장 공간이 부족할 때 데이터를 임의로 지우지 않도록 "영구 저장" 요청
  if (navigator.storage?.persist) {
    const persisted = await navigator.storage.persisted?.();
    if (!persisted) navigator.storage.persist().catch(() => {});
  }
  // 처음 실행: 모험 시작(이름 정하기) → 프롤로그 채팅 생성
  if (!game().started) await onboarding();
}

async function onboarding() {
  const { esc } = await import('./utils.js');
  let name = '';
  const choice = await modal({
    title: '황혼의 아스트라리움',
    dismissible: false,
    body: `<div class="onboard">
      <div class="hero-logo"></div>
      <p class="lore-text">213년 전, 대륙을 비추던 대등불이 꺼졌다.<br>그 뒤로 하늘은 끝나지 않는 황혼에 잠겼고, 죽은 자는 재가 되어 떠돈다.</p>
      <p class="lore-text">당신은 실종된 학장의 추천장을 품고 마법학원 <b>아스트라리움</b>에 도착한 신입생이다.<br>불씨 하나 없는 몸으로. 남들에게 보이지 않는 금빛 실을 보며.</p>
      <label class="field"><span>당신의 이름</span><input id="ob-name" maxlength="20" placeholder="이름을 입력하세요"></label>
      <label class="field"><span>성별</span><select id="ob-gender"><option value="남성">남성</option><option value="여성">여성</option><option value="">밝히지 않음</option></select></label>
      <label class="field"><span>신분</span><select id="ob-status">${['평민', '몰락 귀족', '남작가 자제', '자작가 자제', '백작가 자제', '후작가 자제', '공작가 자제', '귀족의 서자', '기사 가문', '부유한 상인 가문', '천민 (재부)', '노예 (낙인)', '외국인', '출신 불명'].map((x) => `<option>${x}</option>`).join('')}</select></label>
      <label class="field"><span>한 줄 소개 (선택)</span><input id="ob-desc" maxlength="80" placeholder="예: 국경 마을에서 온 말수 적은 소년"></label>
      <p class="muted small">외형·백스토리·초상화 등 자세한 설정은 나중에 <b>모험가 › 프로필 편집</b>에서 언제든 바꿀 수 있습니다.</p>
    </div>`,
    actions: [{ label: '다른 기기 기록 불러오기 (로그인)', value: 'login', kind: 'ghost' }, { label: '여정을 시작한다', value: true, kind: 'primary', onClick: (m) => {
      name = m.querySelector('#ob-name').value.trim();
      if (!name) { toast('이름을 입력하세요.', 'error'); return false; }
      onboarding.desc = m.querySelector('#ob-desc').value.trim();
      onboarding.gender = m.querySelector('#ob-gender').value;
      onboarding.status = m.querySelector('#ob-status').value;
    } }],
  });
  if (choice === 'login') {
    // 폰에서 쓰던 계정으로 로그인 → 저장된 기록이 있으면 불러온 뒤 새로고침, 없으면 다시 시작 화면
    const r = await loginDialog({ freshDevice: true }).catch((e) => { toast(e.message, 'error', 6000); return false; });
    if (r === 'pulled') return; // 곧 새로고침됨
    if (!game().started) return onboarding();
    return;
  }
  const persona = store.newPersona({ name, gender: onboarding.gender || '', status: onboarding.status || '', background: onboarding.desc || '', other: '마법학원 아스트라리움의 신입생. 불씨(마법 친화력)가 없는 "등불 없는 자".' });
  await store.save('personas', persona);
  await store.saveSettings({ defaultPersonaId: persona.id });
  const g = game();
  g.started = true;
  markMet('narrator'); markMet('kaya');
  await saveGame();
  const { createChat } = await import('./views/newchat.js');
  const chat = await createChat({ characterIds: ['bi:narrator'], personaId: persona.id, title: '프롤로그 · 등대도시 루멘홀드' });
  g.lastChatId = chat.id; await saveGame();
  if (!store.providers().length) {
    const go = await modal({
      title: 'AI 연결',
      body: `<p>이야기를 진행하려면 AI 서비스(OpenAI, Claude, Gemini, DeepSeek 등)의 <b>API 키</b>가 필요합니다.</p>
        <ul class="bul"><li>지도·전투·상점·호감도는 AI 없이 기기 안에서 계산되어 <b>비용이 들지 않습니다</b>.</li>
        <li>모든 기록은 이 기기의 브라우저 안에만 저장됩니다. 정기적으로 백업하세요.</li></ul>`,
      actions: [{ label: '나중에', value: false }, { label: 'API 연결하기', value: true, kind: 'primary' }],
    });
    if (go) { navigate('/settings/api'); return; }
  }
  navigate('/chat/' + chat.id);
}

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  const msg = e.reason?.message || String(e.reason || '');
  if (msg && /dynamically imported module|Importing a module script failed/i.test(msg)) return; // 화면 쪽에서 안내
  if (msg && !/AbortError|aborted/i.test(msg)) toast('오류: ' + msg.slice(0, 160), 'error', 5000);
});

boot();
