/**
 * Types for bridge.js — the Wasm-only loader of the quran_tarteel web build.
 * quranTarteelBridge.ts wraps this transport; applications normally use
 * `createQuranTarteel()` from quranTarteelBridge.ts instead.
 */

export interface QuranTarteelRawApi {
  /** Engine identification, e.g. "quran_tarteel 2.1.0 @7d9e057 (quranlab_tajweedformer 4.2.2)". */
  readonly version: string;
  /** `true` only when the engine runs as WebAssembly. */
  readonly isWasm: boolean;
  /** Registers the single event sink; `json` is one EngineMessage (see quranTarteelBridge.ts). */
  setEventSink(fn: (json: string) => void): void;
  /** Sends one command. `argsJson` is a JSON object string or "". Resolves to `{"ok":true,"result":...}` or `{"ok":false,"error":{...}}`. */
  command(method: string, argsJson: string): Promise<string>;
  /** Replays a parity corpus. Both arguments are JSON strings; resolves to `{"ok":true,"result":"<jsonl>"}`. */
  runParity(corpusJson: string, wordsJson: string): Promise<string>;
  /** Resolves to `{"ok":true,"result":"<words_phonemes.json>"}`. */
  loadBundledWordsJson(): Promise<string>;
}

export interface LoadQuranTarteelOptions {
  /** Folder that holds the build files (flutter_bootstrap.js, main.dart.mjs, main.dart.wasm, ...). Default "/quran-tarteel/". */
  basePath?: string;
  /** How long to wait for the engine to start. Default 180000. */
  timeoutMs?: number;
}

/**
 * Loads the Wasm build and resolves to the raw transport. Rejects (never falls
 * back to JavaScript) when the browser cannot run WebAssembly GC, when the engine
 * fails to start, or when it did not come up as WebAssembly.
 */
export declare function loadQuranTarteel(options?: LoadQuranTarteelOptions): Promise<QuranTarteelRawApi>;

declare global {
  interface Window {
    loadQuranTarteel?: typeof loadQuranTarteel;
  }
}

export declare const supportsWasmGc: () => boolean;
