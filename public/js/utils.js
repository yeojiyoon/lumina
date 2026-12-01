// =============================================================
// utils.js — 여러 곳에서 공통으로 쓰는 작은 도우미 함수 모음
// =============================================================

/** 고유 ID 생성 (예: "k3f9x2-a8d1") */
export function uid() {
  const rand = crypto.getRandomValues(new Uint32Array(2));
  return Date.now().toString(36) + '-' + rand[0].toString(36) + rand[1].toString(36).slice(0, 4);
}

/** HTML 특수문자 이스케이프 — 사용자 입력을 화면에 넣을 때 반드시 사용 (XSS 방지) */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 연속 호출을 묶어서 마지막 한 번만 실행 */
export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** 날짜를 "오늘 14:03", "어제", "2026. 3. 2." 형태로 표시 */
export function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '어제';
  return d.toLocaleDateString('ko-KR');
}

export function formatDateTime(ts) {
  return new Date(ts).toLocaleString('ko-KR');
}

/** 바이트 수를 사람이 읽기 쉬운 단위로 */
export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

export function formatUSD(v) {
  if (!v) return '$0';
  if (v < 0.01) return '$' + v.toFixed(4);
  return '$' + v.toFixed(2);
}

/** 문자열을 파일로 다운로드 */
export function downloadText(filename, text, mime = 'application/json') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  downloadBlob(filename, blob);
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** 파일 선택 창을 열고 선택된 파일을 돌려줌 */
export function pickFile(accept = '*/*', multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(multiple ? [...input.files] : input.files[0] || null);
    input.click();
  });
}

/** 파일 이름에 쓸 수 없는 문자 제거 */
export function safeFilename(name) {
  return String(name || 'untitled').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60);
}

/** 오늘 날짜 문자열 YYYY-MM-DD */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 이미지 파일을 지정 크기 이하로 줄여 Blob으로 반환.
 * 큰 사진을 그대로 저장하면 저장 공간을 많이 차지하므로 업로드 시 자동 축소한다.
 */
export async function resizeImage(file, maxSize = 512, quality = 0.88) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  return await new Promise((res) => canvas.toBlob(res, 'image/webp', quality));
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

export async function dataURLToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return await res.blob();
}

/** 템플릿 변수 치환: {{char}}, {{user}} 등 */
export function fillVars(text, vars) {
  if (!text) return '';
  return String(text).replace(/\{\{\s*(char|user|time|date)\s*\}\}/gi, (_, k) => {
    k = k.toLowerCase();
    if (k === 'time') return new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    if (k === 'date') return new Date().toLocaleDateString('ko-KR');
    return vars[k] ?? '';
  });
}

/** API 키처럼 보이는 문자열을 가려서 로그/오류 메시지에 노출되지 않게 함 */
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/(sk-[A-Za-z0-9_\-]{6})[A-Za-z0-9_\-]{8,}/g, '$1••••')
    .replace(/(AIza[A-Za-z0-9_\-]{4})[A-Za-z0-9_\-]{10,}/g, '$1••••')
    .replace(/(xai-[A-Za-z0-9]{4})[A-Za-z0-9]{8,}/g, '$1••••')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]{8,}/gi, '$1••••')
    .replace(/([?&]key=)[^&\s]+/g, '$1••••');
}

export function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** 깊은 복사 (JSON 호환 데이터용) */
export function clone(obj) { return obj == null ? obj : JSON.parse(JSON.stringify(obj)); }
