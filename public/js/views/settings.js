// =============================================================
// views/settings.js — 환경설정
// 탭: API 연결 / 생성 옵션 / 메모리 / 화면 / 사용량·비용 / 데이터 관리 / 개인정보·보안 / 앱 정보
// =============================================================
import * as store from '../store.js';
import { icon, toast, modal, confirmDialog, promptDialog } from '../ui.js';
import { esc, uid, formatBytes, formatUSD, formatDateTime, pickFile } from '../utils.js';
import { formatKRW, krwRate, BUDGET_PRESETS, budgetStatus } from '../budget.js';
import { PROVIDER_TYPES } from '../providers.js';
import { fetchModels, testConnection } from '../llm.js';
import { modelPicker, modelsOf } from '../modelpicker.js';
import { ACCENTS } from '../theme.js';
import { priceKey } from '../tokens.js';
import { downloadBackup, restoreBackup, importChatFile } from '../importexport.js';
import { pushToCloud, pullFromCloud, cloudInfo } from '../sync.js';
import { accountCardHTML, bindAccountCard } from './account-ui.js';
import { LENGTHS } from '../prompt.js';
import { audioSettings, applyVolumes, TRACKS, playTrack, previewTrack, sfx, SFX_NAMES, currentTrack } from '../audio.js';
import { setPin, disableLock } from '../lock.js';
import * as db from '../db.js';
import { navigate } from '../main.js';

export const APP_VERSION = '2.8.0'; // 새 기능을 올릴 때마다 올림 (설정 › 앱 정보에서 확인)

const TABS = [
  ['api', 'API 연결', 'key'], ['gen', '생성 옵션', 'sparkle'], ['memory', '메모리·로어북', 'brain'],
  ['look', '화면', 'palette'], ['sound', '소리', 'music'], ['usage', '사용량·비용', 'chart'], ['data', '데이터 · 로그인', 'database'],
  ['privacy', '개인정보·보안', 'shield'], ['about', '앱 정보·설치', 'info'],
];

export async function render(el, [tab]) {
  tab = TABS.some((t) => t[0] === tab) ? tab : (matchMedia('(max-width: 899px)').matches ? '' : 'api');
  if (!tab) {
    // 모바일: 탭 목록 화면
    el.innerHTML = `<div class="page narrow"><header class="page-head"><h2>설정</h2></header>
      <div class="menu-list">${TABS.map(([k, l, ic]) => `<a href="#/settings/${k}">${icon(ic)}<span>${l}</span>${icon('right', 18)}</a>`).join('')}</div>
      <p class="muted small center">Lumina v${APP_VERSION}</p></div>`;
    return;
  }
  el.innerHTML = `
    <div class="page settings">
      <header class="page-head"><a href="#/settings" class="icon-btn back-btn mobile-only" aria-label="뒤로">${icon('back')}</a><h2>설정</h2></header>
      <div class="settings-wrap">
        <nav class="settings-nav">${TABS.map(([k, l, ic]) => `<a href="#/settings/${k}" class="${k === tab ? 'active' : ''}">${icon(ic, 18)}<span>${l}</span></a>`).join('')}</nav>
        <div class="settings-body" id="sbody"></div>
      </div>
    </div>`;
  const body = el.querySelector('#sbody');
  await ({ api: apiTab, gen: genTab, memory: memoryTab, look: lookTab, sound: soundTab, usage: usageTab, data: dataTab, privacy: privacyTab, about: aboutTab })[tab](body);
}

