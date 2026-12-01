// =============================================================
// views/characters.js — 캐릭터 목록 (검색, 즐겨찾기, 복제, 가져오기/내보내기, 삭제)
// =============================================================
import * as store from '../store.js';
import { icon, avatarHTML, popupMenu, confirmDialog, toast } from '../ui.js';
import { esc, pickFile, uid } from '../utils.js';
import { importCharacterFile, exportCharacter, exportCharacterCardV2 } from '../importexport.js';
import { navigate } from '../main.js';

export async function render(el) {
  let q = '';
  el.innerHTML = `
    <div class="page">
      <header class="page-head">
        <h2>내 캐릭터</h2>
        <div class="head-actions">
          <button class="btn sm" id="ch-import">${icon('upload', 16)} 가져오기</button>
          <a class="btn primary sm" href="#/character/new">${icon('plus', 16)} 새 캐릭터</a>
        </div>
      </header>
      <p class="muted">직접 만든 캐릭터입니다. 이 세계(카일레스)에 등장시키거나, 전혀 다른 세계관의 캐릭터로 쓸 수 있어요. <a href="#/people">← 인물 도감</a></p>
      <label class="search wide">${icon('search', 16)}<input type="search" placeholder="이름, 태그로 검색" aria-label="캐릭터 검색"></label>
      <div class="card-grid" id="ch-grid"></div>
    </div>`;

  const grid = el.querySelector('#ch-grid');
  const draw = async () => {
    const all = await store.listCharacters();
    const worlds = await store.listWorlds();
    await store.preloadImages(all.map((c) => c.avatar));
    const qq = q.toLowerCase();
    const list = qq ? all.filter((c) => c.name.toLowerCase().includes(qq) || (c.tags || []).some((t) => t.toLowerCase().includes(qq)) || (c.tagline || '').toLowerCase().includes(qq)) : all;
    if (!all.length) {
      grid.innerHTML = `<div class="empty span-all">${icon('user', 40)}<h3>캐릭터가 없습니다</h3><p class="muted">새 캐릭터를 만들거나, 캐릭터 파일(JSON/PNG)을 가져오세요.</p></div>`;
      return;
    }
    grid.innerHTML = list.map((c) => `
      <div class="char-card" data-id="${c.id}">
        <a href="#/character/${c.id}" class="cc-main">
          ${avatarHTML(c.avatar, c.name, 72)}
          <div class="cc-info">
            <b>${c.favorite ? '<span class="fav">★</span> ' : ''}${esc(c.name)}</b>
            <span class="muted small">${esc(c.tagline || c.personality?.slice(0, 50) || '')}</span>
            <span class="tags">${(c.worldIds || []).map((id) => worlds.find((w) => w.id === id)).filter(Boolean).map((w) => `<i class="tag world">${esc(w.name)}</i>`).join('')}${(c.tags || []).slice(0, 4).map((t) => `<i class="tag">${esc(t)}</i>`).join('')}</span>
          </div>
        </a>
        <div class="cc-actions">
          <a class="btn sm primary" href="#/new-chat/${c.id}">${icon('chat', 16)} 대화</a>
          <button class="icon-btn" data-more="${c.id}" aria-label="더보기">${icon('more')}</button>
        </div>
      </div>`).join('') || `<p class="muted span-all">검색 결과가 없습니다.</p>`;

    grid.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', async () => {
      const c = all.find((x) => x.id === b.dataset.more);
      const v = await popupMenu(b, [
        { label: c.favorite ? '즐겨찾기 해제' : '즐겨찾기', icon: 'star', value: 'fav' },
        { label: '수정', icon: 'edit', value: 'edit' },
        { label: '복제', icon: 'copy', value: 'dup' },
        { label: '내보내기 (Lumina)', icon: 'download', value: 'export' },
        { label: '내보내기 (캐릭터 카드 V2)', icon: 'download', value: 'exportv2' },
        'sep',
        { label: '삭제', icon: 'trash', value: 'del', danger: true },
      ]);
      if (v === 'fav') { c.favorite = !c.favorite; await store.save('characters', c); draw(); }
      if (v === 'edit') navigate('/character/' + c.id);
      if (v === 'dup') {
        const copy = { ...structuredClone(c), id: uid(), name: c.name + ' (복사본)', createdAt: Date.now() };
        // 이미지는 복제본이 독립적으로 갖도록 복사
        for (const k of ['avatar', 'bg']) {
          if (copy[k]) { const row = await (await import('../db.js')).get('images', copy[k]); copy[k] = row ? await store.saveImage(row.blob) : ''; }
        }
        await store.save('characters', copy); toast('복제했습니다.'); draw();
      }
      if (v === 'export') exportCharacter(c);
      if (v === 'exportv2') exportCharacterCardV2(c);
      if (v === 'del') {
        const chats = (await store.listChats()).filter((ch) => ch.characterIds.includes(c.id));
        if (await confirmDialog(`"${c.name}" 캐릭터를 삭제할까요?${chats.length ? `\n이 캐릭터가 참여한 채팅방 ${chats.length}개는 남아 있지만, 캐릭터 정보 없이 표시됩니다.` : ''}\n이 작업은 되돌릴 수 없습니다.`, { danger: true, okLabel: '삭제' })) {
          await store.deleteCharacter(c.id); toast('삭제했습니다.'); draw();
        }
      }
    }));
  };

  el.querySelector('input[type=search]').addEventListener('input', (e) => { q = e.target.value; draw(); });
  el.querySelector('#ch-import').addEventListener('click', async () => {
    const files = await pickFile('.json,.png,application/json,image/png', true);
    if (!files?.length) return;
    let ok = 0;
    for (const f of files) {
      try { await importCharacterFile(f); ok++; } catch (e) { toast(`${f.name}: ${e.message}`, 'error', 5000); }
    }
    if (ok) toast(`캐릭터 ${ok}명을 가져왔습니다.`, 'success');
    draw();
  });
  await draw();
}
