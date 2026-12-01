// =============================================================
// lock.js — 앱 잠금(PIN)
// 같은 기기를 다른 사람과 함께 쓸 때 화면을 가리는 용도의 간단한 잠금이다.
// (데이터 자체를 암호화하지는 않는다 — 설정 화면에서 이 한계를 안내한다)
// =============================================================
import { settings, saveSettings } from './store.js';

export async function hashPin(pin, salt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function setPin(pin) {
  const salt = crypto.getRandomValues(new Uint32Array(4)).join('-');
  await saveSettings({ lock: { enabled: true, salt, pinHash: await hashPin(pin, salt) } });
}

export async function disableLock() {
  await saveSettings({ lock: { enabled: false, salt: '', pinHash: '' } });
}

export function checkLock() {
  const l = settings().lock;
  if (!l?.enabled || !l.pinHash) return Promise.resolve();
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'lock-screen';
    el.innerHTML = `
      <div class="lock-box">
        <div class="boot-logo"></div>
        <h2>Lumina</h2>
        <p class="muted">PIN을 입력하세요</p>
        <input type="password" inputmode="numeric" autocomplete="off" maxlength="12" class="pin-input" aria-label="PIN">
        <p class="lock-err" role="alert"></p>
      </div>`;
    document.body.appendChild(el);
    document.getElementById('boot')?.remove();
    const inp = el.querySelector('input');
    inp.focus();
    let fails = 0;
    inp.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      if (await hashPin(inp.value, l.salt) === l.pinHash) { el.remove(); resolve(); }
      else {
        fails++;
        inp.value = '';
        el.querySelector('.lock-err').textContent = fails >= 5 ? 'PIN을 잊었다면 브라우저의 사이트 데이터를 삭제해야 합니다 (모든 데이터가 지워짐).' : 'PIN이 올바르지 않습니다.';
      }
    });
  });
}
