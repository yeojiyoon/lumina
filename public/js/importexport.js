// =============================================================
// importexport.js — 백업/복구, 캐릭터·세계관 가져오기/내보내기
// 지원 형식:
//  - Lumina 전체 백업 (.json)
//  - Lumina 캐릭터/세계관 파일 (.json)
//  - SillyTavern 등에서 쓰는 캐릭터 카드 V2/V3 (.json 또는 .png)
// =============================================================
import * as db from './db.js';
import * as store from './store.js';
import { blobToDataURL, dataURLToBlob, uid, today, safeFilename, downloadText, clone } from './utils.js';

const BACKUP_FORMAT = 'lumina-backup';

async function imagesToData(ids) {
  const out = {};
  for (const id of new Set(ids.filter(Boolean))) {
    const row = await db.get('images', id);
    if (row) out[id] = await blobToDataURL(row.blob);
  }
  return out;
}

async function restoreImages(map, remap = false) {
  const idMap = {};
  for (const [id, dataUrl] of Object.entries(map || {})) {
    try {
      const blob = await dataURLToBlob(dataUrl);
      const newId = remap ? 'img-' + uid() : id;
      await db.put('images', { id: newId, blob, type: blob.type, createdAt: Date.now() });
      idMap[id] = newId;
    } catch (e) { console.warn('이미지 복원 실패', id, e); }
  }
  return idMap;
}

// =============================================================
// 전체 백업
// =============================================================
export async function buildBackup({ includeKeys = false, includeImages = true } = {}) {
  const data = {};
  for (const s of ['characters', 'worlds', 'personas', 'chats', 'messages', 'memories', 'usage']) data[s] = await db.getAll(s);
  const settings = clone(store.settings());
  if (!includeKeys) { settings.proxy = { ...settings.proxy, token: '' }; settings.lock = { enabled: false, salt: '', pinHash: '' }; }
  data.settings = settings;
  data.providers = store.providers().map((p) => (includeKeys ? { ...p } : { ...p, apiKey: '' }));
  // 모험 진행 상태와 내장 인물 수정사항(초상화, 메모, 세계 기록 편집)
  data.game = (await db.get('kv', 'game'))?.value || null;
  data.gameMods = (await db.get('kv', 'gameMods'))?.value || null;
  let images = {};
  if (includeImages) images = await imagesToData((await db.getAllKeys('images')));
  return { format: BACKUP_FORMAT, version: 1, app: 'Lumina', createdAt: new Date().toISOString(), includesKeys: includeKeys, data, images };
}

export async function downloadBackup(opts) {
  const b = await buildBackup(opts);
  downloadText(`lumina-backup-${today()}${opts?.includeKeys ? '-with-keys' : ''}.json`, JSON.stringify(b));
  return b;
}

/** 백업 복원. mode: 'replace'(전부 지우고 복원) | 'merge'(같은 ID는 덮어쓰기, 나머지 유지) */
export async function restoreBackup(json, mode = 'merge') {
  if (json?.format !== BACKUP_FORMAT || !json.data) throw new Error('Lumina 백업 파일이 아닙니다.');
  const d = json.data;
  if (mode === 'replace') {
    for (const s of ['characters', 'worlds', 'personas', 'chats', 'messages', 'memories', 'images', 'usage']) await db.clear(s);
    await db.del('kv', 'game'); await db.del('kv', 'gameMods');
  }
  await restoreImages(json.images, false);
  for (const s of ['characters', 'worlds', 'personas', 'chats', 'messages', 'memories', 'usage']) {
    if (Array.isArray(d[s]) && d[s].length) await db.putMany(s, d[s]);
  }
  // 설정: 현재 기기의 API 키/잠금/프록시 토큰은 백업에 없으면 유지
  if (d.settings) {
    const cur = store.settings();
    const next = { ...d.settings };
    if (!json.includesKeys) { next.proxy = { ...next.proxy, token: cur.proxy?.token || '' }; next.lock = cur.lock; }
    await store.saveSettings(next);
  }
  if (d.game) await db.put('kv', { key: 'game', value: d.game });
  if (d.gameMods) await db.put('kv', { key: 'gameMods', value: d.gameMods });
  if (Array.isArray(d.providers)) {
    const cur = store.providers();
    const merged = mode === 'replace' ? [] : cur.slice();
    for (const p of d.providers) {
      const existing = cur.find((x) => x.id === p.id);
      const item = { ...p, apiKey: p.apiKey || existing?.apiKey || '' };
      const i = merged.findIndex((x) => x.id === p.id);
      if (i >= 0) merged[i] = item; else merged.push(item);
    }
    await store.saveProviders(merged);
  }
  store.emit('chats', null);
  return {
    characters: d.characters?.length || 0, worlds: d.worlds?.length || 0, personas: d.personas?.length || 0,
    chats: d.chats?.length || 0, messages: d.messages?.length || 0,
  };
}

