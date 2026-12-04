// =============================================================
// views/shop.js — 상점: 구매 / 판매 (코인)
// =============================================================
import { sfx } from '../audio.js';
import { icon, toast, avatarHTML } from '../ui.js';
import { esc } from '../utils.js';
import { content, item } from '../game/content.js';
import { game, saveGame, addCoins, addItem, inventoryList, stats } from '../game/state.js';
import { builtinChar } from '../game/chars.js';
import * as store from '../store.js';

const TYPE = { consumable: '소모품', weapon: '무기', armor: '방어구', accessory: '장신구', gift: '선물' };

function effText(it) {
  const e = it.effect || {};
  const p = [];
  if (e.atk) p.push(`공격 +${e.atk}`); if (e.mag) p.push(`마력 +${e.mag}`); if (e.def) p.push(`방어 +${e.def}`);
  if (it.type !== 'consumable' && e.hp) p.push(`최대 체력 +${e.hp}`); if (it.type !== 'consumable' && e.mp) p.push(`최대 MP +${e.mp}`);
  if (it.type === 'consumable' && e.hp) p.push(`체력 ${e.hp} 회복`); if (it.type === 'consumable' && e.mp) p.push(`MP ${e.mp} 회복`);
  if (e.burn) p.push('망령 추가 피해');
  return p.join(' · ');
}

export async function render(el, [shopId]) {
  const C = content();
  const shop = C.shops.find((s) => s.id === shopId);
  if (!shop) { el.innerHTML = '<div class="page"><div class="empty"><h3>상점을 찾을 수 없습니다</h3><a class="btn" href="#/map">지도로</a></div></div>'; return; }
  const keeperId = shop.keeper.startsWith('m:') ? 'bi:m:' + shop.keeper.slice(2) : 'bi:' + shop.keeper;
  const keeper = builtinChar(keeperId);
  await store.preloadImages([keeper?.avatar]);
  let tab = 'buy';

  const draw = () => {
    const g = game();
    const here = g.location === shop.region;
    const list = tab === 'buy'
      ? shop.items.map(item).filter((it) => it && (it.chapter || 1) <= g.chapter).map((it) => ({ it, price: it.price, qty: g.inv[it.id] || 0 }))
      : inventoryList().filter((x) => x.it.price > 0).map((x) => ({ it: x.it, price: Math.floor(x.it.price / 2), qty: x.qty }));
    el.innerHTML = `<div class="page narrow shop">
      <header class="page-head"><a href="#/map" class="icon-btn back-btn" style="display:inline-grid" aria-label="지도로">${icon('back')}</a><h2>${esc(shop.name)}</h2>
        <div class="head-actions"><span class="coin-pill">${icon('coin', 16)} ${g.coins}</span></div></header>
      <div class="keeper">${avatarHTML(keeper?.avatar, keeper?.name, 56)}<div><b>${esc(keeper?.name || '')}</b><p class="lore-text">${esc(shop.greeting)}</p></div></div>
      ${!here ? `<div class="notice">${icon('map', 18)}<div>이 상점은 ${esc(content().regionMap.get(shop.region).name)}에 있습니다. 지도에서 이동한 뒤 이용할 수 있어요.</div></div>` : ''}
      <div class="seg big"><button data-tab="buy" class="${tab === 'buy' ? 'on' : ''}">구매</button><button data-tab="sell" class="${tab === 'sell' ? 'on' : ''}">판매</button></div>
      <div class="shop-list">${list.map(({ it, price, qty }) => `
        <div class="shop-item">
          <div class="si-main"><b>${esc(it.name)}</b> <span class="tag">${TYPE[it.type] || ''}</span>${qty ? ` <span class="muted small">보유 ${qty}</span>` : ''}
            <p class="muted small">${esc(it.desc)}${effText(it) ? ` <span class="eff">${effText(it)}</span>` : ''}</p></div>
          <button class="btn sm ${tab === 'buy' ? 'primary' : ''}" data-id="${it.id}" data-price="${price}" ${!here || (tab === 'buy' && g.coins < price) ? 'disabled' : ''}>${icon('coin', 13)} ${price}</button>
        </div>`).join('') || '<p class="muted">팔 수 있는 물건이 없다.</p>'}</div>
      ${tab === 'sell' ? '<p class="muted small">판매가는 구매가의 절반입니다. 장착 중인 장비는 모험가 화면에서 먼저 해제하세요.</p>' : ''}
    </div>`;
    el.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; draw(); });
    el.querySelectorAll('[data-id]').forEach((b) => b.onclick = async () => {
      const it = item(b.dataset.id), price = +b.dataset.price;
      if (tab === 'buy') {
        if (game().coins < price) { toast('코인이 부족하다.', 'error'); return; }
        addCoins(-price); addItem(it.id, 1); sfx('buy');
        toast(`${it.name}을(를) 샀다.`, 'success', 1500);
      } else {
        addItem(it.id, -1); addCoins(price); sfx('coin');
        toast(`${it.name}을(를) ${price}코인에 팔았다.`, 'success', 1500);
      }
      await saveGame(); draw();
    });
  };
  draw();
}
export { stats };
