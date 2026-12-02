// =============================================================
// views/account-ui.js — 로그인 창, 기록 선택(덮어쓰기) 창, 설정 화면의 계정 카드
// =============================================================
import * as account from '../account.js';
import { modal, toast, icon } from '../ui.js';
import { esc, formatDateTime } from '../utils.js';

const when = (meta) => meta ? `${meta.device ? esc(meta.device) + ' · ' : ''}${formatDateTime(meta.ts)}` : '';

/** 어느 기록을 남길지 고르는 창 → 'cloud' | 'local' | null */
export async function chooseSide({ title, text, meta, laterLabel = '' }) {
  return modal({
    title,
    dismissible: !!laterLabel,
    body: `<p>${text}</p>
      ${meta ? `<p class="muted small">클라우드 기록: ${when(meta)} 저장</p>` : ''}
      <div class="choice-list">
        <button class="choice" data-v="cloud"><b>${icon('download', 16)} 저장된 기록 불러오기</b><span>이 기기의 지금 기록은 지워지고, 클라우드 기록으로 바뀝니다.</span></button>
        <button class="choice" data-v="local"><b>${icon('upload', 16)} 이 기기 기록으로 덮어쓰기</b><span>클라우드 기록은 지워지고, 이 기기 기록이 저장됩니다. 다른 기기도 다음에 열 때 이 기록으로 바뀝니다.</span></button>
      </div>
      <p class="muted small">헷갈리면 먼저 설정 › 데이터 › 백업 파일 저장으로 지금 기록을 따로 받아 두세요.</p>`,
    actions: laterLabel ? [{ label: laterLabel, value: null }] : [],
    onMount: (el, close) => el.querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => close(b.dataset.v))),
  });
}

async function apply(side) {
  if (side === 'cloud') { toast('저장된 기록을 불러오는 중…', 'info', 2500); await account.pull({ reload: true }); }
  if (side === 'local') { await account.push({ force: true }); toast('이 기기 기록을 저장했습니다.', 'success'); }
}

/** 앱이 실행 중일 때 다른 기기 기록이 생기면 띄울 창 연결 */
export function connectHandlers() {
  account.setHandlers({
    onNewer: async (meta) => {
      const side = await chooseSide({ title: '다른 기기에서 새 기록이 있어요', text: '다른 기기에서 이어서 한 기록이 저장되어 있습니다. 불러올까요?', meta, laterLabel: '나중에' });
      if (!side) { account.snooze(meta.snapId); return; }
      apply(side).catch((e) => toast(e.message, 'error', 6000));
    },
    onConflict: async (meta) => {
      const side = await chooseSide({ title: '두 기기 기록이 달라요', text: '이 기기와 다른 기기에서 각각 바뀐 내용이 있습니다. 어느 쪽 기록을 남길까요? (한쪽만 남길 수 있어요)', meta });
      apply(side).catch((e) => toast(e.message, 'error', 6000));
    },
  });
}

/**
 * 로그인 창
 * @param {boolean} freshDevice 처음 실행한 기기(기록 없음)에서 여는 경우 → 저장된 기록이 있으면 바로 불러옴
 * @returns 로그인했으면 true
 */
