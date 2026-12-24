/**
 * modelManager.ts — Instant warm-singleton model manager.
 *
 * Faithful merge of TWO sources:
 *
 * 1) Natlu (`lib/main.dart` `_OrchestratorState` + `lib/ui/tracking_screen.dart`
 *    lifecycle) — the user-visible behaviour of the mic button:
 *    - `_init()`: the engine is NOT loaded at startup on the critical path;
 *      on Web it is warmed silently ONLY if the model is already cached
 *      (`isModelCached()`); if not cached, Natlu "strictly waits until the user
 *      taps Record to request bandwidth consent" (`DialogService.showModelDownload`).
 *    - `_scheduleEnginePrewarm()` (native): deferred background warm ~1.5s after
 *      the UI settles, guarded by `_prewarmEpoch` so it can be cancelled
 *      (`_cancelEnginePrewarm`) on backgrounding (`AppLifecycleState.paused`)
 *      and re-armed on resume (`resumed` → `_scheduleEnginePrewarm`).
 *    - `_ensureEngineReady()`: cancels any pending prewarm, returns instantly if
 *      `_engine.isInitialized`; else (web, not cached) asks consent, shows the
 *      FIRST-LOAD-ONLY download progress (`AppState.startModelDownload` /
 *      `modelDownloadNotifier`, ~72.7 MB in Natlu / 55.5 MB in the v4 web SDK),
 *      and NEVER shows a "preparing" screen on later presses.
 *    - `_toggleRecord()`: `_isToggling` lock against double-tap crashes;
 *      software mute while verse audio is playing (`if (isPlaying || !_isRecording)
 *      return;`); on stop → `resetBuffer()` + `finalize()`; on start →
 *      `clearHighlightsForwardFrom(surah, ayah)` + `startRecordingSession()`.
 *    - Ayah-boundary rule (verbatim Natlu comments in `_init`):
 *      DO NOT clear the audio frame buffer at ayah boundaries — clearing
 *      "discards up to 480ms of audio, causing the model to drop the first 2
 *      letters of the incoming ayah"; the correct reset path is the
 *      flush-before-reset at the boundary.
 *    - Lifecycle: `detached` → stop everything; `paused/inactive/hidden` →
 *      stop recording (tracking_screen.dart lines 107-145).
 *
 * 2) `@quran-lab/tajweedformer` v4 web SDK (docs/quickstart/web + docs/errors):
 *      const client  = await QuranLab.TajweedClient.create({ key }); // once
 *      const model   = await client.model();          // downloads once, then cached/offline
 *      const session = await model.listen({ endOnSilenceMs: 1500, heads });
 *      for await (const chunk of session.chunks) { decoded + per-chunk heads }
 *      const heads = await session.finish();         // WHOLE-TAKE heads for scoring
 *      model.session(); session.push(samples)         // your own audio (mono 16kHz f32)
 *      client.prefetch()                             // download without opening
 *
 * SDK invariants this manager enforces (docs/errors):
 *  - ONE TajweedClient per process → a second create() is `client_exists`.
 *    We keep a per-key singleton and reuse the first client, as the doc says:
 *    "Keep the first client and reuse it, or close it before making another."
 *  - ONE open Session per Model → a second listen() is `session_open`.
 *    "Finish or cancel the open session before starting the next take."
 *    We serialize takes and close dangling sessions (also on visibilitychange).
 *  - First model open of a visit passes an invisible bot check inside Quran
 *    Lab's frame (quickstart) — nothing to do, but it is why the first open
 *    may take a moment even when cached; we prewarm to hide it.
 */

import {
  CreateClientOptions,
  EngineStatus,
  TajweedClient,
  TajweedModel,
  TajweedSession,
  TajweedSessionOptions,
} from './types';
import {
  buildSessionOptions,
  DEFAULT_ENGINE_CONFIG,
  EngineConfig,
  resolveStreamingContext,
} from './config';

/* ──────────────────────────────────────────────────────────────────────────
 * Client factory resolution (npm import OR hosted script loader)
 * ────────────────────────────────────────────────────────────────────────── */

type ClientFactory = (opts: CreateClientOptions) => Promise<TajweedClient>;

let _clientFactory: ClientFactory | null = null;

/**
 * Resolve the client factory. Prefers the npm package
 * `@quran-lab/tajweedformer` (quickstart: `import { TajweedClient } from
 * '@quran-lab/tajweedformer'`); falls back to the global `QuranLab.TajweedClient`
 * that `https://web.quranlab.ai/4/loader.js` installs on the page (the path a
 * Capacitor app uses — per docs/quickstart/web "A page in an app's own web
 * view", the page must be served over https for the frame to start).
 */
