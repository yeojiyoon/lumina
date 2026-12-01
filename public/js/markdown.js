// =============================================================
// markdown.js — 안전한 Markdown 렌더러 + 롤플레이 서식
//  - 모든 입력을 먼저 HTML 이스케이프한 뒤 허용된 서식만 태그로 바꾼다 (스크립트 삽입 불가)
//  - *행동 묘사* → 기울임 + 행동 색상,  "대사" → 대사 강조 색상
// =============================================================
import { esc } from './utils.js';

export function renderMarkdown(src, { rp = true } = {}) {
  if (!src) return '';
  const holders = [];
  const hold = (html) => `\u0000${holders.push(html) - 1}\u0000`;

  let text = String(src).replace(/\r\n?/g, '\n');

  // 1) 코드 블록 ```...```
  text = text.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    hold(`<pre class="code"><code>${esc(code.replace(/\n$/, ''))}</code></pre>`));

  // 2) 인라인 코드
  text = text.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));

  // 3) 링크 [텍스트](https://...)
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, url) =>
    hold(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>`));

  // 4) 나머지 이스케이프
  text = esc(text);

  // 5) 블록 단위 처리
  const lines = text.split('\n');
  const out = [];
  let para = [];
  let list = null; // { type: 'ul'|'ol', items: [] }
  let quote = [];

  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.type}>`); list = null; } };
  const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; } };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { flushAll(); continue; }
    if (/^\u0000\d+\u0000$/.test(line.trim()) && holders[+line.trim().slice(1, -1)].startsWith('<pre')) {
      flushAll(); out.push(line.trim()); continue;
    }
    if ((m = line.match(/^(#{1,4})\s+(.+)$/))) { flushAll(); const n = Math.min(6, m[1].length + 2); out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) { flushAll(); out.push('<hr>'); continue; }
    if ((m = line.match(/^&gt;\s?(.*)$/))) { flushPara(); flushList(); quote.push(m[1]); continue; }
    if ((m = line.match(/^\s*[-*+]\s+(.+)$/)) && !/^\s*\*[^*\s].*\*\s*$/.test(line)) {
      flushPara(); flushQuote();
      if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; }
      list.items.push(m[1]); continue;
    }
    if ((m = line.match(/^\s*\d+[.)]\s+(.+)$/))) {
      flushPara(); flushQuote();
      if (!list || list.type !== 'ol') { flushList(); list = { type: 'ol', items: [] }; }
      list.items.push(m[1]); continue;
    }
    flushList(); flushQuote();
    para.push(line);
  }
  flushAll();

  let html = out.join('');
  // 6) 보관해 둔 코드/링크 복원
  html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => holders[+i]);
  return html;

  function inline(s) {
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/~~(.+?)~~/g, '<del>$1</del>');
    if (rp) {
      s = s.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\*)/g, '$1<em class="act">$2</em>');
      s = s.replace(/(&quot;)([^\n]+?)(&quot;)/g, '<span class="dlg">"$2"</span>');
      s = s.replace(/“([^”\n]+?)”/g, '<span class="dlg">“$1”</span>');
      s = s.replace(/「([^」\n]+?)」/g, '<span class="dlg">「$1」</span>');
      s = s.replace(/『([^』\n]+?)』/g, '<span class="dlg">『$1』</span>');
    } else {
      s = s.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    }
    s = s.replace(/(^|\s)_([^_\n]+?)_(?=\s|$|[.,!?])/g, '$1<em>$2</em>');
    return s;
  }
}

/**
 * 서술자 메시지 표시: "[이름] 대사" 줄을 이름표가 붙은 대사 블록으로 바꾸고, 나머지는 일반 마크다운으로.
 * (서술자가 여러 인물을 연기할 때 누가 말하는지 한눈에 보이도록)
 */
const SAY_RE = /^\s*\[([^\[\]\n]{1,16})\]\s*(.*)$/;
export function renderNarration(src) {
  if (!src) return '';
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let buf = [];
  const flush = () => { if (buf.join('').trim()) html += renderMarkdown(buf.join('\n')); buf = []; };
  for (const line of lines) {
    const m = line.match(SAY_RE);
    if (m && m[2].trim()) {
      flush();
      const name = m[1].trim().replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      html += `<div class="say"><span class="say-name">${name}</span><div class="say-text">${renderMarkdown(m[2])}</div></div>`;
    } else buf.push(line);
  }
  flush();
  return html;
}
