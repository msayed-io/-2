/**
 * Application-side service around the official `quran_tarteel` engine (Wasm build).
 *
 * The engine files under `public/quran-tarteel/` and the typed bridge next to this file are
 * used exactly as shipped in sakina-quran-tarteel-bundle (Zero-Diff). Nothing here changes
 * the engine: this module only (1) boots it once as a warm singleton, (2) fans its single
 * event sink out to the UI, (3) passes the QuranLab key at run time, and (4) enforces the
 * application-level rules from the integration guides (one take at a time; clipped voice
 * search input on the web; no audio while listening).
 */
// Must run before bridge.js is used: gives the package loader's free `root` the window (see file).
import './engineHostShim';
import './bridge.js';
import {
  createQuranTarteel,
  QuranTarteelError,
  type EngineMessage,
  type EngineStatus,
  type ModelInfo,
  type QuranTarteelEngineTs,
  type QuranWordKey,
  type SearchOptions,
  type TrackerConfigJson,
  type VoiceSearchResult,
} from './quranTarteelBridge';
import { clipVoiceSearchText, type VoiceSearchRequest } from './voiceSearch';
import { resolveTakeAfterStartFailure } from './takeGuard';

/** Folder that holds the Wasm build (flutter_bootstrap.js, main.dart.mjs, main.dart.wasm, assets/, canvaskit/). */
export const ENGINE_BASE_PATH = '/quran-tarteel/';
/** How long to wait for the Wasm engine to start (default of the shipped loader: 180 s). */
export const ENGINE_BOOT_TIMEOUT_MS = 180_000;

/** Search options exactly as given in INTEGRATION_WEB.md §3. */
export const ENGINE_SEARCH_OPTIONS: SearchOptions = {
  ignorePrefixes: [
    'ءaعuuذuبiلaaهiمiنaشaيطaaنiرaجiiم',
    'بiسمiلaaهiرaحمaaنiرaحiiم',
  ],
  useAdaptiveErrorRatio: true,
  allowSuffixFallback: true,
};

/** The QuranLab web key, read from the build-time environment. It is never written into any file. */
export const QURANLAB_KEY: string | null =
  ((import.meta as ImportMeta).env?.VITE_QURANLAB_KEY as string | undefined)?.trim() || null;

export type EngineMessageListener = (message: EngineMessage) => void;

const listeners = new Set<EngineMessageListener>();
let engine: QuranTarteelEngineTs | null = null;
let bootPromise: Promise<QuranTarteelEngineTs> | null = null;
let wordCounts: Map<string, number> | null = null;
let modelInfo: ModelInfo | null = null;

/**
 * Runtime prerequisite of the Wasm build that is checked before booting so the UI can say why
 * the engine cannot run: the build uses Flutter's skwasm renderer, which needs a WebGL context
 * (without one the Flutter loader finds no compatible build and the loader would only time out).
 * WebAssembly GC support is checked by the package loader itself.
 */
export function engineRuntimeSupport(): { ok: boolean; reason: 'webgl' | null } {
  try {
    const canvas = document.createElement('canvas');
    const webgl = canvas.getContext('webgl2') !== null || canvas.getContext('webgl') !== null;
    if (!webgl) return { ok: false, reason: 'webgl' };
  } catch {
    return { ok: false, reason: 'webgl' };
  }
  return { ok: true, reason: null };
}

/** Receives every message the engine emits. Returns an unsubscribe function. */
export function subscribeEngineMessages(listener: EngineMessageListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function broadcast(message: EngineMessage): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(message);
    } catch (err) {
      // A listener must never break the engine's event sink.
      console.warn('[quran_tarteel] listener failed', err);
    }
  }
}

async function bootEngine(): Promise<QuranTarteelEngineTs> {
  const created = await createQuranTarteel({ basePath: ENGINE_BASE_PATH, timeoutMs: ENGINE_BOOT_TIMEOUT_MS });
  created.setEventSink(broadcast);
  // Loads words_phonemes.json (6,236 ayahs) and starts the scorer; `search` preloads the index.
  await created.init({ isTajweed: true, search: ENGINE_SEARCH_OPTIONS });
  const counts = await created.getWordCounts();
  wordCounts = new Map(counts.map((c) => [`${c.surah}:${c.ayah}`, c.wordCount]));
  engine = created;
  return created;
}

/**
 * The warm singleton. Boots the Wasm engine on first call (loads the repository and starts
 * the scorer; no key or model needed) and resolves immediately afterwards.
 */
export function getEngine(): Promise<QuranTarteelEngineTs> {
  if (engine) return Promise.resolve(engine);
  if (!bootPromise) {
    bootPromise = bootEngine().catch((err) => {
      bootPromise = null; // allow retryInit()
      throw err;
    });
  }
  return bootPromise;
}

/** `true` once the Wasm engine is booted (repository loaded, scorer running). */
export function isEngineBooted(): boolean {
  return engine !== null;
}

/** Word count of an ayah as the engine counts it (1-based engine word numbers). */
export function engineWordCount(surah: number, ayah: number): number | null {
  return wordCounts?.get(`${surah}:${ayah}`) ?? null;
}

