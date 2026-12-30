import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'cwp-color-scheme';
const VALID_MODES = new Set(['system', 'light', 'dark']);

function readStoredMode() {
  if (typeof window === 'undefined') return 'system';
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    return val === 'light' || val === 'dark' ? val : 'system';
  } catch {
    return 'system';
  }
}

function readSystemDark() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyThemeToDocument(mode, systemIsDark) {
  if (typeof document === 'undefined') return 'light';
  const safeMode = VALID_MODES.has(mode) ? mode : 'system';
  const resolved = safeMode === 'system' ? (systemIsDark ? 'dark' : 'light') : safeMode;

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', safeMode === 'system' ? 'light dark' : safeMode);
  }
  document.documentElement.dataset.resolvedTheme = resolved;
  document.documentElement.dataset.themeMode = safeMode;
  return resolved;
}

const ThemeContext = createContext({
  mode: 'system',
  resolvedTheme: 'light',
  systemTheme: 'light',
  setMode: () => {},
});

export function ThemeProvider({ children }) {
  const [mode, setModeState] = useState(readStoredMode);
  const [systemIsDark, setSystemIsDark] = useState(readSystemDark);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => setSystemIsDark(Boolean(e.matches));
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY) {
        setModeState(e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const resolvedTheme = applyThemeToDocument(mode, systemIsDark);
  const systemTheme = systemIsDark ? 'dark' : 'light';

  useEffect(() => {
    applyThemeToDocument(mode, systemIsDark);
  }, [mode, systemIsDark]);

  const setMode = useCallback((nextMode) => {
    const safe = VALID_MODES.has(nextMode) ? nextMode : 'system';
    // Briefly disable CSS color transitions while swapping themes so buttons
    // with `transition-colors` do not flash light against already-dark cards.
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.dataset.themeSwitching = '1';
      applyThemeToDocument(safe, systemIsDark);
      void root.offsetHeight;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            delete root.dataset.themeSwitching;
          });
        });
      } else {
        delete root.dataset.themeSwitching;
      }
    }
    setModeState(safe);
    try {
      if (safe === 'system') {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, safe);
      }
    } catch {
      // ignore storage restrictions while keeping in-memory preference active
    }
  }, [systemIsDark]);

  const value = useMemo(
    () => ({ mode, resolvedTheme, systemTheme, setMode }),
    [mode, resolvedTheme, systemTheme, setMode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