async function resolveClientFactory(): Promise<ClientFactory> {
  if (_clientFactory) return _clientFactory;

  // 1) npm / bundler import — the documented npm surface.
  try {
    const mod = await import('@quran-lab/tajweedformer');
    const Ctor =
      (mod as any).TajweedClient?.create ?? (mod as any).QuranLab?.TajweedClient?.create;
    if (typeof Ctor === 'function') {
      _clientFactory = (opts: CreateClientOptions) => Ctor(opts) as Promise<TajweedClient>;
      return _clientFactory;
    }
  } catch {
    /* not installed as a module — fall through to the global */
  }

  // 2) hosted loader script (web / Capacitor-embedded https page)
  const g = (globalThis as any).QuranLab?.TajweedClient?.create;
  if (typeof g === 'function') {
    _clientFactory = (opts: CreateClientOptions) => g(opts) as Promise<TajweedClient>;
    return _clientFactory;
  }

  throw new Error(
    '[modelManager] Could not resolve @quran-lab/tajweedformer. ' +
      'Install it (`npm install @quran-lab/tajweedformer@4.1.2`) or load ' +
      'https://web.quranlab.ai/4/loader.js on the page (docs/quickstart/web).',
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * Options
 * ────────────────────────────────────────────────────────────────────────── */

export interface ModelManagerOptions {
  /** your WEB key `qlk_v1_…` (origin-locked; http://localhost needs a dev key) */
  key: string;
  config?: Partial<EngineConfig>;
  /** called on every status transition (init / download / warm / ready / error) */
  onStatus?: (s: EngineStatus, detail?: string) => void;
  /** first-load only: download progress 0..1 (Natlu ModelDownloadProgress) */
  onModelProgress?: (fraction: number, loadedBytes: number, totalBytes: number) => void;
  /**
   * Web first-run bandwidth consent (Natlu `DialogService.showModelDownload`):
   * return true to download the ~55.5 MB model, false to abort the take.
   * If omitted, the download proceeds without asking.
   */
  requestDownloadConsent?: () => Promise<boolean>;
  /**
   * Is the model already in this browser's storage? If provided and it
   * resolves true, prewarm runs silently on page load — exactly Natlu's web
   * branch: "warm up silently ONLY if the model is already cached".
   */
  isModelCached?: () => Promise<boolean>;
  /**
   * Prewarm policy:
   *  'auto'   → (default) warm at start() when cached or when consent is given
   *  'always' → warm unconditionally on start()
   *  'manual' → never warm until getModel()/startTake() is called
   */
  prewarmPolicy?: 'auto' | 'always' | 'manual';
  /** Natlu's deferred-prewarm delay after the UI settles (default 1500ms) */
  prewarmDelayMs?: number;
}

/* ──────────────────────────────────────────────────────────────────────────
 * TajweedModelManager
 * ────────────────────────────────────────────────────────────────────────── */

export class TajweedModelManager {
  private static _instance: TajweedModelManager | null = null;

  private readonly key: string;
  private readonly config: EngineConfig;
  private onStatus?: (s: EngineStatus, detail?: string) => void;
  private onModelProgress?: (f: number, l: number, t: number) => void;
  private requestDownloadConsent?: () => Promise<boolean>;
  private isModelCachedFn?: () => Promise<boolean>;
  private readonly prewarmPolicy: 'auto' | 'always' | 'manual';
  private readonly prewarmDelayMs: number;

  private _client: TajweedClient | null = null;
  private _model: TajweedModel | null = null;
  private _warmPromise: Promise<TajweedModel> | null = null;
  private _firstLoadDone = false;
  private _diagnoseContext?: string;
  private _activeSession: TajweedSession | null = null;
  private _status: EngineStatus = 'idle';

  // Natlu parity: _isToggling lock (prevents double-tap crashes),
  // _prewarmEpoch + _enginePrewarmTimer (cancellable deferred prewarm).
  private _isToggling = false;
  private _prewarmEpoch = 0;
  private _prewarmTimer: ReturnType<typeof setTimeout> | null = null;
  private _backgrounded = false;

  private constructor(opts: ModelManagerOptions) {
    this.key = opts.key;
    this.config = { ...DEFAULT_ENGINE_CONFIG, ...(opts.config ?? {}) };
    this.onStatus = opts.onStatus;
    this.onModelProgress = opts.onModelProgress;
    this.requestDownloadConsent = opts.requestDownloadConsent;
    this.isModelCachedFn = opts.isModelCached;
    this.prewarmPolicy = opts.prewarmPolicy ?? 'auto';
    this.prewarmDelayMs = opts.prewarmDelayMs ?? 1500; // Natlu: 1500ms
  }

  /** Singleton accessor (per key). A second, different key is `client_exists`. */
  static instance(opts: ModelManagerOptions): TajweedModelManager {
    if (TajweedModelManager._instance && TajweedModelManager._instance.key === opts.key) {
      const inst = TajweedModelManager._instance;
      if (opts.config) Object.assign(inst.config, opts.config);
      if (opts.onStatus) inst.onStatus = opts.onStatus;
      if (opts.onModelProgress) inst.onModelProgress = opts.onModelProgress;
      if (opts.requestDownloadConsent) inst.requestDownloadConsent = opts.requestDownloadConsent;
      if (opts.isModelCached) inst.isModelCachedFn = opts.isModelCached;
      return inst;
    }
    if (TajweedModelManager._instance) {
      // docs/errors#client_exists: "This process already has a TajweedClient.
      // Keep the first client and reuse it, or close it before making another."
      throw makeEngineError(
        'client_exists',
        'This process already has a TajweedClient (another key).',
        'Keep the first client and reuse it, or close it before making another.',
      );
    }
    TajweedModelManager._instance = new TajweedModelManager(opts);
    return TajweedModelManager._instance;
  }

  get status(): EngineStatus {
    return this._status;
  }
  get engineConfig(): EngineConfig {
    return this.config;
  }
  get model(): TajweedModel | null {
    return this._model;
  }
  get activeSession(): TajweedSession | null {
    return this._activeSession;
  }
  /** the context from the client's diagnosis (docs/engine: read it right before the take) */
  get diagnosedContext(): string | undefined {
    return this._diagnoseContext;
  }
  get isInitialized(): boolean {
    return this._model != null;
  }
  /** Natlu parity: true while the first model download is running. */
  get isFirstLoadInProgress(): boolean {
    return this._status === 'downloading' || this._status === 'warming';
  }

  private setStatus(s: EngineStatus, detail?: string) {
    this._status = s;
    this.onStatus?.(s, detail);
  }

  /* ── Deferred background prewarm (Natlu _scheduleEnginePrewarm) ─────────── */

  /**
   * Arm the silent background warm. Natlu waits for the UI to settle, then
   * warms ~1500ms later; the epoch guard cancels stale arms. On web Natlu
   * warms silently ONLY when the model is already cached — otherwise the first
   * tap asks for bandwidth consent (see `ensureEngineReady`).
   */
  schedulePrewarm(): void {
    if (this.prewarmPolicy === 'manual') return;
    if (this._model || this._backgrounded) return;
    const epoch = ++this._prewarmEpoch;
    if (this._prewarmTimer != null) {
      clearTimeout(this._prewarmTimer);
      this._prewarmTimer = null;
    }
    this._prewarmTimer = setTimeout(() => {
      this._prewarmTimer = null;
      if (this._backgrounded || this._model || epoch !== this._prewarmEpoch) return;
      if (this.prewarmPolicy === 'always') {
        this.prewarm().catch(() => {});
        return;
      }
      // 'auto' — Natlu's web branch: warm silently only if already cached.
      const cached = this.isModelCachedFn?.();
      if (!cached) {
        // No cache probe provided → warm anyway (warm-singleton requirement).
        this.prewarm().catch(() => {});
        return;
      }
      cached
        .then((isCached) => {
          if (isCached && !this._backgrounded && !this._model && epoch === this._prewarmEpoch) {
            this.prewarm().catch(() => {});
          }
        })
        .catch(() => {});
    }, this.prewarmDelayMs);
  }

  /** Natlu `_cancelEnginePrewarm`: bump the epoch + kill the pending timer. */
  cancelPrewarm(): void {
    this._prewarmEpoch++;
    if (this._prewarmTimer != null) {
      clearTimeout(this._prewarmTimer);
      this._prewarmTimer = null;
    }
  }

  /**
   * Background pre-warm: create the client and open the model ONCE. Called on
   * page load (via schedulePrewarm), before any mic press. Idempotent and
   * concurrency-safe (single _warmPromise). The model downloads once (55.5 MB,
   * docs/concepts) and afterwards opens from the browser's storage, offline too.
   */
  prewarm(): Promise<TajweedModel> {
    if (!this._warmPromise) {
      this._warmPromise = this._doWarm();
    }
    return this._warmPromise;
  }

  private async _doWarm(): Promise<TajweedModel> {
    if (this._model) return this._model;
    try {
      this.setStatus('initializing');
      const factory = await resolveClientFactory();

      // First load shows the download phase (the only time a progress UI is
      // shown — Natlu mic_bar shows % + MB only while isLoadingEngine).
      if (!this._firstLoadDone) this.setStatus('downloading');

      const client = await factory({ key: this.key });

      // Best-effort reference prefetch in the background (docs/feedback:
      // "It is not part of the first download; fetch it once.").
      // We do NOT block the model open on it.
      this.setStatus('warming');
      const model = await client.model();

      // docs/engine "What the engine reads": read the `context` of the client's
      // diagnosis right before the take, since a new config can change it.
      try {
        const diag = (await client.diagnose?.()) as any;
        this._diagnoseContext = diag?.context ?? diag?.model?.context;
      } catch {
        /* diagnose is best-effort */
      }

      this._client = client;
      this._model = model;
      this._firstLoadDone = true;
      this._emitProgress(1, 0, 0);
      this.setStatus('ready');
      // Warm the reference in the background — first units() call needs it.
      model.reference?.fetch().catch(() => {});
      return model;
    } catch (err) {
      this._warmPromise = null; // allow a retry (docs: call model() again)
      this.setStatus('error', errorMessage(err));
      throw augmentSessionError(err);
    }
  }

  /**
   * Natlu `_ensureEngineReady()`: cancel pending prewarm; instant true when
   * already initialized; on web-first-run ask bandwidth consent; run the first
   * (and only) download with progress. NEVER a "preparing" screen afterwards.
   */
  async ensureEngineReady(): Promise<boolean> {
    this.cancelPrewarm();
    if (this._model) return true;

    // Web first run: ask consent when the model is not cached yet.
    if (!this._firstLoadDone && this.requestDownloadConsent) {
      let cached = false;
      try {
        cached = (await this.isModelCachedFn?.()) ?? false;
      } catch {
        cached = false;
      }
      if (!cached) {
        const proceed = await this.requestDownloadConsent();
        if (!proceed) return false;
      }
    }

    if (!this._model) {
      if (!this._firstLoadDone) this.setStatus('downloading');
      try {
        await this.prewarm();
        return this._model != null;
      } catch {
        return false;
      }
    }
    return true;
  }

  /** Prefetch the model without opening it (docs/errors: "call prefetch() at
   *  app start so later starts work offline"). */
  async prefetch(): Promise<void> {
    if (this._client?.prefetch) {
      await this._client.prefetch();
      return;
    }
    const factory = await resolveClientFactory();
    const client = await factory({ key: this.key });
    this._client = this._client ?? client;
    await client.prefetch?.();
  }

  private _emitProgress(fraction: number, loaded: number, total: number) {
    if (this._firstLoadDone && fraction < 1) return; // only the first load
    this.onModelProgress?.(fraction, loaded, total);
  }

  /** Returns the warmed model, awaiting warm if needed. 0ms when already warm. */
  async getModel(): Promise<TajweedModel> {
    if (this._model) return this._model;
    return this.prewarm();
  }

  /* ── Takes (Natlu _toggleRecord + startRecordingSession + SDK session rules) ─ */

  /**
   * Begin a listening take. Serialized with the `_isToggling` lock (Natlu:
   * "Prevents double-tap hardware crashes") and with the SDK's one-open-session
   * rule (docs/errors#session_open: "Finish or cancel the open session before
   * starting the next take"). The model is already warm, so the mic opens with
   * no "preparing" screen (0ms perceived delay).
   *
   * NOTE on ayah boundaries (verbatim Natlu rule, main.dart _init):
   * DO NOT clear the frame buffer at ayah boundaries — that "discards up to
   * 480ms of audio, causing the model to drop the first 2 letters of the
   * incoming ayah." The session simply keeps streaming; the alignment engine
   * switches ayah underneath the same take.
   */
  async startTake(overrides?: Partial<TajweedSessionOptions>): Promise<TajweedSession> {
    if (this._isToggling) {
      throw makeEngineError('busy', 'A take toggle is already in progress.', 'Wait for the previous toggle to finish.');
    }
    this._isToggling = true;
    try {
      // Natlu: ensure engine ready (first-run consent/download), then go.
      const ready = await this.ensureEngineReady();
      if (!ready || !this._model) {
        throw makeEngineError(
          'needs_connection',
          'The model is not on this device yet.',
          'Connect once so the model can be downloaded; call prefetch() at app start so later starts work offline.',
        );
      }
      const model = this._model;

      // Close any dangling session to avoid session_open.
      if (this._activeSession && !(this._activeSession as any).closed) {
        try {
          await this.endTake(this._activeSession);
        } catch {
          /* ignore */
        }
      }

      // The take runs on the context the model actually has (invalid_argument
      // guards unknown contexts — docs/concepts: read the list from the model).
      const opts = buildSessionOptions(this.config, {
        context: resolveStreamingContext(model, overrides?.context ?? this.config.streamingContext),
        ...overrides,
      });
      try {
        const session = await model.listen(opts);
        this._activeSession = session;
        this.setStatus('listening');
        return session;
      } catch (err) {
        throw augmentSessionError(err);
      }
    } finally {
      this._isToggling = false;
    }
  }

  /**
   * Begin a push-your-own-audio session (docs/quickstart/web: "Your own audio.
   * `model.session()` and `session.push(samples)` replace `listen()`").
   * Use this when your app captures PCM itself (e.g. the Natlu
   * AppAudioProcessor pipeline: 16kHz mono Float32).
   */
  async startPushSession(overrides?: Partial<TajweedSessionOptions>): Promise<TajweedSession> {
    const model = await this.getModel();
    if (typeof model.session !== 'function') {
      throw makeEngineError('invalid_argument', 'This build has no model.session().', 'Upgrade the SDK.');
    }
    if (this._activeSession && !(this._activeSession as any).closed) {
      try {
        await this.endTake(this._activeSession);
      } catch {
        /* ignore */
      }
    }
    const opts = buildSessionOptions(this.config, {
      context: resolveStreamingContext(model, overrides?.context ?? this.config.streamingContext),
      ...overrides,
    });
    const session = model.session(opts);
    this._activeSession = session;
    this.setStatus('listening');
    return session;
  }

  /** Natlu software-mute rule (main.dart _startAudioRecordingStream): drop mic
   *  frames while verse audio is playing so the model never hears the speaker. */
  shouldAcceptAudio(isVerseAudioPlaying: boolean, isRecording: boolean): boolean {
    if (isVerseAudioPlaying || !isRecording) return false;
    return true;
  }

  /**
   * End the current take and collect its heads for scoring.
   * docs/engine: heads come from `session.finish()` over the WHOLE take —
   * "Never the heads of single chunks while the take runs: the thresholds were
   * fitted on whole takes, and a chunk read alone gives other numbers."
   */
  async endTake(session: TajweedSession): Promise<any> {
    try {
      const heads = await session.finish();
      if (this._activeSession === session) {
        this._activeSession = null;
        if (this._status === 'listening') this.setStatus('ready');
      }
      return heads;
    } catch (err) {
      if (this._activeSession === session) this._activeSession = null;
      throw err;
    }
  }

  /** Cancel the active take without scoring (docs/errors#cancelled is fine). */
  async cancelTake(): Promise<void> {
    const s = this._activeSession;
    if (!s) return;
    this._activeSession = null;
    try {
      if (typeof s.cancel === 'function') await s.cancel();
      else await s.finish();
    } catch {
      /* cancelled / session_closed — nothing to fix */
    }
    if (this._status === 'listening') this.setStatus('ready');
  }

  /**
   * Wire `visibilitychange` (and Natlu's AppLifecycleState transitions):
   *  hidden  → cancel the deferred prewarm (Natlu `_cancelEnginePrewarm` on
   *            `paused`), end/cancel the active take so the mic is released
   *            and no `session_open` is left behind.
   *  visible → Natlu re-arms the prewarm on `resumed` (`_scheduleEnginePrewarm`)
   *            and status returns from 'paused' to 'ready'.
   * This prevents `session_open` (stale open Session) and `client_exists`
   * (a re-created client) when the user returns.
   */
  bindVisibility(): () => void {
    const handler = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        this._backgrounded = true;
        this.cancelPrewarm(); // Natlu: paused → _cancelEnginePrewarm()
        if (this._activeSession && !(this._activeSession as any).closed) {
          // A hidden page must release the mic + session (Natlu tracking_screen:
          // paused/inactive/hidden → stop recording).
          this.cancelTake().catch(() => {});
        }
        if (this._status === 'listening') this.setStatus('paused');
      } else {
        this._backgrounded = false;
        if (this._status === 'paused') this.setStatus('ready');
        // Natlu: resumed → if (!_engine.isInitialized) _scheduleEnginePrewarm();
        if (!this._model) this.schedulePrewarm();
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handler);
    }
    return () => {
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', handler);
      }
    };
  }

  /** Tear down the singleton (used on logout / key rotation). */
  async dispose(): Promise<void> {
    this.cancelPrewarm();
    if (this._activeSession && !(this._activeSession as any).closed) {
      try {
        await this.cancelTake();
      } catch {
        /* ignore */
      }
    }
    try {
      await this._client?.removeModels?.();
    } catch {
      /* ignore */
    }
    TajweedModelManager._instance = null;
    this._warmPromise = null;
    this._model = null;
    this._client = null;
    this._firstLoadDone = false;
    this._diagnoseContext = undefined;
    this.setStatus('idle');
  }
}