// =============================================================
// 캐릭터 내보내기/가져오기
// =============================================================
export async function exportCharacter(c, { withWorlds = true } = {}) {
  const worlds = withWorlds ? (await Promise.all((c.worldIds || []).map((id) => store.getOne('worlds', id)))).filter(Boolean) : [];
  const images = await imagesToData([c.avatar, c.bg, ...worlds.map((w) => w.cover)]);
  const out = { format: 'lumina-character', version: 1, character: c, worlds, images };
  downloadText(`${safeFilename(c.name)}.lumina-character.json`, JSON.stringify(out, null, 1));
}

/** SillyTavern 호환 캐릭터 카드(V2) JSON으로 내보내기 */
export async function exportCharacterCardV2(c) {
  const worlds = (await Promise.all((c.worldIds || []).map((id) => store.getOne('worlds', id)))).filter(Boolean);
  const desc = [
    c.basic && `나이 및 기본 정보: ${c.basic}`, c.appearance && `외형: ${c.appearance}`,
    c.background && `직업 및 배경: ${c.background}`, c.values && `가치관: ${c.values}`,
    c.relationship && `{{user}}와의 관계: ${c.relationship}`, c.knowledge && `알고 있는 정보: ${c.knowledge}`,
  ].filter(Boolean).join('\n');
  const entries = worlds.flatMap((w) => (w.entries || []).map((e, i) => ({
    keys: e.keys, content: e.content, enabled: e.enabled !== false, insertion_order: e.priority ?? 50,
    constant: !!e.constant, name: e.title || '', id: i, extensions: {},
  })));
  const card = {
    spec: 'chara_card_v2', spec_version: '2.0',
    data: {
      name: c.name, description: desc, personality: [c.personality, c.speech && `말투: ${c.speech}`].filter(Boolean).join('\n'),
      scenario: '', first_mes: c.greeting || '', mes_example: c.examples || '',
      creator_notes: c.tagline || '', system_prompt: '', post_history_instructions: c.instructions || '',
      alternate_greetings: c.altGreetings || [], tags: c.tags || [], creator: '', character_version: '',
      character_book: entries.length ? { name: worlds.map((w) => w.name).join(', '), entries, extensions: {} } : undefined,
      extensions: {},
    },
  };
  downloadText(`${safeFilename(c.name)}.card-v2.json`, JSON.stringify(card, null, 1));
}

/** PNG 파일 안의 tEXt 청크에서 캐릭터 카드 JSON 추출 */
async function readPngCard(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!sig.every((b, i) => buf[i] === b)) throw new Error('PNG 파일이 아닙니다.');
  let pos = 8;
  const view = new DataView(buf.buffer);
  let found = null;
  while (pos < buf.length) {
    const len = view.getUint32(pos); const type = String.fromCharCode(...buf.slice(pos + 4, pos + 8));
    if (type === 'tEXt') {
      const chunk = buf.slice(pos + 8, pos + 8 + len);
      const zero = chunk.indexOf(0);
      const key = new TextDecoder().decode(chunk.slice(0, zero));
      if (key === 'chara' || key === 'ccv3') {
        const b64 = new TextDecoder().decode(chunk.slice(zero + 1));
        const bin = atob(b64);
        const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
        const json = JSON.parse(new TextDecoder().decode(bytes));
        if (key === 'ccv3' || !found) found = json;
      }
    }
    if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!found) throw new Error('이 PNG에는 캐릭터 카드 정보가 없습니다.');
  return found;
}

/** 캐릭터 카드(V1/V2/V3) → Lumina 캐릭터 (+ 로어북이 있으면 세계관) */
function fromCard(card) {
  const d = card.data || card;
  const c = store.newCharacter({
    name: d.name || '가져온 캐릭터',
    background: d.description || '',
    personality: d.personality || '',
    greeting: d.first_mes || '',
    altGreetings: d.alternate_greetings || [],
    examples: (d.mes_example || '').replace(/<START>\s*/gi, '').trim(),
    instructions: [d.scenario && `상황: ${d.scenario}`, d.system_prompt, d.post_history_instructions].filter(Boolean).join('\n'),
    tagline: (d.creator_notes || '').slice(0, 80),
    tags: Array.isArray(d.tags) ? d.tags : [],
  });
  let world = null;
  const book = d.character_book;
  if (book?.entries?.length) {
    world = store.newWorld({ name: book.name || `${c.name}의 로어북` });
    world.entries = book.entries.map((e) => store.newLoreEntry({
      title: e.name || e.comment || '', keys: [...(e.keys || []), ...(e.secondary_keys || [])],
      content: e.content || '', enabled: e.enabled !== false, constant: !!e.constant, priority: e.insertion_order ?? e.priority ?? 50,
    }));
    c.worldIds = [world.id];
  }
  return { c, world };
}

