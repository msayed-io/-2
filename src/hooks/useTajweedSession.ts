import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TajweedClient,
  TajweedError,
  type TajweedClip,
  type TajweedDiagnosis,
  type TajweedHeads,
  type TajweedModel,
  type TajweedSession,
  type TajweedToken,
} from '@quran-lab/tajweedformer';
import { evaluateTake } from '../engine/feedbackEngine';
import { buildEngineInputFromReference } from '../engine/referenceAdapter';
import { ERROR_MESSAGES_AR } from '../engine/labelsAr';
import type { CalibrationData, EngineHeads, EngineResult, SitePreset } from '../engine/types';

export const ENGINE_HEADS = [
  'log_probs',
  'inter1_log_probs',
  'timing_log_probs',
  'attr_qalqalah',
  'gem',
];

const APP_VERSION = '1.0.0';
const APP_BUILD = '1';

let sharedClientPromise: Promise<TajweedClient> | null = null;
let sharedModelPromise: Promise<TajweedModel> | null = null;

function getOrCreateClient(): Promise<TajweedClient> {
  if (!sharedClientPromise) {
    const key = (import.meta.env.VITE_QURANLAB_KEY as string | undefined)?.trim();
    if (!key) {
      return Promise.reject(
        new Error(
          'متغير البيئة VITE_QURANLAB_KEY غير مضبوط. أضف مفتاح الويب الخاص بك في إعدادات الاستضافة (Vercel → Settings → Environment Variables) ثم أعد النشر.',
        ),
      );
    }
    sharedClientPromise = TajweedClient.create({
      key,
      appVersion: APP_VERSION,
      appBuild: APP_BUILD,
    }).catch((err) => {
      sharedClientPromise = null;
      throw err;
    });
  }
  return sharedClientPromise;
}

export interface TakeEvaluationState {
  surah: number;
  ayah: number;
  heardText: string;
  clipName: string | null;
  contextName: string;
  preset: SitePreset;
  result: EngineResult;
  calibrationStatus: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
  };
  flaggedWordCount: number;
}

export interface OriginCheckResult {
  origin?: string;
  allowed?: boolean;
  why?: string;
  environment?: string;
}

function formatSdkError(err: unknown): { code: string | null; message: string } {
  if (err instanceof TajweedError) {
    return {
      code: err.code,
      message: ERROR_MESSAGES_AR[err.code] ?? err.message,
    };
  }
  if (err instanceof Error) {
    return { code: null, message: err.message };
  }
  return { code: null, message: 'حدث خطأ غير متوقع أثناء الاتصال بالمحرك.' };
}

function extractEngineHeads(heads: TajweedHeads): EngineHeads | null {
  const lp = heads.get('log_probs');
  const i1 = heads.get('inter1_log_probs');
  const tl = heads.get('timing_log_probs');
  const aq = heads.get('attr_qalqalah');
  const gm = heads.get('gem');
  if (!lp || !i1 || !tl || !aq || !gm) return null;
  return {
    log_probs: { frames: lp.frames, classes: lp.classes, values: lp.values },
    inter1_log_probs: { frames: i1.frames, classes: i1.classes, values: i1.values },
    timing_log_probs: { frames: tl.frames, classes: tl.classes, values: tl.values },
    attr_qalqalah: { frames: aq.frames, classes: aq.classes, values: aq.values },
    gem: { frames: gm.frames, classes: gm.classes, values: gm.values },
  };
}

