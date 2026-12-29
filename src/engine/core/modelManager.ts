/**
 * core/modelManager.ts — Unified warm-singleton SDK client, model, microphone PCM pump,
 * software mute gate, origin check, diagnostics, and sample self-check manager.
 */

import * as TajweedSdk from '@quran-lab/tajweedformer';
import {
  TajweedClient,
  TajweedError,
  type TajweedClip,
  type TajweedDiagnosis,
  type TajweedModel,
  type TajweedSession,
  type TajweedSessionOptions,
} from '@quran-lab/tajweedformer';
import { ERROR_MESSAGES_AR } from '../localization/labelsAr';
import {
  readCalibrationContext,
  resolveSessionHeads,
  selectOptimalContext,
  summarizeCalibrationStatuses,
} from './sessionConfig';
import type {
  CalibrationData,
  EngineFormattedError,
  EngineStatus,
  ModelRuntimeInfo,
  OriginCheckResult,
  SelfCheckReport,
  StreamingContextMode,
} from './types';

export interface MicHandle {
  readonly sampleRate: number;
  samples(): AsyncIterable<Float32Array>;
  close(): void;
}

export interface ModelManagerOptions {
  /** Web API key (e.g. `qlk_v1_...`). Reads `VITE_QURANLAB_KEY` if omitted. */
  key?: string;
  appVersion?: string;
  appBuild?: string;
  contextMode?: StreamingContextMode;
  /** Optional dependency overrides for headless unit tests. */
  clientFactory?: (opts: { key: string; appVersion?: string; appBuild?: string }) => Promise<TajweedClient>;
  micFactory?: () => Promise<MicHandle>;
  onStatus?: (s: EngineStatus, detail?: string) => void;
  onEnergy?: (energy: number) => void;
}

let sharedClientPromise: Promise<TajweedClient> | null = null;
let sharedModelPromise: Promise<TajweedModel> | null = null;

export function formatSdkErrorAr(err: unknown): EngineFormattedError {
  if (err instanceof TajweedError) {
    return {
      code: err.code,
      message: ERROR_MESSAGES_AR[err.code] ?? err.message,
    };
  }
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    const code = (err as { code: string }).code;
    const msg = 'message' in err ? String((err as { message: unknown }).message) : '';
    return {
      code,
      message: ERROR_MESSAGES_AR[code] ?? (msg || 'حدث خطأ أثناء تشغيل المحرك.'),
    };
  }
  if (err instanceof Error) {
    return { code: null, message: err.message };
  }
  return { code: null, message: 'حدث خطأ غير متوقع أثناء الاتصال بالمحرك.' };
}

