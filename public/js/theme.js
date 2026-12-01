// =============================================================
// theme.js — 라이트/다크 모드, 강조 색상, 글자 크기, 말풍선 스타일 적용
// =============================================================
import { settings } from './store.js';

export const ACCENTS = {
  gold: { label: '황금', color: '#c9a45c' },
  ember: { label: '잿불', color: '#d07a3e' },
  holy: { label: '성화', color: '#e3cc8a' },
  moon: { label: '월은', color: '#9fb3c8' },
  blood: { label: '선혈', color: '#b04a42' },
  moss: { label: '이끼', color: '#8fa06a' },
  amethyst: { label: '자수정', color: '#a088c8' },
};

const media = window.matchMedia('(prefers-color-scheme: dark)');
media.addEventListener?.('change', () => applyTheme());

export function applyTheme() {
  const s = settings();
  const root = document.documentElement;
  const dark = s.theme === 'dark' || (s.theme === 'system' && media.matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  const accent = s.accent?.startsWith('#') ? s.accent : (ACCENTS[s.accent]?.color || ACCENTS.gold.color);
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--fs', (s.fontSize || 16) + 'px');
  root.dataset.bubble = s.bubbleStyle || 'bubble';
  root.classList.toggle('no-anim', s.animations === false);
  root.classList.toggle('no-avatars', s.showAvatars === false);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0c0b09' : '#e9e0cc');
}
