/**
 * QuranTrackingEngine.ts — The facade that wires everything together.
 *
 * This is the single class the web app / Capacitor app talks to. It composes:
 *
 *   TajweedModelManager (modelManager.ts)  — warm singleton + instant mic
 *   AlignmentEngine     (alignmentEngine.ts) — strict lip-sync capsule
 *   ReanchorEngine      (reanchorEngine.ts)  — hesitation/correction/re-anchor
 *   TajweedEvaluator    (tajweedEvaluator.ts) — calibration-bound tajweed check
 *   HighlightStore      (highlightStore.ts)  — Natlu's verdict store
 *
 * Mic-button flow (Natlu `_toggleRecord` + the brief's instant-start rule):
 *   1. Page load:      engine.init() → background prewarm (progress UI first run only)
 *   2. Mic press:      engine.startRecitation(surah, ayah) → model.listen() at
 *                      once (0ms when warm; no "preparing" screen after first load)
 *   3. While reciting: session.chunks → alignment (strict lip-sync) → events:
 *                      onWordChange / onWordProgress / onAyahComplete
 *   4. Mic press off / silence: session.finish() → whole-take heads →
 *                      tajweed evaluator (calibration-bound) → per-word
 *                      verdicts into HighlightStore → onWordEvaluated +
 *                      onAyahComplete for the UI's colours.
 *
 * NOTE on "onWordEvaluated": the v4 docs are explicit — "After the take.
 * Flags come from the whole take, once it has ended. While the learner recites,
 * show what was heard." So verdict events fire when a take finishes (per ayah);
 * live progress is carried by onWordChange/onWordProgress. This is what keeps
 * false positives at the calibrated 0.5% target — judging single chunks would
 * violate "the thresholds were fitted on whole takes".
 */

import {
  AyahPhoneticJoin,
  DecodedLayer,
  EngineStatus,
  ReciterError,
  ReferenceUnits,
  TajweedChunk,
  TajweedHeads,
  TajweedSession,
  TrackingEngineEvents,
  WordEvaluation,
  WordProgress,
  WordStatus,
} from './types';
import {
  DEFAULT_ENGINE_CONFIG,
  EngineConfig,
  hydrateReciterError,
} from './config';
import { TajweedModelManager, ModelManagerOptions } from './modelManager';
import { AlignmentEngine } from './alignmentEngine';
import { ReanchorEngine } from './reanchorEngine';
import { TajweedEvaluator, TakeEvaluation } from './tajweedEvaluator';
import { HighlightStore } from './highlightStore';

export interface QuranTrackingEngineOptions extends TrackingEngineEvents {
  /** your WEB key (qlk_v1_…) */
  key: string;
  config?: Partial<EngineConfig>;
  /** first-load-only download progress 0..1 */
  onModelProgress?: (fraction: number, loadedBytes: number, totalBytes: number) => void;
  /** status transitions for the mic button UI */
  onStatus?: (s: EngineStatus, detail?: string) => void;
  /** web first-run bandwidth consent (Natlu showModelDownload dialog) */
  requestDownloadConsent?: () => Promise<boolean>;
  /** model already in browser storage? (Natlu web prewarm branch) */
  isModelCached?: () => Promise<boolean>;
  /** build-time quran-tajweed-phonetics join provider (madd/geminate) */
  phoneticJoinProvider?: (surah: number, ayah: number) => AyahPhoneticJoin | null;
  /** Natlu verse.wordRules provider (rule hydration) */
  wordRulesProvider?: (
    surah: number,
    ayah: number,
    wordIndex: number,
  ) => { ruleId: number; nameAr: string; nameEn: string; goldenLen: number }[];
  /** riwaya guard — only 'hafs' is judged; default 'hafs' */
  riwaya?: string;
  /** optional external reference provider (defaults to model.reference.units) */
  referenceProvider?: (surah: number, ayah: number) => Promise<ReferenceUnits> | ReferenceUnits;
  /** debug hook for reanchor events */
  onReanchor?: (reason: string, fromWord: number, toWord: number) => void;
}

export class QuranTrackingEngine {
  readonly config: EngineConfig;
  readonly store: HighlightStore;
  readonly modelManager: TajweedModelManager;
  readonly alignment: AlignmentEngine;
  readonly reanchor: ReanchorEngine;