export function useTajweedSession() {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [loadingLabel, setLoadingLabel] = useState<string>('جارٍ تجهيز محرك التلاوة...');
  const [downloadProgress, setDownloadProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<{
    code: string | null;
    message: string;
    isEmbeddedBlock?: boolean;
    detail?: string;
  } | null>(null);
  const [originCheck, setOriginCheck] = useState<OriginCheckResult | null>(null);

  const [diagnosis, setDiagnosis] = useState<TajweedDiagnosis | null>(null);
  const [sampleClips, setSampleClips] = useState<readonly TajweedClip[]>([]);
  const [modelInfo, setModelInfo] = useState<{
    id: string;
    version: string;
    defaultContext: string;
    calibrationSha256: string | null;
    backendName: string;
  } | null>(null);

  const [listening, setListening] = useState(false);
  const [activeSource, setActiveSource] = useState<'mic' | 'clip' | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const [heardText, setHeardText] = useState('');
  const [settledTokens, setSettledTokens] = useState<TajweedToken[]>([]);
  const [pendingTokens, setPendingTokens] = useState<TajweedToken[]>([]);
  const [isFinal, setIsFinal] = useState(false);

  const [lastTake, setLastTake] = useState<TakeEvaluationState | null>(null);
  const [sampleAutoResult, setSampleAutoResult] = useState<{
    clipName: string;
    text: string;
    diagnosis: TajweedDiagnosis | null;
    completedAt: string;
  } | null>(null);

  const [preset, setPreset] = useState<SitePreset>('strict');
  const [optInUnverified, setOptInUnverified] = useState<boolean>(false);

  const clientRef = useRef<TajweedClient | null>(null);
  const modelRef = useRef<TajweedModel | null>(null);
  const sessionRef = useRef<TajweedSession | null>(null);
  const sampleRanRef = useRef(false);

  const runOriginCheck = useCallback(async () => {
    const key = (import.meta.env.VITE_QURANLAB_KEY as string | undefined)?.trim();
    if (!key) return null;
    try {
      const res = await fetch(
        `https://api.quranlab.ai/v1/origin-check?key=${encodeURIComponent(key)}`,
      );
      if (res.ok) {
        const data = (await res.json()) as OriginCheckResult;
        setOriginCheck(data);
        if (data.why === 'not_listed' && data.origin) {
          setError({
            code: 'server_rejected',
            detail: 'origin_not_allowed',
            message: `نطاق الموقع الحالي (${data.origin}) غير مضاف بعد إلى النطاقات المسموحة لمفتاحك في لوحة مختبر القرآن (sdk.quranlab.ai). أضفه ثم أعد تحميل الصفحة.`,
          });
        } else if (data.why === 'local_needs_development_key') {
          setError({
            code: 'server_rejected',
            detail: 'local_needs_development_key',
            message:
              'المفتاح الحالي هو مفتاح إنتاج ولا يعمل على localhost. استخدم مفتاح التطوير محلياً.',
          });
        }
        return data;
      }
    } catch {
      // network offline
    }
    return null;
  }, []);

  const refreshDiagnosis = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return null;
    try {
      const d = await client.diagnose();
      setDiagnosis(d);
      return d;
    } catch {
      return null;
    }
  }, []);

  const ensureReady = useCallback(async (): Promise<{ client: TajweedClient; model: TajweedModel }> => {
    if (clientRef.current && modelRef.current) {
      return { client: clientRef.current, model: modelRef.current };
    }
    setStatus('loading');
    setError(null);
    setLoadingLabel('جارٍ الاتصال بمختبر القرآن...');

    const client = await getOrCreateClient();
    clientRef.current = client;

    // Prefetch ahead of use (resumable, no-op when already stored)
    setLoadingLabel('جارٍ تجهيز النموذج الصوتي محلياً...');
    await client
      .prefetch({
        onProgress: (p) => {
          setDownloadProgress({ done: p.bytesDone, total: p.bytesTotal });
        },
      })
      .catch(() => {
        // model() will surface the exact TajweedError if offline
      });

    if (!sharedModelPromise) {
      sharedModelPromise = client.model().catch((err) => {
        sharedModelPromise = null;
        throw err;
      });
    }
    const model = await sharedModelPromise;
    modelRef.current = model;
    setDownloadProgress(null);
    setSampleClips(model.sampleClips);
    setModelInfo({
      id: model.id,
      version: model.version,
      defaultContext: model.defaultContext,
      calibrationSha256: model.calibration?.sha256 ?? null,
      backendName: model.backend.name,
    });

    // Fetch public reference pack once if available
    if (model.reference && !model.reference.isDownloaded) {
      setLoadingLabel('جارٍ تنزيل جدول الوحدات المرجعية للآيات...');
      await model.reference.fetch().catch(() => {
        // reference pack optional if unavailable
      });
    }

    const d = await client.diagnose().catch(() => null);
    if (d) setDiagnosis(d);

    setStatus('ready');
    setLoadingLabel('');
    return { client, model };
  }, []);

  // Initialize & prefetch cleanly at first launch
  useEffect(() => {
    let active = true;
    ensureReady().catch(async (err) => {
      if (!active) return;
      const formatted = formatSdkError(err);
      setError(formatted);
      setStatus('error');
      await runOriginCheck();
      if (clientRef.current) {
        const d = await clientRef.current.diagnose().catch(() => null);
        if (d) setDiagnosis(d);
      }
    });
    return () => {
      active = false;
    };
  }, [ensureReady, runOriginCheck]);

  // Helper to run the calibrated engine after a whole take ends
  const evaluateWholeTake = useCallback(
    async (
      model: TajweedModel,
      heads: TajweedHeads,
      surah: number,
      ayah: number,
      finalText: string,
      clipName: string | null,
      activePreset: SitePreset,
      includeUnverified: boolean,
    ) => {
      if (!model.calibration || !model.reference) return null;
      const engHeads = extractEngineHeads(heads);
      if (!engHeads) return null;

      setEvaluating(true);
      try {
        const calData = model.calibration.json as unknown as CalibrationData;
        const diag = clientRef.current ? await clientRef.current.diagnose().catch(() => null) : null;
        const contextName =
          (diag?.context && calData.contexts[diag.context] ? diag.context : null) ??
          (calData.contexts[model.defaultContext] ? model.defaultContext : calData.default_context);

        const refUnits = await model.reference.units(surah, ayah);
        let refWords = [];
        try {
          refWords = await model.reference.words(surah, ayah);
        } catch {
          if (!model.reference.isDownloaded) {
            await model.reference.fetch();
            refWords = await model.reference.words(surah, ayah);
          } else {
            return null;
          }
        }

        const input = buildEngineInputFromReference(refUnits, refWords);
        const ctx = calData.contexts[contextName];
        if (!ctx) return null;

        const optInList: string[] = [];
        if (includeUnverified) {
          for (const cls of Object.keys(ctx.sites)) {
            if (ctx.sites[cls]?.status === 'unverified' || ctx.sites[cls]?.status === 'experimental') {
              optInList.push(cls);
            }
          }
          if (ctx.madd.status === 'unverified' || ctx.madd.status === 'experimental') {
            optInList.push('madd');
          }
          if (ctx.qalqalah.status === 'unverified' || ctx.qalqalah.status === 'experimental') {
            optInList.push('qalqalah');
          }
          if (ctx.gemination.status === 'unverified' || ctx.gemination.status === 'experimental') {
            optInList.push('gemination');
          }
        }

        const result = evaluateTake(engHeads, calData, contextName, input, {
          optIn: optInList,
          tokenName: (id) => model.tokens.name(id) ?? String(id),
        });

        const flaggedWords = new Set<number>();
        for (const s of result.sites) {
          if (s.flagged[activePreset]?.site_class) {
            flaggedWords.add(s.word);
          }
        }

        const sitesStatus: Record<string, string> = {};
        for (const [k, v] of Object.entries(ctx.sites)) {
          sitesStatus[k] = v.status;
        }

        const state: TakeEvaluationState = {
          surah,
          ayah,
          heardText: finalText,
          clipName,
          contextName,
          preset: activePreset,
          result,
          calibrationStatus: {
            sites: sitesStatus,
            madd: ctx.madd.status,
            qalqalah: ctx.qalqalah.status,
            gemination: ctx.gemination.status,
          },
          flaggedWordCount: flaggedWords.size,
        };
        setLastTake(state);
        return state;
      } catch {
        return null;
      } finally {
        setEvaluating(false);
      }
    },
    [],
  );

  const runTake = useCallback(
    async (opts: {
      surah: number;
      ayah: number;
      from?: TajweedClip;
    }) => {
      if (listening) return null;
      setError(null);
      setHeardText('');
      setSettledTokens([]);
      setPendingTokens([]);
      setIsFinal(false);
      setLastTake(null);

      try {
        const { client, model } = await ensureReady();
        setListening(true);
        setActiveSource(opts.from ? 'clip' : 'mic');

        const session = await model.listen(
          opts.from
            ? {
                from: opts.from,
                heads: ENGINE_HEADS,
                pace: 'fast',
                backend: 'cpu',
              }
            : {
                heads: ENGINE_HEADS,
                endOnSilenceMs: 1500,
                backend: 'auto',
              },
        );
        sessionRef.current = session;

        let latestText = '';
        for await (const chunk of session.chunks) {
          latestText = chunk.decoded.text;
          setHeardText(latestText);
          setSettledTokens(chunk.decoded.tokens.slice(0, chunk.decoded.settled));
          setPendingTokens(chunk.decoded.tokens.slice(chunk.decoded.settled));
          setIsFinal(chunk.decoded.isFinal);
        }

        // Report recited ayah range cleanly (one range per take)
        try {
          session.reportRecited(opts.surah, opts.ayah, opts.ayah);
        } catch {
          // ignore if session already finalized
        }

        const wholeHeads = await session.finish();
        sessionRef.current = null;
        setListening(false);
        setActiveSource(null);

        const diag = await client.diagnose().catch(() => null);
        if (diag) setDiagnosis(diag);

        await evaluateWholeTake(
          model,
          wholeHeads,
          opts.surah,
          opts.ayah,
          latestText,
          opts.from ? opts.from.name : null,
          preset,
          optInUnverified,
        );

        return { text: latestText, diagnosis: diag };
      } catch (err) {
        sessionRef.current = null;
        setListening(false);
        setActiveSource(null);
        const formatted = formatSdkError(err);
        setError(formatted);
        await runOriginCheck();
        if (clientRef.current) {
          const d = await clientRef.current.diagnose().catch(() => null);
          if (d) setDiagnosis(d);
        }
        return null;
      }
    },
    [ensureReady, evaluateWholeTake, listening, optInUnverified, preset, runOriginCheck],
  );

  const stop = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    try {
      await s.finish();
    } catch {
      // ignore if already ended
    }
    sessionRef.current = null;
    setListening(false);
    setActiveSource(null);
  }, []);

  const cancel = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    try {
      await s.cancel();
    } catch {
      // ignore
    }
    sessionRef.current = null;
    setListening(false);
    setActiveSource(null);
  }, []);

  // End take when page becomes hidden (per ref/web.md)
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && sessionRef.current) {
        void stop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [stop]);

  // Dev-only automated ?quranlab-sample runner (per ref/web.md)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (sampleRanRef.current) return;
    if (status !== 'ready') return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('quranlab-sample')) return;
    const clip = sampleClips[0];
    if (!clip) return;

    sampleRanRef.current = true;
    void runTake({ surah: 1, ayah: 1, from: clip }).then((res) => {
      if (res) {
        console.log('[quranlab-sample] text:', res.text);
        console.log('[quranlab-sample] diagnose:', JSON.stringify(res.diagnosis));
        setSampleAutoResult({
          clipName: clip.name,
          text: res.text,
          diagnosis: res.diagnosis,
          completedAt: new Date().toISOString(),
        });
      }
    });
  }, [runTake, sampleClips, status]);

  return {
    status,
    loadingLabel,
    downloadProgress,
    error,
    originCheck,
    diagnosis,
    sampleClips,
    modelInfo,
    listening,
    activeSource,
    evaluating,
    heardText,
    settledTokens,
    pendingTokens,
    isFinal,
    lastTake,
    sampleAutoResult,
    preset,
    setPreset,
    optInUnverified,
    setOptInUnverified,
    startMic: (surah: number, ayah: number) => runTake({ surah, ayah }),
    playSampleClip: (surah: number, ayah: number, clip?: TajweedClip) => {
      const target = clip ?? sampleClips[0];
      if (!target) return Promise.resolve(null);
      return runTake({ surah, ayah, from: target });
    },
    stop,
    cancel,
    refreshDiagnosis,
    retryInit: () => ensureReady(),
  };
}
