import { useCallback, useState } from 'react';

/** Light / dark theme. Remembered per browser; the first visit follows the phone/computer setting. */
export type Theme = 'light' | 'dark';
const KEY = 'wa-theme';

export function getTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage blocked: fall back to the system setting */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(t: Theme) {
  document.documentElement.classList.toggle('dark', t === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#18181b' : '#16a34a');
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const toggle = useCallback(() => {
    setThemeState((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* still switches for this visit */
      }
      applyTheme(next);
      return next;
    });
  }, []);
  return { theme, toggle };
}