/* ──────────────────────────────────────────────────────────────────────────
 * Error handling — the SDK's stable codes (docs/errors, 26 codes, verbatim).
 * Each SDK error already carries a message + one-sentence fix + docs link;
 * augmentSessionError re-surfaces them and adds local hints.
 * ────────────────────────────────────────────────────────────────────────── */

export interface EngineError extends Error {
  code: string;
  fix?: string;
  docs?: string;
  cause?: unknown;
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as any).message);
  }
  return String(err);
}

function makeEngineError(code: string, message: string, fix?: string, cause?: unknown): EngineError {
  const e: any = new Error(message);
  e.code = code;
  e.fix = fix;
  e.docs = `https://sdk.quranlab.ai/docs/errors#${code}`;
  e.cause = cause;
  return e as EngineError;
}

const ERROR_FIXES: Record<string, string> = {
  invalid_argument:
    'Pass a value the API accepts: a context or head name the model lists, a sample rate the SDK can resample, a surah from 1 to 114 with ayahs inside it.',
  invalid_key: 'Copy the key for this app and platform again from sdk.quranlab.ai; a revoked key has to be replaced.',
  sdk_too_old: 'Upgrade the TajweedFormer SDK to the version the message names.',
  server_rejected: 'Check in sdk.quranlab.ai that the key belongs to this app id and platform and that the app is not blocked.',
  client_exists: 'Keep the first client and reuse it, or close it before making another.',
  model_unavailable: 'Nothing to change in the app: call model() again later, and check client.diagnose() and sdk.quranlab.ai.',
  needs_connection: 'Connect once so the model can be downloaded; call prefetch() at app start so later starts work offline.',
  download_failed: 'Call model() or prefetch() again when the network is back; the download resumes where it stopped.',
  storage_full: 'Free that much space on the device, or call removeModels().',
  storage_failed: 'Give the client a storage folder the app can write to, and make sure only one process uses it.',
  model_missing: 'Let client.model() download the model.',
  model_invalid: 'Call removeModels() and then model() to download the model again.',
  signature_invalid: 'Use only model files from cdn.quranlab.ai; call removeModels() and then model().',
  checksum_mismatch: 'Call removeModels() and then model() to download the model again.',
  model_incompatible: 'Upgrade the SDK to the version the message names.',
  runtime_unsupported: 'Run the app where the SDK is supported.',
  reference_missing: 'Call model.reference.fetch() once, with a connection, before asking for units.',
  session_open: 'Finish or cancel the open session before starting the next take.',
  session_closed: 'Start a new session with model.listen() or model.session() for the next take.',
  cancelled: 'Nothing to fix: start a new session for the next take.',
  engine_failed: 'Call client.diagnose() and send the report to Quran Lab; a new session on the same model can be tried.',
  microphone_denied: 'Explain why the app listens and send the learner to the system settings.',
  microphone_unavailable: 'Check that the device has an input and no other app holds it, then call listen() again.',
  interrupted: 'Start a new session when the app has the audio again; what was heard so far is in the last chunk.',
  sharing_unavailable: 'Check client.sharing.isAvailable before showing sharing settings.',
};

export function augmentSessionError(err: unknown): EngineError {
  const e = err as any;
  const code: string = e?.code ?? 'unknown';
  const out = makeEngineError(
    code,
    e?.message ?? errorMessage(err),
    e?.fix ?? ERROR_FIXES[code],
    e?.cause ?? err,
  );
  return out;
}

export default TajweedModelManager;
