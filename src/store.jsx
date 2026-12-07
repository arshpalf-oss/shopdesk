// shopdesk — app-wide session, business & appearance context
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, formatMoney, compactMoney } from './api.js';
import { playSound } from './sound.js';

const APPEARANCE_KEY = 'shopdesk-appearance';
export const APPEARANCE_DEFAULTS = {
  theme: 'system',        // 'dark' | 'light' | 'system'
  accent: 'lime',         // lime | amber | violet | cyan | rose
  density: 'comfortable', // comfortable | compact | roomy
  motion: 'full',         // full | reduced
  sounds: true,           // UI sound effects
  volume: 0.5,            // 0..1
  radius: 'soft',         // sharp | soft | round
  contrast: 'normal',     // normal | high
  glow: true,             // ambient aurora / glows
  textScale: 'md',        // sm | md | lg
  blur: true,             // backdrop blur behind popups/drawers/palette
  celebrate: true,        // confetti burst on a completed sale
  autoprint: false,       // jump straight to the print view when a sale completes
};

function loadAppearance() {
  try {
    const saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || '{}');
    return { ...APPEARANCE_DEFAULTS, ...saved };
  } catch {
    return { ...APPEARANCE_DEFAULTS };
  }
}

function resolveTheme(theme) {
  if (theme !== 'system') return theme;
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = restoring session
  const [business, setBusiness] = useState(null);
  const [appearance, setAppearanceState] = useState(loadAppearance);

  // apply appearance to <html> and persist it
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      root.dataset.theme = resolveTheme(appearance.theme);
      root.dataset.themeChoice = appearance.theme;
      root.dataset.accent = appearance.accent;
      root.dataset.density = appearance.density;
      root.dataset.motion = appearance.motion;
      root.dataset.radius = appearance.radius;
      root.dataset.contrast = appearance.contrast;
      root.dataset.glow = appearance.glow ? 'on' : 'off';
      root.dataset.backdrop = appearance.blur ? 'on' : 'off';
      root.dataset.scale = appearance.textScale;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', root.dataset.theme === 'light' ? '#f3f5fa' : '#060a14');
    };
    apply();
    try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance)); } catch { /* private mode */ }
    if (appearance.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
    return undefined;
  }, [appearance]);

  const setAppearance = useCallback((patch) => setAppearanceState((a) => ({ ...a, ...patch })), []);
  const resetAppearance = useCallback(() => setAppearanceState({ ...APPEARANCE_DEFAULTS }), []);

  // every click in the app gets an optional voice; respects the toggle + volume
  const appearanceRef = useRef(appearance);
  useEffect(() => { appearanceRef.current = appearance; }, [appearance]);
  const play = useCallback((name) => {
    const a = appearanceRef.current;
    if (a?.sounds) playSound(name, a.volume);
  }, []);

  const refreshBusiness = useCallback(async () => {
    try { setBusiness(await api('/settings')); } catch { /* not signed in yet */ }
  }, []);

  useEffect(() => {
    api('/auth/me').then((d) => setUser(d.user)).catch(() => setUser(null));
  }, []);

  useEffect(() => { if (user) refreshBusiness(); }, [user, refreshBusiness]);

  const login = useCallback(async (email, password) => {
    const d = await api('/auth/login', { method: 'POST', body: { email, password } });
    setUser(d.user);
    return d.user;
  }, []);

  const signup = useCallback(async (payload) => {
    const d = await api('/auth/signup', { method: 'POST', body: payload });
    setUser(d.user);
    return d.user;
  }, []);

  const logout = useCallback(async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setUser(null);
    setBusiness(null);
  }, []);

  const currency = business?.currency || 'INR';
  const money = useCallback((n, fd = 2) => formatMoney(n, currency, fd), [currency]);
  const compact = useCallback((n) => compactMoney(n, currency), [currency]);

  const value = useMemo(
    () => ({ user, business, refreshBusiness, login, signup, logout, currency, money, compact, appearance, setAppearance, resetAppearance, play }),
    [user, business, refreshBusiness, login, signup, logout, currency, money, compact, appearance, setAppearance, resetAppearance, play]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