export async function loginDialog({ freshDevice = false } = {}) {
  let result = null;
  const ok = await modal({
    title: '로그인 · 폰/PC 연동',
    body: `<p class="muted small">같은 아이디·비밀번호로 로그인한 기기끼리 기록이 자동으로 맞춰집니다. <b>처음 쓰는 아이디면 계정이 새로 만들어져요.</b></p>
      <label class="field"><span>아이디</span><input id="ac-user" autocomplete="username" autocapitalize="none" maxlength="30" placeholder="예: yeoji"></label>
      <label class="field"><span>비밀번호 (6자 이상)</span><input id="ac-pass" type="password" autocomplete="current-password" maxlength="100"></label>
      <p class="muted small">⚠️ 기록은 이 비밀번호로 암호화되어 저장됩니다. 서버(Netlify)도 내용을 볼 수 없어서, <b>비밀번호를 잊으면 저장된 기록을 되찾을 수 없어요.</b> API 키도 암호화된 상태로 함께 옮겨집니다.</p>`,
    actions: [{ label: '취소', value: false }, { label: '로그인', value: true, kind: 'primary', onClick: async (m) => {
      const btn = m.querySelector('.modal-actions .btn.primary');
      btn.disabled = true; btn.textContent = '확인 중…';
      try {
        result = await account.login(m.querySelector('#ac-user').value, m.querySelector('#ac-pass').value);
      } catch (e) {
        toast(e.message, 'error', 6000);
        btn.disabled = false; btn.textContent = '로그인';
        return false;
      }
    } }],
  });
  if (!ok || !result) return false;

  if (result.cloudHasData) {
    // 저장된 기록이 있는 계정
    if (freshDevice) { toast('저장된 기록을 불러오는 중…', 'info', 2500); await account.pull({ reload: true }); return 'pulled'; }
    const side = await chooseSide({ title: '이 계정에 저장된 기록이 있어요', text: '이 기기에도 기록이 있습니다. 어느 쪽을 쓸까요?', meta: result.meta });
    await apply(side);
  } else {
    // 새 계정이거나 아직 저장된 기록이 없음 → 이 기기 기록을 바로 저장
    await account.push({ force: true });
    toast(result.created ? '계정을 만들고 이 기기의 기록을 저장했습니다.' : '로그인하고 이 기기의 기록을 저장했습니다.', 'success', 4000);
  }
  return true;
}

/** 설정 › 데이터 화면 맨 위의 계정 카드 */
export function accountCardHTML() {
  const s = account.status();
  if (!s.loggedIn) {
    return `<section class="card" id="acct-card">
      <h3>${icon('cloud', 18)} 로그인 · 폰/PC 연동</h3>
      <p class="muted small">아이디와 비밀번호만 정하면 폰과 PC의 기록이 자동으로 맞춰집니다. 이 기기에 있는 기록은 로그인할 때 저장돼요 (다른 기기 기록이 이미 있으면 어느 쪽을 남길지 물어봅니다).</p>
      <button class="btn primary" id="acct-login">${icon('cloud', 16)} 로그인 / 계정 만들기</button>
    </section>`;
  }
  return `<section class="card" id="acct-card">
    <h3>${icon('cloud', 18)} 로그인됨: ${esc(s.user)}</h3>
    <p class="muted small" id="acct-status">${statusText(s)}</p>
    <p class="muted small">기록이 바뀌면 몇 초 뒤 자동으로 저장되고, 다른 기기에서 앱을 열면 자동으로 불러옵니다.</p>
    <div class="btn-row">
      <button class="btn" id="acct-sync">${icon('refresh', 16)} 지금 동기화</button>
      <button class="btn ghost" id="acct-logout">로그아웃</button>
    </div>
  </section>`;
}
function statusText(s) {
  if (s.busy) return '동기화 중…';
  if (s.error) return '⚠️ ' + esc(s.error);
  return `${s.dirty ? '저장 대기 중 · ' : ''}마지막 동기화: ${s.lastSync ? formatDateTime(s.lastSync) : '아직 없음'}`;
}

export function bindAccountCard(root, redraw) {
  root.querySelector('#acct-login')?.addEventListener('click', async () => { if (await loginDialog()) redraw(); });
  root.querySelector('#acct-logout')?.addEventListener('click', async () => {
    await account.logout();
    toast('로그아웃했습니다. 이 기기의 기록은 그대로 남아 있어요.', 'info', 4000);
    redraw();
  });
  root.querySelector('#acct-sync')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await account.check({ startup: false });
      if (r === 'none' || r === 'pushed') toast('최신 상태입니다.', 'success');
    } catch (err) { toast(err.message, 'error', 6000); }
    e.target.disabled = false;
  });
  const el = root.querySelector('#acct-status');
  if (el) {
    const off = account.onStatus((s) => { if (!el.isConnected) { off(); return; } el.innerHTML = statusText(s); });
  }
}
