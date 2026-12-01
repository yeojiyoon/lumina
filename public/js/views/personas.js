// =============================================================
// views/personas.js — 사용자 페르소나 목록
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML, confirmDialog, toast, popupMenu } from '../ui.js';
import { esc, uid } from '../utils.js';
import { navigate } from '../main.js';

export async function render(el) {
  el.innerHTML = `
    <div class="page">
      <header class="page-head"><h2>내 페르소나</h2>
        <div class="head-actions"><a class="btn primary sm" href="#/persona/new">${icon('plus', 16)} 새 페르소나</a></div></header>
      <p class="muted">대화할 때 내가 연기할 인물입니다. 같은 캐릭터와도 채팅방마다 다른 페르소나를 쓸 수 있습니다.</p>
      <div class="card-grid" id="p-grid"></div>
    </div>`;
  const grid = el.querySelector('#p-grid');
  const draw = async () => {
    const list = await store.listPersonas();
    await store.preloadImages(list.map((p) => p.avatar));
    const def = store.settings().defaultPersonaId;
    if (!list.length) { grid.innerHTML = `<div class="empty span-all">${icon('users', 40)}<h3>페르소나가 없습니다</h3><p class="muted">페르소나가 없으면 "사용자"라는 이름으로 대화합니다.</p></div>`; return; }
    grid.innerHTML = list.map((p) => `
      <div class="char-card">
        <a href="#/persona/${p.id}" class="cc-main">${avatarHTML(p.avatar, p.name, 64)}
          <div class="cc-info"><b>${esc(p.name)} ${p.id === def ? '<i class="tag">기본</i>' : ''}</b>
          <span class="muted small">${esc([p.gender, p.age].filter(Boolean).join(' · '))}</span>
          <span class="muted small clamp2">${esc(p.personality || p.background || '')}</span></div></a>
        <div class="cc-actions"><button class="icon-btn" data-more="${p.id}" aria-label="더보기">${icon('more')}</button></div>
      </div>`).join('');
    grid.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', async () => {
      const p = list.find((x) => x.id === b.dataset.more);
      const v = await popupMenu(b, [
        { label: '기본 페르소나로 지정', icon: 'star', value: 'def' },
        { label: '수정', icon: 'edit', value: 'edit' },
        { label: '복제', icon: 'copy', value: 'dup' },
        'sep', { label: '삭제', icon: 'trash', value: 'del', danger: true },
      ]);
      if (v === 'def') { await store.saveSettings({ defaultPersonaId: p.id }); toast('기본 페르소나로 지정했습니다.'); draw(); }
      if (v === 'edit') navigate('/persona/' + p.id);
      if (v === 'dup') { await store.save('personas', { ...structuredClone(p), id: uid(), name: p.name + ' (복사본)', avatar: '', createdAt: Date.now() }); draw(); }
      if (v === 'del' && await confirmDialog(`"${p.name}" 페르소나를 삭제할까요?`, { danger: true, okLabel: '삭제' })) {
        await store.deletePersona(p.id);
        if (store.settings().defaultPersonaId === p.id) await store.saveSettings({ defaultPersonaId: '' });
        draw();
      }
    }));
  };
  await draw();
}