/** 파일에서 캐릭터 가져오기. 반환: 가져온 캐릭터 */
export async function importCharacterFile(file) {
  let json, avatarBlob = null;
  if (/\.png$/i.test(file.name) || file.type === 'image/png') {
    json = await readPngCard(file);
    avatarBlob = file;
  } else {
    json = JSON.parse(await file.text());
  }

  if (json.format === 'lumina-character') {
    const idMap = await restoreImages(json.images, true);
    const worldIdMap = {};
    for (const w of json.worlds || []) {
      const nw = { ...w, id: uid(), cover: idMap[w.cover] || '', createdAt: Date.now(), updatedAt: Date.now() };
      worldIdMap[w.id] = nw.id;
      await db.put('worlds', nw);
    }
    const c = { ...json.character, id: uid(), avatar: idMap[json.character.avatar] || '', bg: idMap[json.character.bg] || '', createdAt: Date.now(), updatedAt: Date.now() };
    c.worldIds = (c.worldIds || []).map((id) => worldIdMap[id]).filter(Boolean);
    await db.put('characters', c);
    store.emit('characters', c);
    return c;
  }
  if (json.format === BACKUP_FORMAT) throw new Error('전체 백업 파일입니다. 설정 › 데이터 관리에서 복원해 주세요.');
  if (json.spec || json.data?.name || json.name) {
    const { c, world } = fromCard(json);
    if (avatarBlob) {
      const { resizeImage } = await import('./utils.js');
      c.avatar = await store.saveImage(await resizeImage(avatarBlob, 512));
    }
    if (world) await db.put('worlds', world);
    await db.put('characters', c);
    store.emit('characters', c);
    return c;
  }
  throw new Error('지원하지 않는 캐릭터 파일 형식입니다.');
}

// =============================================================
// 세계관 내보내기/가져오기
// =============================================================
export async function exportWorld(w) {
  const images = await imagesToData([w.cover]);
  downloadText(`${safeFilename(w.name)}.lumina-world.json`, JSON.stringify({ format: 'lumina-world', version: 1, world: w, images }, null, 1));
}

export async function importWorldFile(file) {
  const json = JSON.parse(await file.text());
  if (json.format === 'lumina-world') {
    const idMap = await restoreImages(json.images, true);
    const w = { ...json.world, id: uid(), cover: idMap[json.world.cover] || '', createdAt: Date.now(), updatedAt: Date.now() };
    await db.put('worlds', w);
    store.emit('worlds', w);
    return w;
  }
  // SillyTavern 월드인포(로어북) 형식: { entries: { "0": {...}, ... } }
  if (json.entries) {
    const w = store.newWorld({ name: json.name || file.name.replace(/\.json$/i, '') });
    const list = Array.isArray(json.entries) ? json.entries : Object.values(json.entries);
    w.entries = list.map((e) => store.newLoreEntry({
      title: e.comment || e.name || '', keys: [...(e.key || e.keys || []), ...(e.keysecondary || e.secondary_keys || [])],
      content: e.content || '', enabled: !(e.disable === true || e.enabled === false), constant: !!e.constant,
      priority: e.order ?? e.insertion_order ?? 50,
    }));
    await db.put('worlds', w);
    store.emit('worlds', w);
    return w;
  }
  throw new Error('지원하지 않는 세계관 파일 형식입니다.');
}

// =============================================================
// 채팅 기록 내보내기
// =============================================================
export async function exportChat(chat, format = 'txt') {
  const msgs = await store.getMessages(chat.id);
  const { getCharacters } = await import('./game/chars.js');
  const chars = await getCharacters(chat.characterIds);
  const persona = chat.personaId ? await store.getOne('personas', chat.personaId) : null;
  const nameOf = (m) => m.role === 'user' ? (persona?.name || '나') : m.role === 'narrator' ? '상황' : (chars.find((c) => c.id === m.characterId)?.name || '캐릭터');
  const title = chat.title || chars.map((c) => c.name).join(', ');
  const base = safeFilename(title) + '-' + today();
  if (format === 'json') {
    const mems = await store.getMemories(chat.id);
    downloadText(base + '.chat.json', JSON.stringify({ format: 'lumina-chat', version: 1, chat, messages: msgs, memories: mems, characters: chars.map((c) => ({ id: c.id, name: c.name })) }, null, 1));
  } else if (format === 'md') {
    const body = msgs.map((m) => `**${nameOf(m)}**\n\n${store.msgText(m)}`).join('\n\n---\n\n');
    downloadText(base + '.md', `# ${title}\n\n${body}\n`, 'text/markdown');
  } else {
    const body = msgs.map((m) => `[${nameOf(m)}]\n${store.msgText(m)}`).join('\n\n');
    downloadText(base + '.txt', `${title}\n${'='.repeat(20)}\n\n${body}\n`, 'text/plain');
  }
}

/** Lumina 채팅 JSON 가져오기 (같은 캐릭터 ID가 있을 때 연결) */
export async function importChatFile(file) {
  const json = JSON.parse(await file.text());
  if (json.format !== 'lumina-chat') throw new Error('Lumina 채팅 파일이 아닙니다.');
  const chat = { ...json.chat, id: uid(), updatedAt: Date.now() };
  const msgs = json.messages.map((m) => ({ ...m, id: uid(), chatId: chat.id }));
  const mems = (json.memories || []).map((m) => ({ ...m, id: uid(), chatId: chat.id }));
  await db.putMany('messages', msgs);
  if (mems.length) await db.putMany('memories', mems);
  await db.put('chats', chat);
  store.emit('chats', chat);
  return chat;
}
