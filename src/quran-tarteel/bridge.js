/*
 * quran_tarteel — web bridge loader (Wasm only).
 *
 * Loads the Flutter `--wasm` build in this folder and exposes a small JSON
 * transport that quranTarteelBridge.ts wraps:
 *
 *   const raw = await window.loadQuranTarteel({ basePath: '/quran-tarteel/' });
 *   raw.version, raw.isWasm, raw.setEventSink(fn), raw.command(method, argsJson),
 *   raw.runParity(corpusJson, wordsJson), raw.loadBundledWordsJson()
 *
 * There is deliberately no JavaScript fallback: if the browser cannot run
 * WebAssembly GC, loading fails with a clear error instead of running the
 * dart2js build (whose search takes another code path).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.loadQuranTarteel = api.loadQuranTarteel;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function supportsWasmGc() {
    try {
      // The same three probes Flutter's own bootstrap uses for a WasmGC build.
      return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 95, 1, 120, 0])) &&
        WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])) &&
        !WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 2, 23, 1, 14, 119, 97, 115, 109, 5, 0, 0, 0, 0]));
    } catch (e) {
      return false;
    }
  }

  var loading = null;

  function loadQuranTarteel(options) {
    var opts = options || {};
    var basePath = opts.basePath || '/quran-tarteel/';
    if (basePath.charAt(basePath.length - 1) !== '/') basePath += '/';
    var timeoutMs = opts.timeoutMs || 180000;

    if (root.__quranTarteelBoot === 'ready') return Promise.resolve(makeApi(root.__quranTarteel));
    if (loading) return loading;

    if (!supportsWasmGc()) {
      return Promise.reject(new Error(
        'QuranTarteel: this browser cannot run WebAssembly GC. The engine was built with ' +
        '`flutter build web --wasm` and the JavaScript fallback is not shipped on purpose.'
      ));
    }

    loading = new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        loading = null;
        reject(new Error('QuranTarteel: the engine did not start within ' + timeoutMs + ' ms (' +
          (root.__quranTarteelBootError || ('boot state: ' + root.__quranTarteelBoot)) + ')'));
      }, timeoutMs);

      function done() {
        clearTimeout(timer);
        if (root.__quranTarteelBoot !== 'ready') {
          loading = null;
          reject(new Error('QuranTarteel: engine failed to start: ' + (root.__quranTarteelBootError || 'unknown error')));
          return;
        }
        var api = root.__quranTarteel;
        if (api.isWasm !== true) {
          loading = null;
          reject(new Error('QuranTarteel: the engine is not running as WebAssembly; refusing to continue.'));
          return;
        }
        resolve(makeApi(api));
      }

      // A zero-size host element: the engine draws nothing and never covers the page.
      if (!document.getElementById('quran-tarteel-host')) {
        var host = document.createElement('div');
        host.id = 'quran-tarteel-host';
        host.setAttribute('style', 'position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;pointer-events:none;');
        document.body.appendChild(host);
        var style = document.createElement('style');
        style.textContent = 'flt-glass-pane, flutter-view { pointer-events: none !important; }';
        document.head.appendChild(style);
      }
      var existing = document.querySelector('script[data-quran-tarteel-bootstrap]');
      if (existing && root.__quranTarteelBoot && root.__quranTarteelBoot !== 'loading') {
        done();
        return;
      }
      if (!existing) {
        var s = document.createElement('script');
        s.src = basePath + 'flutter_bootstrap.js';
        s.async = true;
        s.setAttribute('data-quran-tarteel-bootstrap', basePath);
        s.onerror = function () {
          clearTimeout(timer);
          loading = null;
          reject(new Error('QuranTarteel: could not load ' + s.src));
        };
        document.body.appendChild(s);
      }
      var poll = setInterval(function () {
        if (root.__quranTarteelBoot === 'ready' || root.__quranTarteelBoot === 'error') {
          clearInterval(poll);
          done();
        }
      }, 25);
    });
    return loading;
  }

  function makeApi(api) {
    return {
      version: api.version,
      isWasm: api.isWasm,
      setEventSink: function (fn) {
        api.setEventSink(function (json) { fn(json); });
      },
      command: function (method, argsJson) {
        return api.command(method, argsJson || '');
      },
      runParity: function (corpusJson, wordsJson) {
        return api.runParity(corpusJson, wordsJson);
      },
      loadBundledWordsJson: function () {
        return api.loadBundledWordsJson();
      }
    };
  }

  return { loadQuranTarteel: loadQuranTarteel, supportsWasmGc: supportsWasmGc };
});