/** The engine's word counts of all 6,236 ayahs, keyed `"surah:ayah"` (after boot). */
export function getEngineWordCounts(): ReadonlyMap<string, number> | null {
  return wordCounts;
}

export class MissingQuranLabKeyError extends Error {
  constructor() {
    super('VITE_QURANLAB_KEY is not set');
    this.name = 'MissingQuranLabKeyError';
  }
}

/**
 * `TajweedClient.create(key)` + model download (~56 MB, first visit only). Progress arrives
 * as `modelProgress` messages. Safe to call repeatedly: each step runs only when needed.
 */
export async function prepareSdk(): Promise<ModelInfo> {
  if (!QURANLAB_KEY) throw new MissingQuranLabKeyError();
  const e = await getEngine();
  const status = await e.status();
  if (!status.sdkReady) {
    await e.sdkInit({ key: QURANLAB_KEY });
  }
  if (status.modelLoaded && modelInfo) return modelInfo;
  modelInfo = await e.loadModel();
  return modelInfo;
}

export async function engineStatus(): Promise<EngineStatus> {
  const e = await getEngine();
  return e.status();
}

export interface ListenStartArgs {
  /** Start tracking at this word (engine numbers, starting at 1). */
  from?: QuranWordKey;
  /** End the take automatically after this much silence (ms). */
  endOnSilenceMs?: number;
}

/**
 * Opens a microphone take. Exactly one take may be open; the live voice-search take of the
 * engine is refused on the web because it cannot be clipped (see voiceSearch.ts).
 */
export async function startListening(args: ListenStartArgs = {}): Promise<EngineStatus> {
  const e = await getEngine();
  const status = await e.status();
  if (status.listening) {
    throw new QuranTarteelError({ source: 'bridge', code: 'alreadyListening', message: 'Stop the open take first' });
  }
  try {
    return await e.startListen({ from: args.from, endOnSilenceMs: args.endOnSilenceMs });
  } catch (err) {
    // Known defect of the shipped bridge core (takeGuard.ts): `startListen` rejects after the
    // microphone session opened. The engine's own status — not the rejected promise — decides
    // whether the take is live; any other failure is rethrown unchanged.
    const after = await e.status().catch(() => null);
    if (!resolveTakeAfterStartFailure(err, after).open) throw err;
    return after as EngineStatus;
  }
}

/** Ends the open take and feeds its final result to the scorer. Never calls `resetBuffer`. */
export async function stopListening(): Promise<EngineStatus> {
  const e = await getEngine();
  return e.stopListen();
}

/** Chooses the tracked range (engine numbers, starting at 1). */
export async function setTargetRange(start: QuranWordKey, end: QuranWordKey): Promise<void> {
  const e = await getEngine();
  await e.setTargetRange(start, end);
}

export async function updateEngineConfig(config: TrackerConfigJson): Promise<void> {
  const e = await getEngine();
  await e.updateConfig(config);
}

/** `scorer.setTajweedMode(on)`: tajweed rules on or off for the running scorer. */
export async function setEngineTajweedMode(on: boolean): Promise<void> {
  const e = await getEngine();
  await e.setTajweedMode(on);
}

/** `scorer.setTargetWord(key)` with engine numbers starting at 1 (key `word`), as Natlu's `setTarget`. */
export async function setTargetWord(key: QuranWordKey): Promise<void> {
  const e = await getEngine();
  await e.setTargetWord(key);
}

/** `scorer.resetBuffer()`: only when the reciter chooses another place mid-take (never on stop). */
export async function resetScorerBuffer(): Promise<void> {
  const e = await getEngine();
  await e.resetBuffer();
}

/**
 * Application-driven voice search with a clipped query. `final` selects the engine's
 * `searchStop` (last search of a take, may require a unique match) or `searchProcess`.
 */
export async function searchByVoice(request: VoiceSearchRequest, final: boolean): Promise<VoiceSearchResult | null> {
  const e = await getEngine();
  const text = clipVoiceSearchText(request.text);
  if (!text) return null;
  const options = {
    errorRatio: request.errorRatio,
    minLength: request.minLength,
    maxCandidates: request.maxCandidates,
    ayahFilter: request.ayahFilter,
    requireUnique: request.requireUnique,
  };
  if (!final) {
    await e.searchStart();
    return e.searchProcess(text, options);
  }
  const result = await e.searchStop(text, options);
  await e.searchClear();
  return result;
}

/** Releases the engine (ends any open take first). Used by tests and on explicit teardown. */
export async function disposeEngine(): Promise<void> {
  if (!engine) return;
  const current = engine;
  engine = null;
  bootPromise = null;
  wordCounts = null;
  modelInfo = null;
  await current.dispose();
}

export function isQuranTarteelError(err: unknown): err is QuranTarteelError {
  return err instanceof QuranTarteelError;
}

export type { EngineMessage, EngineStatus, ModelInfo, QuranTarteelEngineTs, QuranWordKey, TrackerConfigJson, VoiceSearchResult };