  private readonly opts: QuranTrackingEngineOptions;
  private _events: TrackingEngineEvents;
  private _evaluator: TajweedEvaluator | null = null;
  private _session: TajweedSession | null = null;
  private _consuming = false;
  private _recording = false;
  private _current: { surah: number; ayah: number } = { surah: 0, ayah: 0 };
  /** decoded text of the active take (what was heard, for the UI) */
  private _heardText = '';
  /** Natlu: software mute while verse audio plays (set by the app) */
  private _verseAudioPlaying = false;

  constructor(opts: QuranTrackingEngineOptions) {
    this.opts = opts;
    this.config = { ...DEFAULT_ENGINE_CONFIG, ...(opts.config ?? {}) };
    this._events = {
      onWordChange: opts.onWordChange,
      onWordProgress: opts.onWordProgress,
      onWordEvaluated: opts.onWordEvaluated,
      onAyahComplete: opts.onAyahComplete,
      onModelProgress: opts.onModelProgress,
      onStatus: opts.onStatus,
    };
    this.store = new HighlightStore();
    this.modelManager = TajweedModelManager.instance({
      key: opts.key,
      config: this.config,
      onStatus: (s) => this._events.onStatus?.(s),
      onModelProgress: opts.onModelProgress,
      requestDownloadConsent: opts.requestDownloadConsent,
      isModelCached: opts.isModelCached,
    } as ModelManagerOptions);
    const refProvider =
      opts.referenceProvider ??
      (async (surah: number, ayah: number) => {
        const model = await this.modelManager.getModel();
        if (model.reference) {
          return model.reference.units(surah, ayah);
        }
        // Engine doc "When the engine cannot run — No reference": "the units of
        // the ayah come from the same dataset join, which gives exactly the
        // units model.reference gives for this vocabulary" — so fall back to
        // the supplied join's units when the app built them in.
        const join = opts.phoneticJoinProvider?.(surah, ayah) as
          | (AyahPhoneticJoin & { units?: number[]; wordOfUnit?: number[]; words?: number })
          | null;
        if (join && Array.isArray(join.units)) {
          return {
            units: join.units,
            wordOfUnit: join.wordOfUnit ?? [],
            words: join.words ?? 0,
          } as ReferenceUnits;
        }
        throw new Error(
          'reference_missing: model.reference is null — provide phoneticJoinProvider with units.',
        );
      });
    this.alignment = new AlignmentEngine(this.config, refProvider);
    this.alignment.setHandlers({
      onWordChange: (s, a, w) => this._events.onWordChange?.(s, a, w),
      onWordProgress: (p) => this._events.onWordProgress?.(p),
      onAyahSettled: () => {
        // The ayah's words are all settled — the capsule completed the ayah.
        // (Tajweed verdicts still wait for finish(); the UI may advance here.)
      },
    });
    this.reanchor = new ReanchorEngine(this.config, this.alignment, {
      onAyahComplete: (surah, ayah) => this._events.onAyahComplete?.({ surah, ayah }),
      onReanchor: opts.onReanchor,
    });
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  /** Page-load hook: arm the background prewarm + visibility binding. */
  init(): () => void {
    this.modelManager.bindVisibility();
    this.modelManager.schedulePrewarm();
    return () => {
      this.modelManager.dispose().catch(() => {});
    };
  }

  get status(): EngineStatus {
    return this.modelManager.status;
  }
  get isRecording(): boolean {
    return this._recording;
  }
  get heardText(): string {
    return this._heardText;
  }
  /** Natlu parity: coordinate settled → views may follow the capsule. */
  get isCoordinateSettled(): boolean {
    return this.reanchor.isCoordinateSettled;
  }

  setEvents(events: Partial<TrackingEngineEvents>): void {
    Object.assign(this._events, events);
  }

  /** Natlu software mute: tell the engine when verse audio is playing. */
  setVerseAudioPlaying(playing: boolean): void {
    this._verseAudioPlaying = playing;
  }

  /** Natlu `setManualAyah`: choose the active ayah (opens the retarget window). */
  async setAyah(surah: number, ayah: number): Promise<void> {
    this._current = { surah, ayah };
    await this.reanchor.setTargetAyah(surah, ayah);
  }

  /* ── mic button ────────────────────────────────────────────────────────── */

  /**
   * Natlu `_toggleRecord` start-branch, verbatim semantics:
   *  - clear THIS ayah's highlights forward (previous ayahs preserved),
   *  - warm model is ALREADY ready → listen() opens instantly (no preparing
   *    screen after the first load; first load shows download progress only),
   *  - the take streams chunks into the strict lip-sync alignment engine.
   */
  async startRecitation(surah?: number, ayah?: number): Promise<void> {
    if (this._recording) return;
    if (surah != null && ayah != null) {
      this._current = { surah, ayah };
    }
    if (this._current.surah < 1 || this._current.ayah < 1) {
      throw new Error('invalid_argument: call startRecitation(surah, ayah) first.');
    }

    // Natlu's order (main.dart _toggleRecord): mic permission → ensure engine
    // ready → ONLY THEN touch the highlights. If the user declines the first-
    // run download, nothing has been cleared.
    const ready = await this.modelManager.ensureEngineReady();
    if (!ready) {
      throw new Error('needs_connection: model not ready and download was declined or failed.');
    }
    const model = this.modelManager.model!;

    // Natlu: "Only clear highlighting when the reciter presses the record
    // button: the current verse and any verse coming after it clears… verses
    // before are strictly preserved."
    this.store.clearSurahFromAyah(this._current.surah, this._current.ayah);

    // Build the evaluator bound to THIS model's calibration (never copied numbers).
    this._evaluator = new TajweedEvaluator({
      model,
      config: this.config,
      diagnoseContext: this.modelManager.diagnosedContext,
      phoneticJoinProvider: this.opts.phoneticJoinProvider,
      wordRulesProvider: this.opts.wordRulesProvider,
      riwaya: this.opts.riwaya,
      isRetargeting: () => this.reanchor.isRetargeting,
    });

    // Load the ayah's expected units BEFORE listening (mushaf-exact matching).
    await this.reanchor.setTargetAyah(this._current.surah, this._current.ayah);
    this.alignment.startNewTake();

    // Open the take — instant when warm (0ms perceived).
    this._heardText = '';
    this._session = await this.modelManager.startTake();
    this._recording = true;
    this._consumeChunks(this._session).catch(() => {});
  }

  /**
   * Natlu `_toggleRecord` stop-branch: finish the take, run the calibrated
   * check on the WHOLE-TAKE heads, deliver per-word verdicts.
   */
  async stopRecitation(): Promise<TakeEvaluation | null> {
    if (!this._session || !this._recording) return null;
    this._recording = false;
    const session = this._session;
    this._session = null;
    this._consuming = false;

    let heads: TajweedHeads;
    try {
      heads = await this.modelManager.endTake(session);
    } catch {
      return null;
    }
    if (!this._evaluator) return null;

    const { surah, ayah } = this._current;
    let evaluation: TakeEvaluation;
    try {
      evaluation = await this._evaluator.evaluate(surah, ayah, heads);
    } catch {
      return null;
    }
    this._applyEvaluation(evaluation);
    return evaluation;
  }

  /** Cancel the take without judging (e.g. the user navigated away). */
  async cancelRecitation(): Promise<void> {
    this._recording = false;
    this._consuming = false;
    this._session = null;
    await this.modelManager.cancelTake();
  }

  /* ── chunk consumption (the heart of the live capsule) ─────────────────── */

  private async _consumeChunks(session: TajweedSession): Promise<void> {
    this._consuming = true;
    try {
      for await (const chunk of session.chunks) {
        if (!this._consuming) break;
        this._ingestChunk(chunk);
      }
    } catch {
      /* interrupted / cancelled — the take is over; UI handles status */
    }
  }

  private _ingestChunk(chunk: TajweedChunk): void {
    // Natlu software mute: never hear the speaker while verse audio plays.
    if (this._verseAudioPlaying) return;

    const decoded: DecodedLayer | undefined = chunk.decoded;
    if (!decoded) return;
    this._heardText = decoded.text ?? this._heardText;

    // Strict lip-sync ingestion (settled lock + trusted live phonemes).
    this.alignment.ingestChunk(decoded);
    // Hesitation / self-correction / re-read policy (narrow windows only).
    this.reanchor.handleChunk(decoded);
  }

  /* ── verdict delivery (Natlu _ingestAyah semantics) ────────────────────── */

  private _applyEvaluation(evaluation: TakeEvaluation): void {
    const { surah, ayah } = evaluation;

    if (evaluation.heardOnly) {
      // No flags may be shown — "show what was heard" only. We still mark the
      // spoken words neutral (Natlu status 4) so the UI can un-blur them.
      for (let w = 0; w < evaluation.words.length; w++) {
        if (!this.store.isRead(surah, ayah, w)) {
          this.store.markNeutral(surah, ayah, w);
        }
      }
    } else {
      for (const wv of evaluation.words) {
        const prev = this.store.getWordStatus(surah, ayah, wv.wordIndex);
        if (prev === 1 && wv.status === WordStatus.Yellow) {
          // Natlu: green may be downgraded to yellow with tajweed errors.
          this.store.markYellow(surah, ayah, wv.wordIndex, wv.errors);
        } else if (prev === 0) {
          if (wv.status === WordStatus.Yellow) {
            this.store.markYellow(surah, ayah, wv.wordIndex, wv.errors);
          } else if (wv.status === WordStatus.Green) {
            this.store.markGreen(surah, ayah, wv.wordIndex);
          } else if (wv.status === WordStatus.Red) {
            this.store.markRed(surah, ayah, wv.wordIndex);
          } else {
            this.store.markNeutral(surah, ayah, wv.wordIndex);
          }
        }
        const ev: WordEvaluation = {
          surah,
          ayah,
          wordIndex: wv.wordIndex,
          status: this.store.getWordStatus(surah, ayah, wv.wordIndex) as WordStatus,
          errors: this.store.errorsFor(surah, ayah, wv.wordIndex) ?? [],
        };
        this._events.onWordEvaluated?.(ev);
      }
    }

    // Natlu parity: receive completed-ayah marks. The event fires ONCE per
    // ayah here — the reanchor catch-up only fires for ayahs the coordinate
    // JUMPED OVER, never for the ayah judged here.
    const wasCompleted = this.store.completedAyahsFor(surah).has(ayah);
    this.store.markAyahCompleted(surah, ayah);
    if (!wasCompleted) {
      this._events.onAyahComplete?.({ surah, ayah });
    }
  }

  /* ── Natlu-compatible queries (pure store reads) ───────────────────────── */

  isWordGreen(surah: number, ayah: number, wordIndex: number): boolean {
    return this.store.isGreen(surah, ayah, wordIndex);
  }
  isWordYellow(surah: number, ayah: number, wordIndex: number): boolean {
    return this.store.isYellow(surah, ayah, wordIndex);
  }
  isWordRed(surah: number, ayah: number, wordIndex: number): boolean {
    return this.store.isRed(surah, ayah, wordIndex);
  }
  isWordNeutral(surah: number, ayah: number, wordIndex: number): boolean {
    return this.store.isNeutral(surah, ayah, wordIndex);
  }
  isWordRead(surah: number, ayah: number, wordIndex: number): boolean {
    return this.store.isRead(surah, ayah, wordIndex);
  }
  getWordStatus(surah: number, ayah: number, wordIndex: number): WordStatus {
    return this.store.getWordStatus(surah, ayah, wordIndex) as WordStatus;
  }
  getWordErrors(surah: number, ayah: number, wordIndex: number): ReciterError[] | null {
    const list = this.store.errorsFor(surah, ayah, wordIndex);
    if (!list || list.length === 0) return null;
    // hydrate each error with canonical rule metadata (Natlu getWordErrors)
    return list.map((e) =>
      hydrateReciterError(e, {
        wordRules: this.opts.wordRulesProvider?.(surah, ayah, wordIndex),
        config: this.config,
      }),
    );
  }
  completedAyahsFor(surah: number): Set<number> {
    return this.store.completedAyahsFor(surah);
  }
  hasAyahHighlights(surah: number, ayah: number): boolean {
    return this.store.hasAyahHighlights(surah, ayah);
  }
  clearHighlightsForwardFrom(surah: number, startAyah: number): void {
    this.store.clearSurahFromAyah(surah, startAyah);
  }

  /** The active word's live progress, for the floating capsule. */
  get currentProgress(): WordProgress {
    const st = this.alignment.state;
    return {
      surah: st.surah,
      ayah: st.ayah,
      wordIndex: st.visualWord,
      progress: st.progress,
      startMs: st.wordStartMs,
      endMs: st.wordEndMs,
      live: st.live,
    };
  }
}

export default QuranTrackingEngine;
