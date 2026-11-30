// shopdesk — no-FOUC theme bootstrap. Runs before first paint; reads the
// saved appearance (same key/shape as src/store.jsx) and applies it to <html>.
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('shopdesk-appearance') || '{}');
    var choice = saved.theme || 'system';
    var resolved = choice === 'system'
      ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
      : choice;
    var root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.themeChoice = choice;
    root.dataset.accent = saved.accent || 'lime';
    root.dataset.density = saved.density || 'comfortable';
    root.dataset.motion = saved.motion || 'full';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#f4f6fc' : '#060a14');
  } catch (e) { /* defaults are fine */ }
})();