// =============================================================
// API 연결
// =============================================================
async function apiTab(body) {
  const draw = () => {
    const list = store.providers();
    const s = store.settings();
    body.innerHTML = `
      <section class="card">
        <div class="card-head"><h3>AI 서비스</h3><button class="btn primary sm" id="add">${icon('plus', 16)} 서비스 추가</button></div>
        <p class="muted small">사용할 AI 서비스의 API 키를 등록하세요. 여러 서비스를 등록하고 캐릭터·채팅방마다 다른 모델을 쓸 수 있습니다.</p>
        ${list.length ? list.map((p) => `
          <div class="prov" data-id="${p.id}">
            <div class="prov-main">
              <b>${esc(p.name)}</b>
              <span class="muted small">${esc(PROVIDER_TYPES[p.type]?.label || p.type)} · ${p.useProxy ? '프록시 경유 (키는 서버에 보관)' : (p.apiKey ? '키 등록됨 ' + esc(maskKey(p.apiKey)) : '<span class="warn">키 없음</span>')} · 모델 ${modelsOf(p).length}개</span>
            </div>
            <div class="btn-row">
              <button class="btn sm" data-a="test">${icon('check', 14)} 연결 테스트</button>
              <button class="btn sm" data-a="models">${icon('refresh', 14)} 모델 불러오기</button>
              <button class="btn sm" data-a="edit">${icon('edit', 14)} 수정</button>
              <button class="btn sm ghost danger" data-a="del">${icon('trash', 14)}</button>
            </div>
          </div>`).join('') : `<div class="empty small">${icon('key', 32)}<p>등록된 서비스가 없습니다.</p></div>`}
      </section>

      <section class="card">
        <h3>기본 대화 모델</h3>
        <p class="muted small">캐릭터나 채팅방에 따로 지정하지 않으면 이 모델을 사용합니다.</p>
        <div id="def-model"></div>
        <div class="row-end"><button class="btn primary sm" id="save-def">저장</button></div>
      </section>

      <section class="card">
        <h3>${icon('shield', 18)} 프록시 (서버리스 함수) 설정</h3>
        <p class="muted small">"프록시 사용"을 켠 서비스는 API 키를 브라우저에 저장하지 않고, Netlify 환경변수에 보관된 키로 내 서버 함수가 대신 호출합니다. 브라우저 직접 호출이 차단되는 서비스도 이 방식으로 사용할 수 있습니다. 설치 가이드의 "환경변수 설정"을 참고하세요.</p>
        <label class="field"><span>프록시 주소</span><input id="px-url" value="${esc(s.proxy.url)}" placeholder="/api/llm"><small>Netlify에 배포했다면 기본값 그대로 두세요.</small></label>
        <label class="field"><span>접근 토큰 (APP_ACCESS_TOKEN)</span><input id="px-token" type="password" value="${esc(s.proxy.token)}" autocomplete="off" placeholder="Netlify 환경변수에 넣은 것과 같은 값"></label>
        <div class="row-end"><button class="btn sm" id="px-test">연결 확인</button><button class="btn primary sm" id="px-save">저장</button></div>
      </section>`;

    const dm = modelPicker(body.querySelector('#def-model'), s.gen.providerId ? { providerId: s.gen.providerId, model: s.gen.model } : null, { showParams: false });
    body.querySelector('#save-def').onclick = async () => {
      const v = dm.get();
      if (!v?.model) { toast('서비스와 모델을 선택하세요.', 'error'); return; }
      await store.saveSettings({ gen: { providerId: v.providerId, model: v.model } });
      toast('기본 모델을 저장했습니다.', 'success');
    };
    body.querySelector('#add').onclick = () => editProvider(null).then(draw);
    body.querySelector('#px-save').onclick = async () => {
      await store.saveSettings({ proxy: { url: body.querySelector('#px-url').value.trim() || '/api/llm', token: body.querySelector('#px-token').value.trim() } });
      toast('저장했습니다.', 'success');
    };
    body.querySelector('#px-test').onclick = async () => {
      await store.saveSettings({ proxy: { url: body.querySelector('#px-url').value.trim() || '/api/llm', token: body.querySelector('#px-token').value.trim() } });
      try {
        const res = await fetch(store.settings().proxy.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-token': store.settings().proxy.token }, body: JSON.stringify({ ping: true }) });
        const j = await res.json().catch(() => ({}));
        if (res.ok) toast(`프록시 연결 성공 · 서버에 등록된 키: ${(j.providers || []).join(', ') || '없음'}`, 'success', 6000);
        else toast(j.error || `프록시 오류 (${res.status})`, 'error', 6000);
      } catch (e) { toast('프록시에 연결하지 못했습니다. Netlify에 배포된 주소에서 열었는지 확인하세요.', 'error', 6000); }
    };

    body.querySelectorAll('.prov').forEach((row) => {
      const p = store.getProvider(row.dataset.id);
      row.querySelectorAll('[data-a]').forEach((b) => b.onclick = async () => {
        const a = b.dataset.a;
        if (a === 'edit') { await editProvider(p); draw(); }
        if (a === 'del' && await confirmDialog(`"${p.name}" 서비스와 저장된 API 키를 삭제할까요?`, { danger: true, okLabel: '삭제' })) { await store.deleteProvider(p.id); draw(); }
        if (a === 'models') {
          b.disabled = true;
          try {
            const models = await fetchModels(p);
            p.models = models; await store.upsertProvider(p);
            const priced = await autoPrices(p, models);
            toast(`모델 ${models.length}개를 불러왔습니다.${priced ? ` (가격 ${priced}개 자동 입력)` : ''}`, 'success');
            draw();
          } catch (e) { toast(e.message, 'error', 6000); b.disabled = false; }
        }
        if (a === 'test') {
          b.disabled = true; b.textContent = '테스트 중…';
          const model = store.settings().gen.providerId === p.id ? store.settings().gen.model : (p.customModels?.[0] || '');
          try {
            const r = await testConnection(p, model);
            if (r.models) { p.models = r.models; await store.upsertProvider(p); await autoPrices(p, r.models); }
            toast(r.message, 'success', 5000); draw();
          } catch (e) { toast('연결 실패: ' + e.message, 'error', 7000); draw(); }
        }
      });
    });
  };
  draw();
}

function maskKey(k) { return k.length > 10 ? k.slice(0, 5) + '…' + k.slice(-4) : '••••'; }

/** OpenRouter 등 가격 정보를 주는 서비스는 비용 계산용 가격을 자동 입력 (사용자가 입력한 값은 유지) */
async function autoPrices(p, models) {
  const prices = { ...(store.settings().prices || {}) };
  let n = 0;
  for (const m of models) if (m.price && !prices[priceKey(p.id, m.id)]) { prices[priceKey(p.id, m.id)] = m.price; n++; }
  if (n) await store.saveSettings({ prices });
  return n;
}

async function editProvider(p) {
  const isNew = !p;
  p = p ? { ...p } : { id: uid(), type: 'openai', name: '', apiKey: '', baseUrl: '', useProxy: false, models: [], customModels: [] };
  const typeOpts = Object.entries(PROVIDER_TYPES).map(([k, t]) => `<option value="${k}" ${p.type === k ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
  let saved = false;
  await modal({
    title: isNew ? 'AI 서비스 추가' : '서비스 수정', wide: true,
    body: `
      <label class="field"><span>서비스 종류</span><select id="pv-type" ${isNew ? '' : 'disabled'}>${typeOpts}</select></label>
      <label class="field"><span>표시 이름</span><input id="pv-name" value="${esc(p.name)}" placeholder="예: 내 OpenAI"></label>
      <label class="check"><input type="checkbox" id="pv-proxy" ${p.useProxy ? 'checked' : ''}> 프록시 사용 (API 키를 브라우저 대신 Netlify 서버 환경변수에 보관)</label>
      <div id="pv-keybox">
        <label class="field"><span>API 키</span><input id="pv-key" type="password" autocomplete="off" value="${esc(p.apiKey)}" placeholder="">
          <small id="pv-keyhelp"></small></label>
      </div>
      <label class="field"><span>API 주소 (엔드포인트)</span><input id="pv-base" value="${esc(p.baseUrl)}" placeholder="">
        <small>비워두면 기본 주소를 사용합니다. 기타 OpenAI 호환 API는 반드시 입력 (예: http://localhost:11434/v1, https://api.together.xyz/v1). 프록시 사용 시에는 서버 환경변수 값이 쓰입니다.</small></label>
      <label class="field"><span>직접 추가할 모델 ID (선택)</span><textarea id="pv-models" rows="2" placeholder="쉼표 또는 줄바꿈으로 구분">${esc((p.customModels || []).join('\n'))}</textarea>
        <small>목록에 없는 모델이나 새로 나온 모델을 직접 넣을 수 있습니다.</small></label>
      <div class="notice small">${icon('shield', 16)}<div>브라우저에 저장된 API 키는 이 기기의 브라우저 데이터 안에만 있으며 백업 파일에는 기본적으로 포함되지 않습니다. 다만 이 기기를 다른 사람이 쓰거나 악성 확장 프로그램이 있으면 노출될 수 있습니다. 더 안전하게 쓰려면 "프록시 사용"을 켜세요.</div></div>`,
    actions: [{ label: '취소', value: null }, { label: '저장', value: 'save', kind: 'primary', onClick: async (m) => {
      p.type = m.querySelector('#pv-type').value;
      p.name = m.querySelector('#pv-name').value.trim() || PROVIDER_TYPES[p.type].label;
      p.useProxy = m.querySelector('#pv-proxy').checked;
      p.apiKey = m.querySelector('#pv-key').value.trim();
      p.baseUrl = m.querySelector('#pv-base').value.trim();
      p.customModels = m.querySelector('#pv-models').value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
      if (p.type === 'custom' && !p.baseUrl && !p.useProxy) { toast('기타 OpenAI 호환 API는 API 주소를 입력해야 합니다.', 'error'); return false; }
      if (!p.useProxy && !p.apiKey && p.type !== 'custom') { toast('API 키를 입력하거나 "프록시 사용"을 켜세요.', 'error'); return false; }
      delete p.omitSampling;
      await store.upsertProvider(p);
      // 첫 서비스면 기본 서비스로 지정
      if (!store.settings().gen.providerId) await store.saveSettings({ gen: { providerId: p.id, model: p.customModels[0] || '' } });
      saved = true;
    } }],
    onMount: (m) => {
      const upd = () => {
        const t = PROVIDER_TYPES[m.querySelector('#pv-type').value];
        m.querySelector('#pv-key').placeholder = t.keyHint;
        m.querySelector('#pv-base').placeholder = t.base || 'https://…/v1';
        m.querySelector('#pv-keyhelp').innerHTML = t.keyUrl ? `발급: <a href="${t.keyUrl}" target="_blank" rel="noopener">${t.keyUrl}</a>` : '';
        m.querySelector('#pv-keybox').classList.toggle('hidden', m.querySelector('#pv-proxy').checked);
      };
      m.querySelector('#pv-type').onchange = upd;
      m.querySelector('#pv-proxy').onchange = upd;
      upd();
    },
  });
  if (saved) toast('저장했습니다. "모델 불러오기"로 사용 가능한 모델을 가져오세요.', 'success', 4000);
}

// =============================================================
// 생성 옵션
// =============================================================
function genTab(body) {
  const s = store.settings();
  const g = s.gen;
  body.innerHTML = `
    <section class="card">
      <h3>응답 생성</h3>
      <div class="row2">
        ${num('Temperature (창의성, 0~2)', 'temperature', g.temperature, 0, 2, 0.05, '높을수록 다양하고 낮을수록 일관됨. 롤플레이는 0.8~1.0 권장. Claude는 최대 1.')}
        ${num('최대 출력 토큰', 'maxTokens', g.maxTokens, 16, 64000, 1, '응답 한 번의 최대 길이. 한국어 약 1토큰 ≈ 1~1.3글자.')}
        ${num('Top P', 'topP', g.topP, 0, 1, 0.01, '잘 모르면 1로 두세요.')}
      </div>
      <label class="check"><input type="checkbox" id="g-stream" ${g.stream !== false ? 'checked' : ''}> 스트리밍 (글자가 실시간으로 표시됨)</label>
    </section>
    <section class="card">
      <h3>답변 길이 · 형식</h3>
      <label class="field"><span>답변 길이</span><select id="p-length">
        ${Object.entries(LENGTHS).map(([k, v]) => `<option value="${k}" ${(s.prompt.length || 'normal') === k ? 'selected' : ''}>${esc(v.label)} — ${esc(v.rule)}</option>`).join('')}
      </select><small>문장 중간에 자르지 않고, AI에게 이 길이로 쓰도록 요청합니다. Gemini처럼 말이 많은 모델은 "짧게"를 추천해요.</small></label>
      <label class="check"><input type="checkbox" id="p-reminder" ${s.prompt.reminder !== false ? 'checked' : ''}> 매번 형식 확인 문구 붙이기 (권장 · 약 60토큰)</label>
      <p class="muted small">AI는 앞쪽의 긴 지침보다 가장 마지막 지시를 잘 따릅니다. 내 메시지 끝에 "길이 / *지문* / 따옴표 없는 대사 / 이름 머리말 금지"를 짧게 덧붙여 형식이 무너지는 것을 막습니다 (화면에는 안 보임). 그래도 어긴 부분은 앱이 표시할 때 자동으로 고칩니다.</p>
    </section>
    <section class="card">
      <h3>컨텍스트와 비용 관리</h3>
      <p class="muted small">AI에게 매번 전체 대화를 보내지 않고, 아래 예산 안에서 최근 대화만 보냅니다. 오래된 대화는 요약/기억으로 대체됩니다.</p>
      <div class="row2">
        ${num('모델 최대 컨텍스트 (토큰)', 'contextTokens', g.contextTokens, 2000, 2000000, 1000, '사용하는 모델의 입력 한도. 모르면 32000.')}
        ${num('최근 대화 토큰 예산', 'historyTokens', g.historyTokens, 500, 500000, 500, '클수록 기억력↑ 비용↑. 기본 6000.')}
        ${num('최근 대화 최대 메시지 수', 'maxHistoryMessages', g.maxHistoryMessages, 2, 1000, 1, '')}
      </div>
    </section>
    <section class="card">
      <h3>기본 지침 (시스템 프롬프트)</h3>
      <p class="muted small">모든 캐릭터에 공통으로 적용되는 롤플레이 규칙입니다. {{char}}, {{user}}는 이름으로 바뀝니다.</p>
      <textarea id="p-main" rows="9">${esc(s.prompt.main)}</textarea>
      <label class="field"><span>공통 추가 지침 (선택)</span><textarea id="p-extra" rows="3" placeholder="예: 응답은 항상 3문단 이내로.">${esc(s.prompt.extra)}</textarea></label>
      <div class="row-end"><button class="btn sm ghost" id="p-reset">기본값으로</button></div>
    </section>
    <div class="row-end sticky-bottom"><button class="btn primary" id="save">${icon('check', 16)} 저장</button></div>`;
  body.querySelector('#p-reset').onclick = () => { body.querySelector('#p-main').value = store.DEFAULT_MAIN_PROMPT; };
  body.querySelector('#save').onclick = async () => {
    const gen = {};
    body.querySelectorAll('[data-n]').forEach((i) => { gen[i.dataset.n] = +i.value; });
    gen.stream = body.querySelector('#g-stream').checked;
    await store.saveSettings({ gen, prompt: { main: body.querySelector('#p-main').value, extra: body.querySelector('#p-extra').value, length: body.querySelector('#p-length').value, reminder: body.querySelector('#p-reminder').checked } });
    toast('저장했습니다.', 'success');
  };
}

function num(label, key, val, min, max, step, hint) {
  return `<label class="field"><span>${esc(label)}</span><input type="number" data-n="${key}" value="${val}" min="${min}" max="${max}" step="${step}">${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
}

// =============================================================
// 메모리·로어북
// =============================================================
function memoryTab(body) {
  const s = store.settings();
  const m = s.memory;
  body.innerHTML = `
    <section class="card">
      <h3>장기 기억</h3>
      <label class="check"><input type="checkbox" id="m-auto" ${m.autoSummary ? 'checked' : ''}> 오래된 대화 자동 요약</label>
      <label class="check"><input type="checkbox" id="m-extract" ${m.extractMemories ? 'checked' : ''}> 요약할 때 중요한 정보·사건·관계 변화를 기억으로 저장</label>
      <div class="row2">
        <label class="field"><span>자동 요약 기준 (메시지 수)</span><input type="number" id="m-batch" min="4" max="200" value="${m.summarizeBatch}"><small>프롬프트에서 밀려난 메시지가 이만큼 쌓이면 요약합니다.</small></label>
        <label class="field"><span>관련 기억 최대 개수</span><input type="number" id="m-max" min="0" max="50" value="${m.maxRetrieved}"><small>고정 기억은 이 개수와 상관없이 항상 포함됩니다.</small></label>
      </div>
      <h4>요약용 모델 (선택)</h4>
      <p class="muted small">요약은 저렴한 모델로도 충분합니다. 비워두면 대화 모델을 사용합니다.</p>
      <div id="m-model"></div>
    </section>
    <section class="card">
      <h3>로어북</h3>
      <div class="row2">
        <label class="field"><span>키워드 검색 범위 (최근 메시지 수)</span><input type="number" id="l-depth" min="1" max="50" value="${s.lorebook.scanDepth}"></label>
        <label class="field"><span>로어북 토큰 예산</span><input type="number" id="l-budget" min="100" max="50000" step="100" value="${s.lorebook.budgetTokens}"><small>넘치면 우선순위가 낮은 항목부터 제외됩니다.</small></label>
      </div>
    </section>
    <div class="row-end sticky-bottom"><button class="btn primary" id="save">${icon('check', 16)} 저장</button></div>`;
  const mp = modelPicker(body.querySelector('#m-model'), m.summaryProviderId ? { providerId: m.summaryProviderId, model: m.summaryModel } : null, { allowInherit: true, showParams: false, inheritLabel: '대화 모델과 동일' });
  body.querySelector('#save').onclick = async () => {
    const v = mp.get();
    await store.saveSettings({
      memory: {
        autoSummary: body.querySelector('#m-auto').checked, extractMemories: body.querySelector('#m-extract').checked,
        summarizeBatch: Math.max(4, +body.querySelector('#m-batch').value || 16), maxRetrieved: +body.querySelector('#m-max').value || 0,
        summaryProviderId: v?.providerId || '', summaryModel: v?.model || '',
      },
      lorebook: { scanDepth: +body.querySelector('#l-depth').value || 6, budgetTokens: +body.querySelector('#l-budget').value || 1500 },
    });
    toast('저장했습니다.', 'success');
  };
}

// =============================================================
// 화면
// =============================================================
function lookTab(body) {
  const s = store.settings();
  body.innerHTML = `
    <section class="card">
      <h3>테마</h3>
      <div class="seg big" id="theme">${[['dark', '황혼 (어둡게)'], ['light', '양피지 (밝게)'], ['system', '기기 설정 따라']].map(([k, l]) => `<button data-v="${k}" class="${s.theme === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <h4>강조 색상</h4>
      <div class="swatches">${Object.entries(ACCENTS).map(([k, a]) => `<button class="swatch ${s.accent === k ? 'on' : ''}" data-acc="${k}" style="--c:${a.color}" title="${a.label}" aria-label="${a.label}"></button>`).join('')}
        <label class="swatch custom ${s.accent?.startsWith('#') ? 'on' : ''}" title="직접 선택"><input type="color" id="acc-custom" value="${s.accent?.startsWith('#') ? s.accent : '#c9a45c'}"></label></div>
    </section>
    <section class="card">
      <h3>채팅</h3>
      <label class="field"><span>글자 크기: <b id="fs-v">${s.fontSize}px</b></span><input type="range" id="fs" min="13" max="22" step="1" value="${s.fontSize}"></label>
      <h4>말풍선 스타일</h4>
      <div class="seg big" id="bubble">${[['bubble', '말풍선'], ['flat', '플랫'], ['novel', '소설형']].map(([k, l]) => `<button data-v="${k}" class="${s.bubbleStyle === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="bubble-demo"><div class="msg assistant"><div class="msg-body"><div class="msg-content md"><p><em class="act">잿불 등잔 아래에서 책을 덮으며</em> <span class="dlg">"오늘은 어디까지 다녀왔지?"</span></p></div></div></div>
        <div class="msg user"><div class="msg-body"><div class="msg-content md"><p>안개 숲까지.</p></div></div></div></div>
      <label class="check"><input type="checkbox" id="anim" ${s.animations !== false ? 'checked' : ''}> 애니메이션 효과</label>
      <label class="check"><input type="checkbox" id="avs" ${s.showAvatars !== false ? 'checked' : ''}> 메시지 옆에 프로필 이미지 표시</label>
      <label class="check"><input type="checkbox" id="enter" ${s.enterToSend ? 'checked' : ''}> Enter로 보내기 (Shift+Enter 줄바꿈, PC에서만)</label>
    </section>`;
  const save = (patch) => store.saveSettings(patch);
  body.querySelectorAll('#theme [data-v]').forEach((b) => b.onclick = () => { save({ theme: b.dataset.v }); body.querySelectorAll('#theme button').forEach((x) => x.classList.toggle('on', x === b)); });
  body.querySelectorAll('#bubble [data-v]').forEach((b) => b.onclick = () => { save({ bubbleStyle: b.dataset.v }); body.querySelectorAll('#bubble button').forEach((x) => x.classList.toggle('on', x === b)); });
  body.querySelectorAll('[data-acc]').forEach((b) => b.onclick = () => { save({ accent: b.dataset.acc }); body.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('on', x === b)); });
  body.querySelector('#acc-custom').oninput = (e) => { save({ accent: e.target.value }); body.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('on', x.classList.contains('custom'))); };
  body.querySelector('#fs').oninput = (e) => { body.querySelector('#fs-v').textContent = e.target.value + 'px'; save({ fontSize: +e.target.value }); };
  body.querySelector('#anim').onchange = (e) => save({ animations: e.target.checked });
  body.querySelector('#avs').onchange = (e) => save({ showAvatars: e.target.checked });
  body.querySelector('#enter').onchange = (e) => save({ enterToSend: e.target.checked });
}

// =============================================================
// 사용량·비용
// =============================================================
async function usageTab(body) {
  const draw = async () => {
    const rows = await store.listUsage();
    const s = store.settings();
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const sum = (arr) => arr.reduce((a, r) => ({ n: a.n + 1, i: a.i + (r.input || 0), o: a.o + (r.output || 0), c: a.c + (r.cost || 0) }), { n: 0, i: 0, o: 0, c: 0 });
    const today = sum(rows.filter((r) => r.ts >= dayStart));
    const month = sum(rows.filter((r) => r.ts >= monthStart));
    const all = sum(rows);
    const bs = await budgetStatus();
    // 원화 예산 (예전 버전에서 달러로 정한 예산이 있으면 원화로 환산해 보여 줌)
    const budgetKRW = +s.limits.monthlyBudgetKRW || Math.round((+s.limits.monthlyBudgetUSD || 0) * krwRate());
    const byModel = {};
    for (const r of rows.filter((x) => x.ts >= monthStart)) {
      const k = priceKey(r.providerId, r.model);
      byModel[k] = byModel[k] || { providerId: r.providerId, model: r.model, ...sum([]) };
      const b = byModel[k]; b.n++; b.i += r.input || 0; b.o += r.output || 0; b.c += r.cost || 0;
    }
    const usedModels = new Map();
    for (const r of rows) usedModels.set(priceKey(r.providerId, r.model), { providerId: r.providerId, model: r.model });
    const g = s.gen;
    if (g.providerId && g.model) usedModels.set(priceKey(g.providerId, g.model), { providerId: g.providerId, model: g.model });
    const unpriced = rows.some((r) => !r.priced);
    const pname = (id) => store.getProvider(id)?.name || '(삭제된 서비스)';

    body.innerHTML = `
      <section class="card">
        <h3>사용량 요약</h3>
        <div class="stat-row">
          <div class="stat"><b>${formatKRW(today.c)}</b><span>오늘 · ${today.n}회</span></div>
          <div class="stat"><b>${formatKRW(month.c)}</b><span>이번 달 · ${month.n}회${bs.budget ? ` · 예산의 ${Math.round(bs.ratio * 100)}%` : ''}</span></div>
          <div class="stat"><b>${(month.i + month.o).toLocaleString()}</b><span>이번 달 토큰</span></div>
          <div class="stat"><b>${formatKRW(all.c)}</b><span>전체 · ${all.n}회 (${formatUSD(all.c)})</span></div>
        </div>
        <p class="muted small">비용은 아래에 입력한 가격(USD)을 환율 ₩${krwRate().toLocaleString()}/$로 원화 환산한 <b>예상치</b>입니다. 실제 청구 금액은 각 서비스의 결제/사용량 페이지에서 확인하세요.${unpriced ? ' <b>가격이 입력되지 않은 모델의 사용분은 0원으로 계산</b>되어 예산에 잡히지 않습니다.' : ''}</p>
        ${Object.keys(byModel).length ? `<table class="tbl"><thead><tr><th>이번 달 모델별</th><th>요청</th><th>입력</th><th>출력</th><th>비용</th></tr></thead><tbody>
          ${Object.values(byModel).sort((a, b) => b.c - a.c || b.n - a.n).map((b) => `<tr><td>${esc(b.model)}<br><small class="muted">${esc(pname(b.providerId))}</small></td><td>${b.n}</td><td>${b.i.toLocaleString()}</td><td>${b.o.toLocaleString()}</td><td>${formatKRW(b.c)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="muted small">아직 사용 기록이 없습니다.</p>'}
      </section>
      <section class="card">
        <h3>모델 가격 (USD / 100만 토큰)</h3>
        <p class="muted small">각 서비스의 가격표에서 확인해 입력하세요. OpenRouter는 "모델 불러오기" 시 자동 입력됩니다.</p>
        <table class="tbl prices"><thead><tr><th>모델</th><th>입력</th><th>출력</th></tr></thead><tbody>
          ${[...usedModels.values()].map(({ providerId, model }) => {
            const p = s.prices?.[priceKey(providerId, model)] || {};
            return `<tr data-k="${esc(priceKey(providerId, model))}"><td>${esc(model)}<br><small class="muted">${esc(pname(providerId))}</small></td>
              <td><input type="number" step="0.001" min="0" class="num-sm" data-p="in" value="${p.in ?? ''}"></td>
              <td><input type="number" step="0.001" min="0" class="num-sm" data-p="out" value="${p.out ?? ''}"></td></tr>`;
          }).join('') || '<tr><td colspan="3" class="muted small">기본 모델을 선택하거나 대화를 하면 여기에 모델이 표시됩니다.</td></tr>'}
        </tbody></table>
        <div class="row-end"><button class="btn primary sm" id="save-prices">가격 저장</button></div>
      </section>
      <section class="card">
        <h3>월 예산 · 무료 모델 자동 전환</h3>
        <p class="muted small">이번 달 예상 사용액이 예산에 닿으면, 아래에서 고른 <b>무료 모델</b>로 자동으로 바꿔 대화를 이어갑니다 (대화 기록·기억은 그대로). 무료 모델을 고르지 않으면 대화가 멈춥니다. 매달 1일에 다시 원래 모델로 돌아갑니다.</p>
        <div class="budget-presets">
          <button class="btn sm" data-bp="0">제한 없음</button>
          ${BUDGET_PRESETS.map((v) => `<button class="btn sm" data-bp="${v}">${v.toLocaleString()}원</button>`).join('')}
        </div>
        <div class="row2">
          <label class="field"><span>월 예산 (원, 직접 입력)</span><input type="number" id="lim-krw" min="0" step="1000" value="${budgetKRW}"></label>
          <label class="field"><span>환율 (1달러 = 원)</span><input type="number" id="lim-rate" min="1" step="10" value="${krwRate()}"></label>
        </div>
        <div id="lim-fb"></div>
        <p class="muted small">무료 모델 예: OpenRouter에서 이름 끝에 <code>:free</code>가 붙은 모델, 또는 Google AI Studio 무료 등급 키로 쓰는 Gemini 모델. 무료 모델은 하루 사용 횟수 제한이 있고, 무료 등급은 입력 내용이 서비스 개선에 쓰일 수 있으니 각 서비스 약관을 확인하세요.</p>
        <label class="field"><span>하루 최대 요청 수 (0 = 제한 없음, 넘으면 무료 모델도 멈춤)</span><input type="number" id="lim-req" min="0" value="${s.limits.dailyRequests || 0}"></label>
        <p class="muted small">이 한도는 이 기기의 예상치로만 동작합니다. 실제 청구를 확실히 막으려면 각 서비스 사이트에서도 월 사용 한도를 꼭 설정하세요.</p>
        <div class="row-end"><button class="btn primary sm" id="save-lim">저장</button></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>최근 요청</h3><button class="btn sm ghost danger" id="clear">기록 삭제</button></div>
        <table class="tbl small"><thead><tr><th>시간</th><th>종류</th><th>모델</th><th>토큰(입력+출력)</th><th>비용</th></tr></thead><tbody>
        ${rows.slice(0, 50).map((r) => `<tr><td>${formatDateTime(r.ts)}</td><td>${({ chat: '대화', summary: '요약', impersonate: '대리', test: '테스트' })[r.kind] || r.kind}</td><td>${esc(r.model)}</td><td>${r.estimated ? '≈' : ''}${r.input}+${r.output}</td><td>${r.priced ? formatKRW(r.cost) : '—'}${r.fellBack ? ' <small class="muted">(전환)</small>' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">기록 없음</td></tr>'}
        </tbody></table>
        <p class="muted small">≈ 표시는 서비스가 사용량을 알려주지 않아 추정한 값입니다.</p>
      </section>`;

    body.querySelector('#save-prices').onclick = async () => {
      const prices = { ...(s.prices || {}) };
      body.querySelectorAll('.prices tr[data-k]').forEach((tr) => {
        const i = tr.querySelector('[data-p=in]').value, o = tr.querySelector('[data-p=out]').value;
        if (i === '' && o === '') delete prices[tr.dataset.k];
        else prices[tr.dataset.k] = { in: +i || 0, out: +o || 0 };
      });
      await store.saveSettings({ prices });
      toast('가격을 저장했습니다. 이후 요청부터 적용됩니다.', 'success');
    };
    const fbPicker = modelPicker(body.querySelector('#lim-fb'), s.limits.fallback?.providerId ? s.limits.fallback : null,
      { allowInherit: true, showParams: false, inheritLabel: '사용 안 함 (예산 소진 시 멈춤)' });
    body.querySelector('#lim-fb').insertAdjacentHTML('afterbegin', '<p class="small" style="margin:.4em 0 .2em"><b>예산 소진 시 쓸 무료 모델</b></p>');
    const syncPresets = () => body.querySelectorAll('[data-bp]').forEach((b) => b.classList.toggle('on', +b.dataset.bp === (+body.querySelector('#lim-krw').value || 0)));
    body.querySelectorAll('[data-bp]').forEach((b) => b.onclick = () => { body.querySelector('#lim-krw').value = b.dataset.bp; syncPresets(); });
    body.querySelector('#lim-krw').oninput = syncPresets;
    syncPresets();
    body.querySelector('#save-lim').onclick = async () => {
      const fb = fbPicker.get();
      if (fb && !fb.model) { toast('무료 모델의 모델 ID를 선택하거나 "사용 안 함"을 고르세요.', 'error'); return; }
      await store.saveSettings({ limits: {
        dailyRequests: +body.querySelector('#lim-req').value || 0,
        monthlyBudgetKRW: +body.querySelector('#lim-krw').value || 0,
        monthlyBudgetUSD: 0, // 예전 버전의 달러 예산은 원화 예산으로 대체
        krwPerUsd: +body.querySelector('#lim-rate').value || 1450,
        fallback: fb ? { providerId: fb.providerId, model: fb.model } : { providerId: '', model: '' },
      } });
      toast('예산 설정을 저장했습니다.', 'success');
      draw();
    };
    body.querySelector('#clear').onclick = async () => {
      if (await confirmDialog('사용량 기록을 모두 삭제할까요? (예상 비용 집계도 초기화됩니다)', { danger: true, okLabel: '삭제' })) { await store.clearUsage(); draw(); }
    };
  };
  await draw();
}

// =============================================================
// 데이터 관리
// =============================================================
async function dataTab(body) {
  const draw = async () => {
    const est = await navigator.storage?.estimate?.().catch(() => null);
    const persisted = await navigator.storage?.persisted?.().catch(() => false);
    const counts = {};
    for (const s of ['characters', 'worlds', 'personas', 'chats', 'messages', 'memories', 'images']) counts[s] = await db.count(s);
    const sync = store.settings().sync || {};
    body.innerHTML = `
      ${accountCardHTML()}
      <section class="card">
        <h3>저장 공간</h3>
        <div class="stat-row">
          <div class="stat"><b>${est ? formatBytes(est.usage) : '-'}</b><span>사용 중</span></div>
          <div class="stat"><b>${est ? formatBytes(est.quota) : '-'}</b><span>브라우저 허용량</span></div>
          <div class="stat"><b>${counts.chats}</b><span>채팅방 · 메시지 ${counts.messages}</span></div>
          <div class="stat"><b>${counts.characters}</b><span>캐릭터 · 세계관 ${counts.worlds}</span></div>
        </div>
        <p class="muted small">이미지 ${counts.images}개 · 기억 ${counts.memories}개 · 페르소나 ${counts.personas}개.
        ${persisted ? '✅ 영구 저장이 허용되어 브라우저가 데이터를 임의로 지우지 않습니다.' : '⚠️ 영구 저장이 허용되지 않았습니다. 브라우저 저장 공간이 부족하면 데이터가 지워질 수 있으니 앱을 홈 화면에 설치하고 정기적으로 백업하세요.'}</p>
        <div class="btn-row"><button class="btn sm" id="cleanup">${icon('trash', 14)} 사용하지 않는 이미지 정리</button>
        ${persisted ? '' : `<button class="btn sm" id="persist">${icon('lock', 14)} 영구 저장 요청</button>`}</div>
      </section>
      <section class="card">
        <h3>백업</h3>
        <p class="muted small">캐릭터, 세계관, 페르소나, 채팅, 기억, 이미지, 설정을 하나의 JSON 파일로 저장합니다. <b>API 키는 기본적으로 제외</b>됩니다.</p>
        <label class="check"><input type="checkbox" id="bk-keys"> API 키와 접근 토큰도 포함 (파일 보관에 각별히 주의)</label>
        <div class="btn-row"><button class="btn primary" id="backup">${icon('download', 16)} 전체 백업 다운로드</button></div>
      </section>
      <section class="card">
        <h3>복원 / 가져오기</h3>
        <div class="btn-row">
          <button class="btn" id="restore-merge">${icon('upload', 16)} 백업 합치기</button>
          <button class="btn" id="restore-replace">${icon('upload', 16)} 백업으로 전체 교체</button>
          <button class="btn" id="import-chat">${icon('upload', 16)} 채팅 JSON 가져오기</button>
        </div>
        <p class="muted small">"합치기"는 현재 데이터를 유지하면서 백업 내용을 추가합니다(같은 항목은 백업 내용으로 덮어씀). "전체 교체"는 현재 데이터를 모두 지우고 백업으로 되돌립니다. 캐릭터·세계관 개별 파일은 각 목록 화면의 "가져오기"를 이용하세요.</p>
      </section>
      <section class="card">
        <h3>${icon('cloud', 18)} (고급) 접근 토큰 방식 수동 동기화</h3>
        <p class="muted small">보통은 위의 <b>로그인</b>만 쓰면 됩니다. 이 기능은 APP_ACCESS_TOKEN을 설정한 경우의 예전 방식입니다.</p>
        <p class="muted small">Netlify에 배포하고 프록시 접근 토큰을 설정했다면, 내 Netlify 저장소(Netlify Blobs)를 통해 PC와 스마트폰 간에 데이터를 옮길 수 있습니다. "올리기"는 이 기기의 데이터를 클라우드에 저장하고, "내려받기"는 클라우드 데이터로 <b>이 기기의 데이터를 교체</b>합니다.</p>
        <div id="cloud-info" class="muted small">마지막 올리기: ${sync.lastPush ? formatDateTime(sync.lastPush) : '없음'} · 마지막 내려받기: ${sync.lastPull ? formatDateTime(sync.lastPull) : '없음'}</div>
        <label class="check"><input type="checkbox" id="sy-keys"> 브라우저에 저장된 API 키도 함께 올리기</label>
        <div class="btn-row">
          <button class="btn" id="sy-check">${icon('refresh', 16)} 클라우드 상태 확인</button>
          <button class="btn" id="sy-push">${icon('upload', 16)} 올리기</button>
          <button class="btn" id="sy-pull">${icon('download', 16)} 내려받기</button>
        </div>
      </section>
      <section class="card danger-card">
        <h3>초기화</h3>
        <p class="muted small">이 기기의 모든 데이터를 삭제합니다. 먼저 백업하세요.</p>
        <button class="btn danger" id="reset">${icon('trash', 16)} 모든 데이터 삭제</button>
      </section>`;

    bindAccountCard(body, draw);
    body.querySelector('#cleanup').onclick = async () => { const n = await store.cleanupOrphanImages(); toast(`이미지 ${n}개를 정리했습니다.`, 'success'); draw(); };
    body.querySelector('#persist')?.addEventListener('click', async () => {
      const ok = await navigator.storage.persist();
      toast(ok ? '영구 저장이 허용되었습니다.' : '브라우저가 요청을 거절했습니다. 앱을 홈 화면에 설치하면 허용되는 경우가 많습니다.', ok ? 'success' : 'info', 5000);
      draw();
    });
    body.querySelector('#backup').onclick = async (e) => {
      e.target.disabled = true;
      try { await downloadBackup({ includeKeys: body.querySelector('#bk-keys').checked }); toast('백업 파일을 저장했습니다.', 'success'); }
      catch (err) { toast('백업 실패: ' + err.message, 'error'); }
      e.target.disabled = false;
    };
    const doRestore = async (mode) => {
      const f = await pickFile('.json,application/json');
      if (!f) return;
      if (mode === 'replace' && !(await confirmDialog('현재 기기의 모든 데이터를 지우고 백업 파일로 교체합니다. 계속할까요?', { danger: true, okLabel: '교체' }))) return;
      try {
        const r = await restoreBackup(JSON.parse(await f.text()), mode);
        toast(`복원 완료: 캐릭터 ${r.characters}, 세계관 ${r.worlds}, 채팅방 ${r.chats}, 메시지 ${r.messages}`, 'success', 6000);
        setTimeout(() => location.reload(), 1200);
      } catch (err) { toast('복원 실패: ' + err.message, 'error', 6000); }
    };
    body.querySelector('#restore-merge').onclick = () => doRestore('merge');
    body.querySelector('#restore-replace').onclick = () => doRestore('replace');
    body.querySelector('#import-chat').onclick = async () => {
      const f = await pickFile('.json,application/json');
      if (!f) return;
      try { const c = await importChatFile(f); toast('채팅을 가져왔습니다.', 'success'); navigate('/chat/' + c.id); }
      catch (err) { toast(err.message, 'error', 5000); }
    };
    const info = body.querySelector('#cloud-info');
    body.querySelector('#sy-check').onclick = async () => {
      try {
        const r = await cloudInfo();
        info.textContent = r.exists ? `클라우드 데이터: ${formatDateTime(r.meta.ts)} 저장 · ${formatBytes(r.meta.size)}` : '클라우드에 저장된 데이터가 없습니다.';
      } catch (err) { toast(err.message, 'error', 6000); }
    };
    body.querySelector('#sy-push').onclick = async (e) => {
      if (!(await confirmDialog('이 기기의 데이터로 클라우드 데이터를 덮어씁니다. 계속할까요?', { okLabel: '올리기' }))) return;
      e.target.disabled = true;
      try {
        const m = await pushToCloud({ includeKeys: body.querySelector('#sy-keys').checked, onProgress: (i, n) => { info.textContent = `올리는 중… ${i + 1}/${n}`; } });
        info.textContent = `올리기 완료: ${formatDateTime(m.ts)} · ${formatBytes(m.size)}`;
        toast('클라우드에 저장했습니다.', 'success');
      } catch (err) { toast(err.message, 'error', 7000); }
      e.target.disabled = false;
    };
    body.querySelector('#sy-pull').onclick = async (e) => {
      if (!(await confirmDialog('클라우드 데이터로 이 기기의 데이터를 모두 교체합니다. 이 기기에만 있는 내용은 사라집니다. 필요하면 먼저 백업하세요. 계속할까요?', { danger: true, okLabel: '내려받기' }))) return;
      e.target.disabled = true;
      try {
        const r = await pullFromCloud({ onProgress: (i, n) => { info.textContent = `내려받는 중… ${i + 1}/${n}`; } });
        toast(`내려받기 완료: 채팅방 ${r.chats}, 캐릭터 ${r.characters}`, 'success');
        setTimeout(() => location.reload(), 1200);
      } catch (err) { toast(err.message, 'error', 7000); e.target.disabled = false; }
    };
    body.querySelector('#reset').onclick = async () => {
      if (!(await confirmDialog('정말 모든 데이터(캐릭터, 채팅, 기억, 이미지, 설정, API 키)를 삭제할까요?\n되돌릴 수 없습니다.', { danger: true, okLabel: '다음' }))) return;
      const typed = await promptDialog('확인을 위해 "삭제"라고 입력하세요.', '', { title: '최종 확인' });
      if (typed !== '삭제') { toast('취소했습니다.'); return; }
      for (const s of db.STORES) await db.clear(s);
      localStorage.clear(); sessionStorage.clear();
      toast('모든 데이터를 삭제했습니다.', 'success');
      setTimeout(() => { location.hash = '/'; location.reload(); }, 800);
    };
  };
  await draw();
}

// =============================================================
// 개인정보·보안
// =============================================================
function privacyTab(body) {
  const lock = store.settings().lock;
  body.innerHTML = `
    <section class="card prose">
      <h3>내 데이터는 어디에 저장되나요?</h3>
      <ul class="bul">
        <li><b>캐릭터, 세계관, 페르소나, 채팅 기록, 기억, 이미지, 설정</b>은 모두 <b>이 기기의 브라우저 안(IndexedDB)</b>에만 저장됩니다. 앱 개발자나 Netlify 서버로 전송되지 않습니다.</li>
        <li>같은 주소라도 <b>다른 기기·다른 브라우저에서는 데이터가 보이지 않습니다.</b> 옮기려면 백업 파일이나 클라우드 동기화를 사용하세요.</li>
        <li>클라우드 동기화를 사용하면 데이터 사본이 <b>내 Netlify 계정의 Blobs 저장소</b>에 저장되며, 접근 토큰을 아는 사람만 읽을 수 있습니다.</li>
        <li>브라우저의 "사이트 데이터 삭제"를 하면 모든 데이터가 지워집니다. 정기적으로 백업하세요.</li>
      </ul>
      <h3>AI 서비스로 전송되는 내용</h3>
      <ul class="bul">
        <li>메시지를 보내면 <b>캐릭터 설정, 관련 세계관/로어북, 페르소나, 요약·기억, 최근 대화</b>가 선택한 AI 서비스(OpenAI, Anthropic, Google, DeepSeek, xAI, OpenRouter 등)로 전송됩니다.</li>
        <li>전송된 내용의 보관·이용 방식은 <b>각 서비스의 개인정보 처리방침</b>을 따릅니다. 민감한 개인정보는 입력하지 않는 것을 권장합니다.</li>
        <li>정확히 무엇이 전송되는지는 채팅 화면의 ${icon('eye', 16)} <b>프롬프트 확인</b>에서 볼 수 있습니다.</li>
      </ul>
      <h3>API 키 보안</h3>
      <ul class="bul">
        <li><b>직접 호출 방식</b>: 키가 이 브라우저에 저장되어 브라우저가 AI 서비스에 바로 요청합니다. 소스코드나 서버에는 키가 없습니다. 다만 이 기기에 접근할 수 있는 사람이나 악성 브라우저 확장 프로그램은 키를 볼 수 있습니다.</li>
        <li><b>프록시 방식(권장)</b>: 키를 Netlify 환경변수에만 보관하고, 내 서버 함수가 접근 토큰을 확인한 뒤 대신 호출합니다. 브라우저에는 키가 남지 않습니다. 서버 함수에는 IP당 요청 횟수 제한이 걸려 있습니다.</li>
        <li>어떤 방식이든 <b>각 AI 서비스 사이트에서 월 사용 한도(spending limit)를 설정</b>해 두는 것이 가장 확실한 비용 보호 수단입니다.</li>
        <li>오류 메시지와 기록에서는 API 키처럼 보이는 문자열을 자동으로 가립니다.</li>
      </ul>
    </section>
    <section class="card">
      <h3>${icon('lock', 18)} 앱 잠금 (PIN)</h3>
      <p class="muted small">앱을 열 때 PIN을 묻습니다. 같은 기기를 다른 사람과 함께 쓸 때 화면을 가리는 용도이며, 저장된 데이터를 암호화하지는 않습니다. PIN을 잊으면 브라우저 사이트 데이터를 삭제해야 하므로 꼭 백업해 두세요.</p>
      <div class="btn-row">${lock?.enabled
        ? `<button class="btn" id="pin-change">PIN 변경</button><button class="btn danger ghost" id="pin-off">잠금 해제</button>`
        : `<button class="btn primary" id="pin-on">PIN 설정</button>`}</div>
    </section>`;
  const setNew = async () => {
    const a = await promptDialog('새 PIN (숫자 4~12자리)', '', { title: 'PIN 설정' });
    if (a === null) return;
    if (!/^\d{4,12}$/.test(a)) { toast('숫자 4~12자리로 입력하세요.', 'error'); return; }
    const b = await promptDialog('PIN을 한 번 더 입력하세요', '', { title: 'PIN 확인' });
    if (a !== b) { toast('PIN이 일치하지 않습니다.', 'error'); return; }
    await setPin(a); toast('앱 잠금을 설정했습니다.', 'success'); privacyTab(body);
  };
  body.querySelector('#pin-on')?.addEventListener('click', setNew);
  body.querySelector('#pin-change')?.addEventListener('click', setNew);
  body.querySelector('#pin-off')?.addEventListener('click', async () => { await disableLock(); toast('앱 잠금을 해제했습니다.'); privacyTab(body); });
}

// =============================================================
// 앱 정보·설치
// =============================================================
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });

// ---------- 소리 ----------
const SFX_LABEL = { click: '버튼', tab: '탭 이동', open: '창 열기', page: '책장', send: '보내기', receive: '답장 도착', swipe: '버전 넘기기', coin: '코인', buy: '구매', gift: '선물',
  affUp: '호감도 상승', affDown: '호감도 하락', skill: '기술 습득', levelUp: '레벨 업', item: '아이템', equip: '장비', travel: '이동', battleStart: '전투 시작', hit: '공격',
  crit: '치명타', miss: '빗나감', magic: '마법', heal: '회복', guard: '방어', enemyHit: '피격', victory: '승리', defeat: '패배', error: '오류', notify: '알림', sync: '동기화',
  chapter: '새로운 장', unlock: '새 인물', close: '창 닫기', tick: '글자 소리' };
async function soundTab(body) {
  const a = audioSettings();
  const pct = (v) => Math.round(v * 100);
  body.innerHTML = `
    <section class="card">
      <h3>${icon('music', 18)} 배경음악 · 효과음</h3>
      <p class="muted small">음원 파일 없이 기기에서 실시간으로 만들어 내는 음악이라 데이터를 쓰지 않습니다. 장소·화면·전투에 따라 곡이 자동으로 바뀌어요. 휴대폰이 무음 모드면 소리가 나지 않을 수 있습니다.</p>
      <label class="switch"><input type="checkbox" id="au-on" ${a.on ? 'checked' : ''}><span>소리 켜기</span></label>
      <label class="field"><span>전체 음량 <b id="v-master">${pct(a.master)}%</b></span><input type="range" id="au-master" min="0" max="1" step="0.05" value="${a.master}"></label>
      <label class="field"><span>배경음악 <b id="v-bgm">${pct(a.bgm)}%</b></span><input type="range" id="au-bgm" min="0" max="1" step="0.05" value="${a.bgm}"></label>
      <label class="field"><span>효과음 <b id="v-sfx">${pct(a.sfx)}%</b></span><input type="range" id="au-sfx" min="0" max="1" step="0.05" value="${a.sfx}"></label>
      <label class="switch"><input type="checkbox" id="au-typing" ${a.typing !== false ? 'checked' : ''}><span>답장이 써지는 동안 작은 글자 소리</span></label>
    </section>
    <section class="card">
      <h3>배경음악 선택</h3>
      <label class="field"><span>곡</span><select id="au-track">
        <option value="auto" ${a.track === 'auto' ? 'selected' : ''}>자동 (장소·상황에 맞게)</option>
        <option value="off" ${a.track === 'off' ? 'selected' : ''}>배경음악 끄기</option>
        ${Object.entries(TRACKS).map(([k, t]) => `<option value="${k}" ${a.track === k ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
      </select></label>
      <p class="muted small">지금 재생 중: <b id="au-now">${esc(TRACKS[currentTrack()]?.name || '없음 (화면을 한 번 누르면 시작)')}</b></p>
      <div class="track-list">${Object.entries(TRACKS).map(([k, t]) => `<button class="btn sm" data-preview="${k}" data-sfx="">${icon('play', 14)} ${esc(t.name)}</button>`).join('')}</div>
      <p class="muted small">미리 듣기를 누르면 그 곡이 재생되고, 다른 화면으로 가면 다시 자동 선택으로 돌아갑니다.</p>
    </section>
    <section class="card">
      <h3>효과음 들어 보기</h3>
      <div class="track-list">${SFX_NAMES.filter((n) => n !== 'tick').map((n) => `<button class="btn sm" data-try="${n}" data-sfx="">${esc(SFX_LABEL[n] || n)}</button>`).join('')}</div>
    </section>`;
  const save = async (patch) => { await store.saveSettings({ audio: { ...audioSettings(), ...patch } }); applyVolumes(); };
  body.querySelector('#au-on').onchange = (e) => save({ on: e.target.checked });
  body.querySelector('#au-typing').onchange = (e) => save({ typing: e.target.checked });
  for (const k of ['master', 'bgm', 'sfx']) {
    const r = body.querySelector('#au-' + k);
    r.oninput = () => { body.querySelector('#v-' + k).textContent = pct(+r.value) + '%'; store.settings().audio = { ...audioSettings(), [k]: +r.value }; applyVolumes(); };
    r.onchange = () => save({ [k]: +r.value });
  }
  const now = () => setTimeout(() => { const el = body.querySelector('#au-now'); if (el) el.textContent = TRACKS[currentTrack()]?.name || '없음'; }, 100);
  body.querySelector('#au-track').onchange = async (e) => { await save({ track: e.target.value }); playTrack(e.target.value === 'auto' ? 'title' : e.target.value); now(); };
  body.querySelectorAll('[data-preview]').forEach((b) => b.onclick = () => { previewTrack(b.dataset.preview); now(); });
  body.querySelectorAll('[data-try]').forEach((b) => b.onclick = () => sfx(b.dataset.try));
}

function aboutTab(body) {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  body.innerHTML = `
    <section class="card">
      <div class="about"><div class="hero-logo sm"></div><div><h3>Lumina</h3><p class="muted">개인용 AI 캐릭터 채팅 · 버전 ${APP_VERSION}</p></div></div>
    </section>
    <section class="card">
      <h3>앱으로 설치하기</h3>
      ${standalone ? '<p>✅ 현재 설치된 앱으로 실행 중입니다.</p>' : `
      ${deferredInstall ? `<button class="btn primary" id="install">${icon('download', 16)} 이 기기에 설치</button>` : ''}
      <ul class="bul small">
        <li><b>Android (Chrome)</b>: 주소창 옆 ⋮ 메뉴 → "앱 설치" 또는 "홈 화면에 추가"</li>
        <li><b>iPhone/iPad (Safari)</b>: 하단 공유 버튼 → "홈 화면에 추가"</li>
        <li><b>PC (Chrome/Edge)</b>: 주소창 오른쪽의 설치 아이콘(⊕) 또는 메뉴 → "앱 설치"</li>
      </ul>`}
    </section>
    <section class="card">
      <h3>업데이트</h3>
      <p class="muted small">새 버전을 배포하면 앱을 열 때 화면 아래에 "새 버전이 준비되었습니다" 안내가 나옵니다. 업데이트해도 데이터는 그대로 유지됩니다.</p>
      <button class="btn sm" id="check-upd">${icon('refresh', 14)} 업데이트 확인</button>
    </section>`;
  body.querySelector('#install')?.addEventListener('click', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; aboutTab(body); });
  body.querySelector('#check-upd').onclick = async () => {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) { toast('서비스 워커가 없습니다 (로컬 파일로 실행 중이거나 지원되지 않는 브라우저).', 'info'); return; }
    await reg.update();
    toast(reg.waiting || reg.installing ? '새 버전을 내려받는 중입니다.' : '최신 버전입니다.', 'info');
  };
}
