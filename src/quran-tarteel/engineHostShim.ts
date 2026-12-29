/**
 * Host shim for the package loader (`bridge.js`, used exactly as shipped).
 *
 * The loader's UMD wrapper is `(function (root, factory) { … })(window, function () { … root … })`.
 * The factory is evaluated in the enclosing scope, so the `root` it reads inside
 * `loadQuranTarteel()` is a *free* variable, not the wrapper parameter. In a page that has an
 * element with `id="root"` (the React mount point of this application) the browser exposes that
 * element as `window.root`, and the loader then polls `<div id="root">.__quranTarteelBoot`
 * forever. The package's own parity runner never goes through `loadQuranTarteel()` (it reads
 * `window.__quranTarteel` directly), which is why this never showed there.
 *
 * The fix is host-side only — the package file is not modified: make the global `root` the
 * window before the loader is used. `document.getElementById('root')` and React are unaffected
 * (they never use the window's named-property access).
 */
export function ensureEngineLoaderGlobalRoot(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { root?: unknown };
  if (w.root === window) return;
  Object.defineProperty(window, 'root', { value: window, configurable: true, writable: true, enumerable: false });
}

ensureEngineLoaderGlobalRoot();
