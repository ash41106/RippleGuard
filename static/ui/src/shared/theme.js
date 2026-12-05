import { MOCK_MODE, getBridge } from './api.js';

/**
 * Forge: view.theme.enable() injects the Atlassian design tokens and sets
 * html[data-color-mode]. Mock/dev: honour ?theme=dark|light, else the OS preference.
 */
export function enableTheme() {
  if (!MOCK_MODE) {
    getBridge()
      .then(({ view }) => view.theme.enable())
      .catch(() => {});
    return;
  }
  const forced = new URLSearchParams(window.location.search).get('theme');
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const apply = () => {
    const mode = forced === 'dark' || forced === 'light' ? forced : mq && mq.matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-color-mode', mode);
  };
  apply();
  if (mq && !forced) mq.addEventListener?.('change', apply);
}
