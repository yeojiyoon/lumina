// =============================================================
// views/character-edit.js — 캐릭터 만들기/수정
// 여기서 입력한 항목은 prompt.js에서 AI 프롬프트로 조립되어 실제 응답에 반영된다.
// =============================================================
import * as store from '../store.js';
import { icon, toast, confirmDialog, modal } from '../ui.js';
import { esc } from '../utils.js';
import { field, collect, imagePicker, splitList } from '../forms.js';
import { modelPicker } from '../modelpicker.js';
import { characterCard } from '../prompt.js';
import { estimateTokens } from '../tokens.js';
import { navigate, setLeaveGuard } from '../main.js';
import { exportCharacter } from '../importexport.js';

export async function render(el, [id]) {
  const isNew = id === 'new';
  const c = isNew ? store.newCharacter() : await store.getOne('characters', id);
  if (!c) { el.innerHTML = `<div class="page"><div class="empty"><h3>캐릭터를 찾을 수 없습니다</h3><a class="btn" href="#/characters">목록으로</a></div></div>`; return; }
  const worlds = await store.listWorlds();
  let dirty = false;

  el.innerHTML = `
    <div class="page narrow editor">
      <header class="page-head sticky">
        <a href="#/characters" class="icon-btn back-btn" style="display:inline-grid" aria-label="뒤로">${icon('back')}</a>
        <h2>${isNew ? '새 캐릭터' : esc(c.name)}</h2>
        <div class="head-actions">
          <span class="muted small" id="tok"></span>
          <button class="btn primary" id="save">${icon('check', 16)} 저장</button>
        </div>
      </header>

      <section class="card">
        <h3>기본 정보</h3>
        <div class="avatar-row">
          <div id="av-pick"></div>
          <div class="grow">
            ${field('이름 *', 'name', c.name, { placeholder: '캐릭터 이름' })}
            ${field('한 줄 소개', 'tagline', c.tagline, { placeholder: '목록에 표시될 짧은 소개' })}
          </div>
        </div>
        ${field('나이 및 기본 정보', 'basic', c.basic, { rows: 2, placeholder: '예: 24세, 여성, 왕립 도서관 사서' })}
        ${field('외형', 'appearance', c.appearance, { rows: 3, placeholder: '키, 머리색, 눈동자, 옷차림, 특징 등' })}
        ${field('태그', 'tags', (c.tags || []).join(', '), { placeholder: '쉼표로 구분 (예: 판타지, 츤데레)' })}
      </section>

      <section class="card">
        <h3>성격과 말투</h3>
        ${field('성격', 'personality', c.personality, { rows: 4, placeholder: '겉으로 보이는 모습과 속마음, 장단점, 좋아하는 것/싫어하는 것' })}
        ${field('말투 및 말버릇', 'speech', c.speech, { rows: 3, placeholder: '예: 존댓말을 쓰지만 당황하면 반말이 섞인다. 문장 끝에 "~랄까"를 붙이는 버릇' })}
        ${field('가치관 및 행동 방식', 'values', c.values, { rows: 3, placeholder: '무엇을 중요하게 여기고, 어떤 상황에서 어떻게 행동하는지' })}
      </section>

      <section class="card">
        <h3>배경과 관계</h3>
        ${field('직업 및 배경 이야기', 'background', c.background, { rows: 5, placeholder: '과거사, 직업, 현재 처한 상황' })}
        ${field('사용자와의 관계', 'relationship', c.relationship, { rows: 3, placeholder: '{{user}}와 어떤 사이인지. 예: {{user}}의 소꿉친구이자 직장 동료', hint: '{{user}}는 대화 시 사용자 페르소나 이름으로, {{char}}는 캐릭터 이름으로 바뀝니다.' })}
        ${field('캐릭터가 알고 있는 정보', 'knowledge', c.knowledge, { rows: 3, placeholder: '캐릭터가 알고 있는 사실, 비밀, 모르는 것' })}
        <div class="field"><span>소속 세계관</span>
          <div class="checks"><label class="check"><input type="checkbox" class="w-check" value="bi:world" ${(c.worldIds || []).includes('bi:world') || id === 'new' ? 'checked' : ''}> 카일레스 (기본 세계)</label>${worlds.map((w) => `<label class="check"><input type="checkbox" class="w-check" value="${w.id}" ${(c.worldIds || []).includes(w.id) ? 'checked' : ''}> ${esc(w.name)}</label>`).join('')}</div>
          <small>카일레스를 선택하면 이 캐릭터도 황혼의 대륙 세계관·게임 상황(장소, 이야기 진행)을 알고 대화합니다.</small>
        </div>
      </section>

      <section class="card">
        <h3>대화 설정</h3>
        ${field('첫 인사 메시지', 'greeting', c.greeting, { rows: 4, placeholder: '*창밖을 보던 그녀가 고개를 돌린다.* "왔어? 기다리고 있었어."', hint: '새 채팅을 시작하면 캐릭터가 처음 보내는 메시지입니다.' })}
        <div class="field"><span>추가 첫 인사 (선택)</span>
          <div id="alt-greets"></div>
          <button type="button" class="btn sm ghost" id="add-greet">${icon('plus', 14)} 첫 인사 추가</button>
          <small>여러 개를 넣으면 새 채팅에서 고르거나 좌우로 넘겨 볼 수 있습니다.</small>
        </div>
        ${field('대화 예시', 'examples', c.examples, { rows: 6, placeholder: '{{user}}: 오늘 뭐 했어?\n{{char}}: *책을 덮으며* "별거 없었어. 너는?"', hint: '말투를 학습시키는 예시입니다. 실제 대화 기록으로 취급되지 않습니다.' })}
        ${field('추가 프롬프트 및 행동 지침', 'instructions', c.instructions, { rows: 4, placeholder: '예: 응답은 3~5문단. 감정 묘사를 풍부하게. 절대 {{user}}의 행동을 대신 쓰지 않는다.' })}
      </section>

      <section class="card">
        <h3>이미지</h3>
        <div class="field"><span>채팅 배경 이미지 (선택)</span><div id="bg-pick"></div></div>
      </section>

      <section class="card">
        <h3>이 캐릭터 전용 AI 모델 (선택)</h3>
        <p class="muted small">비워두면 설정의 기본 모델을 사용합니다. 채팅방별 설정이 있으면 그것이 우선합니다.</p>
        <div id="mp"></div>
      </section>

      <details class="card adv">
        <summary>AI에게 전달되는 캐릭터 설정 미리보기</summary>
        <pre class="preview" id="prev"></pre>
      </details>

      ${isNew ? '' : `<div class="danger-zone">
        <button class="btn ghost" id="export">${icon('download', 16)} 내보내기</button>
        <button class="btn danger ghost" id="delete">${icon('trash', 16)} 캐릭터 삭제</button>
      </div>`}
    </div>`;

  // ---------- 추가 첫 인사 ----------
  const alts = [...(c.altGreetings || [])];
  const altBox = el.querySelector('#alt-greets');
  const drawAlts = () => {
    altBox.innerHTML = alts.map((g, i) => `
      <div class="alt-row"><textarea rows="3" data-alt="${i}">${esc(g)}</textarea>
      <button type="button" class="icon-btn" data-rm="${i}" aria-label="삭제">${icon('trash', 16)}</button></div>`).join('');
    altBox.querySelectorAll('[data-alt]').forEach((t) => t.addEventListener('input', () => { alts[+t.dataset.alt] = t.value; dirty = true; }));
    altBox.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { alts.splice(+b.dataset.rm, 1); dirty = true; drawAlts(); }));
  };
  drawAlts();
  el.querySelector('#add-greet').onclick = () => { alts.push(''); drawAlts(); };

  // ---------- 이미지 ----------
  await imagePicker(el.querySelector('#av-pick'), { imageId: c.avatar, size: 112, maxSize: 512, onChange: (nid) => { c.avatar = nid; dirty = true; } });
  await imagePicker(el.querySelector('#bg-pick'), { imageId: c.bg, shape: 'wide', maxSize: 1600, onChange: (nid) => { c.bg = nid; dirty = true; } });
  const mp = modelPicker(el.querySelector('#mp'), c.modelOverride, { allowInherit: true });

  // ---------- 미리보기 & 토큰 ----------
  const updatePreview = () => {
    const v = collect(el.querySelector('.editor'));
    const tmp = { ...c, ...v };
    const text = characterCard(tmp, { char: tmp.name, user: '{{user}}' });
    el.querySelector('#prev').textContent = text;
    el.querySelector('#tok').textContent = `약 ${estimateTokens(text + (v.examples || '') + (v.instructions || ''))} 토큰`;
  };
  el.querySelector('.editor').addEventListener('input', () => { dirty = true; updatePreview(); });
  updatePreview();

  // ---------- 저장 ----------
  const save = async () => {
    const v = collect(el.querySelector('.editor'));
    if (!v.name?.trim()) { toast('이름을 입력해 주세요.', 'error'); return false; }
    Object.assign(c, v, {
      name: v.name.trim(),
      tags: splitList(v.tags),
      altGreetings: alts.filter((g) => g.trim()),
      worldIds: [...el.querySelectorAll('.w-check:checked')].map((x) => x.value),
      modelOverride: mp.get(),
    });
    await store.save('characters', c);
    await store.cleanupOrphanImages();
    dirty = false;
    toast('저장했습니다.', 'success');
    return true;
  };
  el.querySelector('#save').onclick = async () => {
    if (await save() && isNew) navigate('/character/' + c.id);
  };
  el.querySelector('#export')?.addEventListener('click', () => exportCharacter(c));
  el.querySelector('#delete')?.addEventListener('click', async () => {
    if (await confirmDialog(`"${c.name}" 캐릭터를 삭제할까요? 이 작업은 되돌릴 수 없습니다.`, { danger: true, okLabel: '삭제' })) {
      dirty = false;
      await store.deleteCharacter(c.id);
      toast('삭제했습니다.');
      navigate('/characters');
    }
  });

  // Ctrl+S 저장
  const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } };
  document.addEventListener('keydown', onKey);

  // 저장하지 않고 나갈 때 확인
  setLeaveGuard(async () => {
    if (!dirty) return true;
    const r = await modal({
      title: '저장하지 않은 변경 사항',
      body: '<p>변경 내용을 저장할까요?</p>',
      actions: [{ label: '취소', value: 'cancel' }, { label: '저장 안 함', value: 'discard' }, { label: '저장', value: 'save', kind: 'primary' }],
    });
    if (r === 'save') return await save();
    if (r === 'discard') { await store.cleanupOrphanImages(); return true; }
    return false;
  });
  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);

  return () => {
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('beforeunload', beforeUnload);
  };
}
