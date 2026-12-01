// =============================================================
// views/worlds.js — 세계관 목록
// =============================================================
import * as store from '../store.js';
import { icon, popupMenu, confirmDialog, toast, avatarHTML } from '../ui.js';
import { esc, pickFile, uid } from '../utils.js';
import { importWorldFile, exportWorld } from '../importexport.js';
import { navigate } from '../main.js';

export async function render(el) {
  el.innerHTML = `
    <div class="page">
      <header class="page-head">
        <h2>세계관</h2>
        <div class="head-actions">
          <button class="btn sm" id="w-import">${icon('upload', 16)} 가져오기</button>
          <a class="btn primary sm" href="#/world/new">${icon('plus', 16)} 새 세계관</a>
        </div>
      </header>
      <p class="muted">세계관에는 배경 설정과 로어북(키워드가 나오면 자동으로 AI에게 전달되는 설정)을 담을 수 있습니다. 캐릭터 편집 화면에서 소속 세계관을 지정하세요.</p>
      <div class="card-grid" id="w-grid"></div>
    </div>`;
  const grid = el.querySelector('#w-grid');

  const draw = async () => {
    const [worlds, chars] = await Promise.all([store.listWorlds(), store.listCharacters()]);
    await store.preloadImages([...worlds.map((w) => w.cover), ...chars.map((c) => c.avatar)]);
    if (!worlds.length) {
      grid.innerHTML = `<div class="empty span-all">${icon('globe', 40)}<h3>세계관이 없습니다</h3><p class="muted">새 세계관을 만들어 캐릭터들을 소속시켜 보세요.</p></div>`;
      return;
    }
    grid.innerHTML = worlds.map((w) => {
      const members = chars.filter((c) => (c.worldIds || []).includes(w.id));
      const cover = store.cachedImageURL(w.cover);
      return `<div class="world-card">
        <a href="#/world/${w.id}" class="wc-cover" style="${cover ? `background-image:url(${cover})` : ''}">${cover ? '' : icon('globe', 36)}</a>
        <div class="wc-body">
          <a href="#/world/${w.id}"><b>${esc(w.name)}</b></a>
          <p class="muted small clamp2">${esc(w.description || w.era || '')}</p>
          <div class="wc-meta">
            <span class="av-row">${members.slice(0, 5).map((m) => avatarHTML(m.avatar, m.name, 24)).join('')}</span>
            <span class="muted small">캐릭터 ${members.length} · 로어북 ${(w.entries || []).length}</span>
            <button class="icon-btn" data-more="${w.id}" aria-label="더보기">${icon('more')}</button>
          </div>
        </div>
      </div>`;
    }).join('');
    grid.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', async () => {
      const w = worlds.find((x) => x.id === b.dataset.more);
      const v = await popupMenu(b, [
        { label: '수정', icon: 'edit', value: 'edit' },
        { label: '복제', icon: 'copy', value: 'dup' },
        { label: '내보내기', icon: 'download', value: 'export' },
        'sep', { label: '삭제', icon: 'trash', value: 'del', danger: true },
      ]);
      if (v === 'edit') navigate('/world/' + w.id);
      if (v === 'dup') { await store.save('worlds', { ...structuredClone(w), id: uid(), name: w.name + ' (복사본)', cover: '', createdAt: Date.now() }); toast('복제했습니다.'); draw(); }
      if (v === 'export') exportWorld(w);
      if (v === 'del' && await confirmDialog(`"${w.name}" 세계관을 삭제할까요?\n캐릭터는 삭제되지 않고 소속만 해제됩니다.`, { danger: true, okLabel: '삭제' })) {
        await store.deleteWorld(w.id); toast('삭제했습니다.'); draw();
      }
    }));
  };

  el.querySelector('#w-import').onclick = async () => {
    const f = await pickFile('.json,application/json');
    if (!f) return;
    try { const w = await importWorldFile(f); toast(`"${w.name}"을(를) 가져왔습니다.`, 'success'); draw(); }
    catch (e) { toast(e.message, 'error', 5000); }
  };
  await draw();
}