export function resolveEnvQuranLabKey(): string | undefined {
  try {
    // Keep literal `import.meta.env.VITE_QURANLAB_KEY` (never alias `import.meta`
    // or use `.env?.` optional chaining) so Vite statically injects it on build.
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      const viteKey = import.meta.env.VITE_QURANLAB_KEY;
      if (typeof viteKey === 'string' && viteKey.trim()) {
        return viteKey.trim();
      }
    }
    const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
    const nodeKey = g.process?.env?.VITE_QURANLAB_KEY;
    if (typeof nodeKey === 'string' && nodeKey.trim()) {
      return nodeKey.trim();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export class TajweedModelManager {
  private readonly opts: ModelManagerOptions;
  private client: TajweedClient | null = null;
  private model: TajweedModel | null = null;
  private ensurePromise: Promise<{ client: TajweedClient; model: TajweedModel }> | null = null;

  private activeSession: TajweedSession | null = null;
  private activeMic: MicHandle | null = null;
  private finishPromise: Promise<unknown> | null = null;
  private closingJob: Promise<void> | null = null;
  private selfCheckSession: TajweedSession | null = null;
  private selfCheckCancelled = false;
  private cancelBeforeOpen = false;
  private verseAudioPlaying = false;

  private _status: EngineStatus = 'idle';
  private _contextMode: StreamingContextMode;
  private _selectedContext: string | null = null;
  private _selectedChunkMs = 320;
  private _sessionHeads: string[] = [];
  private _modelInfo: ModelRuntimeInfo | null = null;
  private _diagnosis: TajweedDiagnosis | null = null;
  private _originCheck: OriginCheckResult | null = null;
  private _sampleClips: readonly TajweedClip[] = [];
  private _energy = 0;

  constructor(opts: ModelManagerOptions = {}) {
    this.opts = opts;
    this._contextMode = opts.contextMode ?? 'accurate';
  }

  get status(): EngineStatus {
    return this._status;
  }
  get loadedClient(): TajweedClient | null {
    return this.client;
  }
  get loadedModel(): TajweedModel | null {
    return this.model;
  }
  get modelInfo(): ModelRuntimeInfo | null {
    return this._modelInfo;
  }
  get diagnosis(): TajweedDiagnosis | null {
    return this._diagnosis;
  }
  get originCheck(): OriginCheckResult | null {
    return this._originCheck;
  }
  get sampleClips(): readonly TajweedClip[] {
    return this._sampleClips;
  }
  get selectedContext(): string | null {
    return this._selectedContext;
  }
  get selectedChunkMs(): number {
    return this._selectedChunkMs;
  }
  get sessionHeads(): string[] {
    return this._sessionHeads;
  }
  get audioEnergy(): number {
    return this._energy;
  }
  get isVerseAudioPlaying(): boolean {
    return this.verseAudioPlaying;
  }

  setVerseAudioPlaying(playing: boolean): void {
    this.verseAudioPlaying = playing;
    if (playing) {
      this.setEnergy(0);
    }
  }

  setContextMode(mode: StreamingContextMode): void {
    this._contextMode = mode;
    if (this.model) {
      this.applySelectedContext(this.model, mode);
    }
  }

  private setStatus(next: EngineStatus, detail?: string): void {
    this._status = next;
    this.opts.onStatus?.(next, detail);
  }

  private setEnergy(value: number): void {
    this._energy = value;
    this.opts.onEnergy?.(value);
  }

  private resolveKey(): string {
    const key = this.opts.key?.trim() || resolveEnvQuranLabKey();
    if (!key) {
      throw new Error(
        'متغير البيئة VITE_QURANLAB_KEY غير مضبوط. أضف مفتاح الويب الخاص بك في إعدادات الاستضافة (Vercel → Settings → Environment Variables) ثم أعد النشر.',
      );
    }
    return key;
  }

  private async getOrCreateClient(): Promise<TajweedClient> {
    if (this.opts.clientFactory) {
      if (!this.client) {
        const key = this.opts.key?.trim() || 'test-key';
        this.client = await this.opts.clientFactory({
          key,
          appVersion: this.opts.appVersion ?? '1.0.0',
          appBuild: this.opts.appBuild ?? '1',
        });
      }
      return this.client;
    }

    if (!sharedClientPromise) {
      const key = this.resolveKey();
      sharedClientPromise = TajweedClient.create({
        key,
        appVersion: this.opts.appVersion ?? '1.0.0',
        appBuild: this.opts.appBuild ?? '1',
      }).catch((err) => {
        sharedClientPromise = null;
        throw err;
      });
    }
    return sharedClientPromise;
  }

  applySelectedContext(model: TajweedModel, mode: StreamingContextMode): { context: string; chunkMs: number } {
    const calJson = model.calibration?.json as CalibrationData | undefined;
    const chosen = selectOptimalContext({
      mode,
      availableContexts: model.contexts ?? [model.defaultContext],
      defaultContext: model.defaultContext,
      calibrationDefaultContext: calJson?.default_context ?? null,
      chunkMs: (c) => model.chunkMs(c),
      calibrationContexts: model.calibration?.contexts ?? null,
    });
    this._selectedContext = chosen.context;
    this._selectedChunkMs = chosen.chunkMs;
    this._modelInfo = {
      id: model.id,
      version: model.version,
      defaultContext: model.defaultContext,
      selectedContext: chosen.context,
      chunkMs: chosen.chunkMs,
      availableContexts: [...(model.contexts ?? [model.defaultContext])],
      calibrationSha256: model.calibration?.sha256 ?? null,
      backendName: model.backend.name,
      hasConfHead: this._sessionHeads.includes('conf'),
    };
    return chosen;
  }

  async checkModelStorage(): Promise<{
    installed: boolean;
    storedBytes: number;
    version: string | null;
  }> {
    const client = await this.getOrCreateClient();
    this.client = client;

    if (this.model) {
      return {
        installed: true,
        storedBytes: 0,
        version: this.model.version,
      };
    }

    // In headless unit tests using clientFactory without storage(), assume installed
    if (typeof client.storage !== 'function') {
      return { installed: true, storedBytes: 0, version: null };
    }

    try {
      const info = await client.storage();
      const models = Array.isArray(info?.models) ? info.models : [];
      const totalBytes = models.reduce(
        (sum, m) => sum + (typeof m?.bytes === 'number' && Number.isFinite(m.bytes) ? m.bytes : 0),
        0,
      );
      if (models.length > 0 && totalBytes > 0) {
        return {
          installed: true,
          storedBytes: totalBytes,
          version: models[0]?.version ?? null,
        };
      }
      return { installed: false, storedBytes: 0, version: null };
    } catch {
      // Fallback: if storage check throws unexpectedly, inspect diagnose() model field
      try {
        const diag = await client.diagnose();
        this._diagnosis = diag;
        const diagModels = diag?.storage?.models ?? [];
        const totalBytes = diagModels.reduce(
          (sum, m) => sum + (typeof m?.bytes === 'number' && Number.isFinite(m.bytes) ? m.bytes : 0),
          0,
        );
        if (diagModels.length > 0 && totalBytes > 0) {
          return {
            installed: true,
            storedBytes: totalBytes,
            version: diagModels[0]?.version ?? diag?.model?.version ?? null,
          };
        }
      } catch {
        // ignore fallback failure
      }
      return { installed: false, storedBytes: 0, version: null };
    }
  }

  async downloadModel(
    onProgress?: (p: {
      stage: 'downloading' | 'warming';
      bytesDone: number;
      bytesTotal: number;
      percent: number;
    }) => void,
  ): Promise<{ client: TajweedClient; model: TajweedModel; storedBytes: number }> {
    const client = await this.getOrCreateClient();
    this.client = client;

    let lastDone = 0;
    let lastTotal = 0;

    if (typeof client.prefetch === 'function') {
      this.setStatus('downloading');
      const res = await client.prefetch({
        onProgress: ({ bytesDone, bytesTotal }) => {
          lastDone = Math.max(0, bytesDone || 0);
          lastTotal = Math.max(0, bytesTotal || 0);
          const pct = lastTotal > 0 ? Math.min(100, Math.round((lastDone / lastTotal) * 100)) : 0;
          onProgress?.({
            stage: 'downloading',
            bytesDone: lastDone,
            bytesTotal: lastTotal,
            percent: pct,
          });
        },
      });
      lastDone = res?.bytesDone ?? lastDone;
      lastTotal = res?.bytesTotal ?? lastTotal;
    }

    this.setStatus('warming');
    onProgress?.({
      stage: 'warming',
      bytesDone: lastDone,
      bytesTotal: lastTotal || lastDone,
      percent: 100,
    });

    const ready = await this.ensureReady();
    let storedBytes = lastTotal || lastDone;
    if (typeof client.storage === 'function') {
      try {
        const info = await client.storage();
        const bytes = (info?.models ?? []).reduce(
          (sum, m) => sum + (typeof m?.bytes === 'number' && Number.isFinite(m.bytes) ? m.bytes : 0),
          0,
        );
        if (bytes > 0) storedBytes = bytes;
      } catch {
        // keep lastTotal fallback
      }
    }

    return { ...ready, storedBytes };
  }

  async ensureReady(): Promise<{ client: TajweedClient; model: TajweedModel }> {
    if (this.client && this.model) {
      return { client: this.client, model: this.model };
    }
    if (this.ensurePromise) {
      return this.ensurePromise;
    }

    const job = (async () => {
      this.setStatus('warming');
      const client = await this.getOrCreateClient();
      this.client = client;

      let model: TajweedModel;
      if (this.opts.clientFactory) {
        model = await client.model();
      } else {
        if (!sharedModelPromise) {
          sharedModelPromise = client.model().catch((err) => {
            sharedModelPromise = null;
            throw err;
          });
        }
        model = await sharedModelPromise;
      }

      this.model = model;
      this._sampleClips = model.sampleClips ?? [];
      const declaredHeads = model.heads?.map((h) => h.name) ?? [];
      this._sessionHeads = resolveSessionHeads(declaredHeads);
      this.applySelectedContext(model, this._contextMode);
      this.setStatus('ready');

      if (model.reference && !model.reference.isDownloaded) {
        void model.reference.fetch().catch(() => {});
      }
      void client
        .diagnose()
        .then((d) => {
          if (d) this._diagnosis = d;
        })
        .catch(() => {});

      return { client, model };
    })().finally(() => {
      this.ensurePromise = null;
    });

    this.ensurePromise = job;
    return job;
  }

  async runOriginCheck(): Promise<{ result: OriginCheckResult | null; error?: EngineFormattedError }> {
    const key = this.opts.key?.trim() || resolveEnvQuranLabKey();
    if (!key || typeof fetch !== 'function') return { result: null };
    try {
      const res = await fetch(
        `https://api.quranlab.ai/v1/origin-check?key=${encodeURIComponent(key)}`,
      );
      if (!res.ok) return { result: null };
      const data = (await res.json()) as OriginCheckResult;
      this._originCheck = data;
      if (data.why === 'not_listed' && data.origin) {
        return {
          result: data,
          error: {
            code: 'server_rejected',
            detail: 'origin_not_allowed',
            message: `نطاق الموقع الحالي (${data.origin}) غير مضاف بعد إلى النطاقات المسموحة لمفتاحك في لوحة مختبر القرآن (sdk.quranlab.ai). أضفه ثم أعد تحميل الصفحة.`,
          },
        };
      }
      if (data.why === 'local_needs_development_key') {
        return {
          result: data,
          error: {
            code: 'server_rejected',
            detail: 'local_needs_development_key',
            message:
              'المفتاح الحالي هو مفتاح إنتاج ولا يعمل على localhost. استخدم مفتاح التطوير محلياً.',
          },
        };
      }
      return { result: data };
    } catch {
      return { result: null };
    }
  }

  async refreshDiagnosis(): Promise<TajweedDiagnosis | null> {
    if (!this.client) return null;
    try {
      const d = await this.client.diagnose();
      this._diagnosis = d;
      return d;
    } catch {
      return null;
    }
  }

  openMicrophone(): Promise<MicHandle> {
    if (this.opts.micFactory) {
      return this.opts.micFactory();
    }
    const micApi = (TajweedSdk as { Microphone?: { open?: () => Promise<MicHandle> } }).Microphone;
    if (typeof micApi?.open !== 'function') {
      return Promise.reject(new Error('واجهات الميكروفون متاحة فقط في بيئة المتصفح.'));
    }
    return micApi.open();
  }

  prepareTakeFlags(): void {
    this.cancelBeforeOpen = false;
    this.finishPromise = null;
  }

  markCancelBeforeOpen(): void {
    this.cancelBeforeOpen = true;
  }

  isCancelledBeforeOpen(): boolean {
    return this.cancelBeforeOpen;
  }

  attachMic(mic: MicHandle | null): void {
    this.activeMic = mic;
  }

  releaseMic(): void {
    if (this.activeMic) {
      try {
        this.activeMic.close();
      } catch {
        // ignore mic close race
      }
      this.activeMic = null;
    }
    this.setEnergy(0);
  }

  startSession(params: {
    model: TajweedModel;
    mic: MicHandle | null;
    from?: TajweedClip;
  }): Promise<TajweedSession> | TajweedSession {
    const { model, mic, from } = params;
    const calJson = model.calibration?.json as CalibrationData | undefined;
    const runContext =
      this._selectedContext ??
      selectOptimalContext({
        mode: this._contextMode,
        availableContexts: model.contexts ?? [model.defaultContext],
        defaultContext: model.defaultContext,
        calibrationDefaultContext: calJson?.default_context ?? null,
        chunkMs: (c) => model.chunkMs(c),
        calibrationContexts: model.calibration?.contexts ?? null,
      }).context;

    const runHeads =
      this._sessionHeads.length > 0
        ? this._sessionHeads
        : resolveSessionHeads(model.heads?.map((h) => h.name));

    const opts: TajweedSessionOptions = from
      ? {
          context: runContext,
          heads: runHeads,
          pace: 'fast',
          backend: 'cpu',
        }
      : {
          context: runContext,
          sampleRate: Math.round(mic?.sampleRate ?? 16000),
          heads: runHeads,
          endOnSilenceMs: 0,
          backend: 'auto',
        };

    if (from) {
      return model.listen({ ...opts, from });
    }
    if (!mic) {
      throw new Error('تعذر فتح الميكروفون.');
    }
    return model.session(opts);
  }

  bindActiveSession(session: TajweedSession | null): void {
    this.activeSession = session;
    if (session) {
      this.setStatus('listening');
    } else if (this.model) {
      this.setStatus('ready');
    }
  }

  getActiveSession(): TajweedSession | null {
    return this.activeSession;
  }

  /**
   * Pumps microphone PCM frames into `session.push(block)` with RMS loudness
   * calculation and software mute gating while reference ayah audio is playing.
   */
  async pumpMicrophone(mic: MicHandle, session: TajweedSession): Promise<void> {
    try {
      for await (const block of mic.samples()) {
        if (this.cancelBeforeOpen || this.activeSession !== session) break;
        if (this.verseAudioPlaying) {
          // Software mute gate: drop acoustic mic input while speaker plays ayah audio
          this.setEnergy(0);
          continue;
        }
        let sumSq = 0;
        for (let i = 0; i < block.length; i += 1) {
          const s = block[i];
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, block.length));
        const db = 20 * Math.log10(Math.max(1e-5, rms));
        this.setEnergy(Math.max(0, Math.min(1, (db + 52) / 36)));
        try {
          session.push(block);
        } catch {
          break;
        }
      }
    } finally {
      this.setEnergy(0);
    }
  }

  updateSimulatedEnergy(hasSpeech: boolean): void {
    this.setEnergy(this.verseAudioPlaying ? 0 : hasSpeech ? 0.72 : 0.12);
  }


  async finishActiveSession(timeoutMs = 6000): Promise<any> {
    const s = this.activeSession;
    if (!s) return null;
    if (!this.finishPromise) {
      this.finishPromise = Promise.race([
        s.finish(),
        new Promise<null>((resolve) => {
          setTimeout(() => {
            void s.cancel().catch(() => {});
            resolve(null);
          }, timeoutMs);
        }),
      ]);
    }
    const heads = await this.finishPromise;
    this.finishPromise = null;
    this.activeSession = null;
    this.setEnergy(0);
    return heads;
  }

  async closeActiveSession(): Promise<void> {
    if (this.closingJob) {
      await this.closingJob.catch(() => {});
      return;
    }

    const job = (async () => {
      this.selfCheckCancelled = true;
      const scSession = this.selfCheckSession;
      this.selfCheckSession = null;
      if (scSession) {
        await scSession.cancel().catch(() => {});
      }

      this.releaseMic();

      const active = this.activeSession;
      this.activeSession = null;
      const pendingFinish = this.finishPromise;
      this.finishPromise = null;

      if (active) {
        try {
          if (pendingFinish) {
            await pendingFinish;
          } else {
            await active.cancel();
          }
        } catch {
          // already closed
        }
      } else if (pendingFinish) {
        await pendingFinish.catch(() => {});
      }
    })();

    this.closingJob = job;
    try {
      await job;
    } finally {
      if (this.closingJob === job) {
        this.closingJob = null;
      }
    }
  }

  async cancelTake(): Promise<void> {
    this.cancelBeforeOpen = true;
    this.releaseMic();
    const s = this.activeSession;
    this.activeSession = null;
    this.finishPromise = null;
    if (s) {
      try {
        await s.cancel();
      } catch {
        // ignore
      }
    }
    if (this.model) {
      this.setStatus('ready');
    }
  }

  async runSelfCheck(isCurrentlyListening: boolean): Promise<SelfCheckReport | null> {
    if (isCurrentlyListening || this.activeSession) return null;
    const { client, model } = await this.ensureReady();
    const clip = model.sampleClips?.[0];
    if (!clip) return null;

    this.selfCheckCancelled = false;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let firstChunkMs: number | null = null;
    let lastText = '';
    const ctxName = this._selectedContext ?? model.defaultContext;
    const ctxChunkMs = this._selectedChunkMs;
    let session: TajweedSession | null = null;

    try {
      session = await model.listen({
        from: clip,
        context: ctxName,
        heads: this._sessionHeads,
        pace: 'fast',
        backend: 'cpu',
      });
      this.selfCheckSession = session;

      if (this.selfCheckCancelled) {
        await session.cancel().catch(() => {});
        this.selfCheckSession = null;
        return null;
      }

      for await (const chunk of session.chunks) {
        if (this.selfCheckCancelled) break;
        if (firstChunkMs === null) {
          const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          firstChunkMs = Math.round(nowTs - startedAt);
        }
        lastText = chunk.decoded.text;
      }

      if (this.selfCheckCancelled) {
        await session.cancel().catch(() => {});
        this.selfCheckSession = null;
        return null;
      }

      await session.finish().catch(() => {});
      this.selfCheckSession = null;
      const endTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const totalDurationMs = Math.round(endTs - startedAt);

      await this.refreshDiagnosis();

      const calData = model.calibration
        ? (model.calibration.json as unknown as CalibrationData)
        : null;
      const resolvedCal = readCalibrationContext(calData, ctxName);
      const calChecks = resolvedCal ? summarizeCalibrationStatuses(resolvedCal.context) : null;

      return {
        clipName: clip.name,
        context: ctxName,
        chunkMs: ctxChunkMs,
        firstChunkLatencyMs: firstChunkMs,
        totalDurationMs,
        calibrationPresent: Boolean(model.calibration),
        calibrationSha256: model.calibration?.sha256 ?? null,
        calibrationContextFound: Boolean(resolvedCal),
        calibrationChecks: calChecks
          ? {
              sites: calChecks.sites,
              madd: calChecks.madd,
              qalqalah: calChecks.qalqalah,
              gemination: calChecks.gemination,
            }
          : null,
        heardPreview: lastText,
        passed: Boolean(model.calibration && resolvedCal && lastText.length > 0),
        completedAt: new Date().toISOString(),
      };
    } catch {
      if (session) {
        await session.cancel().catch(() => {});
      }
      this.selfCheckSession = null;
      return null;
    }
  }
}
