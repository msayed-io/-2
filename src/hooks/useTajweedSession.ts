import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Microphone,
  TajweedClient,
  TajweedError,
  type RecitedOutcome,
  type TajweedClip,
  type TajweedDiagnosis,
  type TajweedHeads,
  type TajweedModel,
  type TajweedReferenceWord,
  type TajweedSession,
  type TajweedToken,
} from '@quran-lab/tajweedformer';
import { evaluateTake } from '../engine/feedbackEngine';
import {
  alignStreamingTake,
  buildPhonemeTimeline,
  createInitialAlignState,
  mapRefWordToDisplayWordIndex,
  tokenizeUthmaniAyah,
  type LiveAlignState,
  type LiveWordMatchStatus,
  type PhonemeTimeline,
} from '../engine/liveAligner';
import { buildEngineInputFromReference } from '../engine/referenceAdapter';
import { ERROR_MESSAGES_AR } from '../engine/labelsAr';
import type { CalibrationData, EngineResult, SitePreset } from '../engine/types';
import {
  extractEngineHeadsWindow,
  summarizeAyahFeedback,
  type AyahFeedbackSummary,
  type WordFeedbackItem,
} from '../engine/wordFeedback';
import type { AyahVerse } from '../data/quranLoader';

import type {
  TajweedReferenceCrossAyah,
} from '@quran-lab/tajweedformer';
import {
  collectOptInChecks,
  CORE_ENGINE_HEADS,
  formatReadinessLabelAr,
  readCalibrationContext,
  resolveSessionHeads,
  selectFastestContext,
  summarizeCalibrationStatuses,
  type EngineReadinessPhase,
} from '../engine/sessionConfig';

export const ENGINE_HEADS = [...CORE_ENGINE_HEADS];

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

export interface CachedAyahReference {
  ayah: number;
  refUnits: { units: number[]; words: number[]; wordCount: number };
  refWords: TajweedReferenceWord[];
  crossAyah?: TajweedReferenceCrossAyah;
  displayWordCount: number;
}

export interface SelfCheckReport {
  clipName: string;
  context: string;
  chunkMs: number;
  firstChunkLatencyMs: number | null;
  totalDurationMs: number;
  calibrationPresent: boolean;
  calibrationSha256: string | null;
  calibrationContextFound: boolean;
  calibrationChecks: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
  } | null;
  heardPreview: string;
  passed: boolean;
  completedAt: string;
}

export interface AyahEvaluationRecord {
  ayah: number;
  refWordCount: number;
  displayWordCount: number;
  isCompleteAyah: boolean;
  result: EngineResult;
  calibrationStatus: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
    word?: string;
  };
}

export interface TakeEvaluationState {
  surah: number;
  ayah: number;
  fromAyah: number;
  toAyah: number;
  heardText: string;
  clipName: string | null;
  contextName: string;
  preset: SitePreset;
  result: EngineResult;
  ayahResults: AyahEvaluationRecord[];
  calibrationStatus: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
    word?: string;
  };
  flaggedWordCount: number;
}

export interface LiveTrackingSnapshot {
  activeAyah: number;
  /** Mapped display word index inside activeAyah (ready for DOM span match). */
  activeWordIndex: number;
  /** Exact DOM span key `${ayah}:${displayWordIndex}`. */
  activeWordKey: string | null;
  /** Smooth intra-word phonetic progress [0..1]. */
  subwordProgress: number;
  /** Skipped display word keys observed by live lookahead alignment. */
  skippedWordKeys: string[];
  /** Real-time settled word statuses mapped to display word keys `${ayah}:${displayWordIndex}`. */
  committedWords: Record<string, LiveWordMatchStatus>;
  /** Timestamp (ms) of the last audio/token activity while listening. */
  lastActivityAtMs: number;
  /** True when auto-reanchor jumped cleanly to repeat or another ayah. */
  reanchored: boolean;
  /** Ayahs touched in the active take. */
  visitedAyahs: number[];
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
    selectedContext: string;
    chunkMs: number;
    availableContexts: string[];
    calibrationSha256: string | null;
    backendName: string;
    hasConfHead: boolean;
  } | null>(null);
  const [selfCheck, setSelfCheck] = useState<SelfCheckReport | null>(null);

  const [listening, setListening] = useState(false);
  const [activeSource, setActiveSource] = useState<'mic' | 'clip' | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const [heardText, setHeardText] = useState('');
  const [settledTokens, setSettledTokens] = useState<TajweedToken[]>([]);
  const [pendingTokens, setPendingTokens] = useState<TajweedToken[]>([]);
  const [isFinal, setIsFinal] = useState(false);

  const [tracking, setTracking] = useState<LiveTrackingSnapshot | null>(null);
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
  const sessionHeadsRef = useRef<string[]>([...CORE_ENGINE_HEADS]);
  const selectedContextRef = useRef<string | null>(null);
  const selectedChunkMsRef = useRef<number>(320);
  const lastRunContextRef = useRef<string | null>(null);
  const sampleRanRef = useRef(false);
  const selfCheckRanRef = useRef(false);
  const selfCheckCancelRef = useRef(false);
  const selfCheckSessionRef = useRef<TajweedSession | null>(null);
  const closingSessionRef = useRef<Promise<void> | null>(null);
  const refCacheRef = useRef<Map<string, CachedAyahReference>>(new Map());
  const alignStateRef = useRef<LiveAlignState | null>(null);
  const timelineRef = useRef<PhonemeTimeline | null>(null);
  const displayCountByAyahRef = useRef<Map<number, number>>(new Map());
  const refCountByAyahRef = useRef<Map<number, number>>(new Map());
  const lastActivityAtRef = useRef<number>(0);
  const lastTokenSignatureRef = useRef<string>('');
  const finishPromiseRef = useRef<Promise<TajweedHeads> | null>(null);
  const cancelBeforeOpenRef = useRef<boolean>(false);
  const micRef = useRef<Microphone | null>(null);
  const audioEnergyRef = useRef<number>(0);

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

    setLoadingLabel('جارٍ تجهيز النموذج الصوتي محلياً...');
    await client
      .prefetch({
        onProgress: (p) => {
          setDownloadProgress({ done: p.bytesDone, total: p.bytesTotal });
        },
      })
      .catch(() => {
        // model() will surface exact TajweedError if offline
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

    const declaredHeads = model.heads?.map((h) => h.name) ?? [];
    const resolvedHeads = resolveSessionHeads(declaredHeads);
    sessionHeadsRef.current = resolvedHeads;

    const chosenCtx = selectFastestContext({
      availableContexts: model.contexts ?? [model.defaultContext],
      defaultContext: model.defaultContext,
      chunkMs: (c) => model.chunkMs(c),
      calibrationContexts: model.calibration?.contexts ?? null,
    });
    selectedContextRef.current = chosenCtx.context;
    selectedChunkMsRef.current = chosenCtx.chunkMs;

    setModelInfo({
      id: model.id,
      version: model.version,
      defaultContext: model.defaultContext,
      selectedContext: chosenCtx.context,
      chunkMs: chosenCtx.chunkMs,
      availableContexts: [...(model.contexts ?? [model.defaultContext])],
      calibrationSha256: model.calibration?.sha256 ?? null,
      backendName: model.backend.name,
      hasConfHead: resolvedHeads.includes('conf'),
    });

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

  const loadAyahReferencesForRange = useCallback(
    async (
      model: TajweedModel,
      surah: number,
      centerAyah: number,
      verses?: AyahVerse[],
    ): Promise<CachedAyahReference[]> => {
      if (!model.reference) return [];
      if (!model.reference.isDownloaded) {
        await model.reference.fetch().catch(() => {});
      }

      const maxAyah = verses && verses.length > 0 ? verses[verses.length - 1].ayah : centerAyah;
      const minAyah = verses && verses.length > 0 ? verses[0].ayah : centerAyah;
      const fromAyah = Math.max(minAyah, centerAyah - 1);
      const toAyah = Math.min(maxAyah, centerAyah + 9);

      const results: CachedAyahReference[] = [];
      for (let a = fromAyah; a <= toAyah; a++) {
        const cacheKey = `${surah}:${a}`;
        const cached = refCacheRef.current.get(cacheKey);
        if (cached) {
          results.push(cached);
          continue;
        }
        try {
          const [refUnits, refWords, crossAyah] = await Promise.all([
            model.reference.units(surah, a),
            model.reference.words(surah, a),
            model.reference.crossAyah(surah, a).catch(() => undefined),
          ]);
          const verseObj = verses?.find((v) => v.ayah === a);
          const displayWordCount = verseObj
            ? tokenizeUthmaniAyah(verseObj.text).phoneticWordCount
            : refWords.length;

          const entry: CachedAyahReference = {
            ayah: a,
            refUnits,
            refWords,
            crossAyah,
            displayWordCount,
          };
          refCacheRef.current.set(cacheKey, entry);
          results.push(entry);
        } catch {
          // Stop fetching if reference pack unavailable for range
        }
      }
      return results;
    },
    [],
  );

  const evaluateWholeTake = useCallback(
    async (params: {
      model: TajweedModel;
      heads: TajweedHeads;
      surah: number;
      startAyah: number;
      visitedAyahs: number[];
      ayahSpansMs: Record<number, { startMs: number; endMs: number }>;
      finalAlign: LiveAlignState | null;
      contextNameUsed: string;
      finalText: string;
      clipName: string | null;
      activePreset: SitePreset;
      includeUnverified: boolean;
      verses?: AyahVerse[];
    }): Promise<{
      state: TakeEvaluationState | null;
      fromAyah: number;
      toAyah: number;
      outcome?: RecitedOutcome;
      perAyah?: Record<number, RecitedOutcome>;
    }> => {
      const {
        model,
        heads,
        surah,
        startAyah,
        visitedAyahs,
        ayahSpansMs,
        finalAlign,
        contextNameUsed,
        finalText,
        clipName,
        activePreset,
        includeUnverified,
        verses,
      } = params;

      if (!model.calibration || !model.reference) {
        return { state: null, fromAyah: startAyah, toAyah: startAyah };
      }

      setEvaluating(true);
      try {
        const calData = model.calibration.json as unknown as CalibrationData;
        const resolved = readCalibrationContext(calData, contextNameUsed);
        if (!resolved) {
          return { state: null, fromAyah: startAyah, toAyah: startAyah };
        }
        const { contextName, context: ctx } = resolved;

        const optInList = collectOptInChecks(ctx, includeUnverified);
        const calibrationStatus = summarizeCalibrationStatuses(ctx);

        // Determine unique ordered ayahs actually covered
        const targetAyahs =
          visitedAyahs.length > 0
            ? Array.from(new Set(visitedAyahs)).sort((a, b) => a - b)
            : [startAyah];
        const fromAyah = targetAyahs[0];
        const toAyah = targetAyahs[targetAyahs.length - 1];
        const isSingleAyah = targetAyahs.length === 1;

        const ayahResults: AyahEvaluationRecord[] = [];
        const perAyahOutcome: Record<number, RecitedOutcome> = {};
        const allRules = new Set<string>();
        let totalMistakes = 0;

        for (const a of targetAyahs) {
          const cacheKey = `${surah}:${a}`;
          let cached = refCacheRef.current.get(cacheKey);
          if (!cached) {
            try {
              const [refUnits, refWords] = await Promise.all([
                model.reference.units(surah, a),
                model.reference.words(surah, a),
              ]);
              const vObj = verses?.find((v) => v.ayah === a);
              cached = {
                ayah: a,
                refUnits,
                refWords,
                displayWordCount: vObj ? tokenizeUthmaniAyah(vObj.text).phoneticWordCount : refWords.length,
              };
              refCacheRef.current.set(cacheKey, cached);
            } catch {
              continue;
            }
          }

          const windowMs = isSingleAyah ? undefined : ayahSpansMs[a];
          const engHeads = extractEngineHeadsWindow(heads, windowMs);
          if (!engHeads || engHeads.log_probs.frames < 1) continue;

          const input = buildEngineInputFromReference(cached.refUnits, cached.refWords);
          const result = evaluateTake(engHeads, calData, contextName, input, {
            optIn: optInList,
            tokenName: (id) => model.tokens.name(id) ?? String(id),
          });

          const isCompleteAyah =
            clipName !== null ||
            !finalAlign ||
            a !== finalAlign.activeAyah ||
            finalAlign.activeWordIndex >= Math.max(0, cached.refWords.length - 2);

          const summary = summarizeAyahFeedback({
            ayah: a,
            refWordCount: cached.refWords.length,
            displayWordCount: cached.displayWordCount,
            result,
            preset: activePreset,
            calibrationStatus,
            isCompleteAyah,
          });

          perAyahOutcome[a] = summary.outcome;
          if (!summary.outcome.correct) {
            totalMistakes += summary.outcome.mistakes ?? 1;
            for (const r of summary.outcome.rules ?? []) allRules.add(r);
          }

          ayahResults.push({
            ayah: a,
            refWordCount: cached.refWords.length,
            displayWordCount: cached.displayWordCount,
            isCompleteAyah,
            result,
            calibrationStatus,
          });
        }

        if (ayahResults.length === 0) {
          return { state: null, fromAyah, toAyah };
        }

        const primaryRecord =
          ayahResults.find((r) => r.ayah === startAyah) ?? ayahResults[0];

        const flaggedWords = new Set<number>();
        for (const s of primaryRecord.result.sites) {
          if (s.flagged[activePreset]?.site_class) {
            flaggedWords.add(s.word);
          }
        }

        const overallOutcome: RecitedOutcome =
          totalMistakes === 0
            ? { correct: true }
            : {
                correct: false,
                mistakes: totalMistakes,
                rules: Array.from(allRules),
              };

        const state: TakeEvaluationState = {
          surah,
          ayah: primaryRecord.ayah,
          fromAyah,
          toAyah,
          heardText: finalText,
          clipName,
          contextName,
          preset: activePreset,
          result: primaryRecord.result,
          ayahResults,
          calibrationStatus,
          flaggedWordCount: flaggedWords.size,
        };
        setLastTake(state);

        return {
          state,
          fromAyah,
          toAyah,
          outcome: overallOutcome,
          perAyah: perAyahOutcome,
        };
      } catch {
        return { state: null, fromAyah: startAyah, toAyah: startAyah };
      } finally {
        setEvaluating(false);
      }
    },
    [],
  );

  // Derived per-word feedback map updating instantaneously when preset changes
  const wordFeedbackState = useMemo(() => {
    const byWordKey: Record<string, WordFeedbackItem> = {};
    const byAyah: Record<number, AyahFeedbackSummary> = {};
    let matchedCount = 0;
    let warningCount = 0;
    let missedCount = 0;

    if (!lastTake) {
      return { byWordKey, byAyah, matchedCount, warningCount, missedCount };
    }

    for (const rec of lastTake.ayahResults) {
      const summary = summarizeAyahFeedback({
        ayah: rec.ayah,
        refWordCount: rec.refWordCount,
        displayWordCount: rec.displayWordCount,
        result: rec.result,
        preset,
        calibrationStatus: rec.calibrationStatus,
        isCompleteAyah: rec.isCompleteAyah,
      });
      byAyah[rec.ayah] = summary;
      matchedCount += summary.matchedCount;
      warningCount += summary.warningCount;
      missedCount += summary.missedCount;
      Object.assign(byWordKey, summary.words);
    }

    return { byWordKey, byAyah, matchedCount, warningCount, missedCount };
  }, [lastTake, preset]);

  const toDisplayTrackingSnapshot = useCallback((state: LiveAlignState): LiveTrackingSnapshot => {
    const refCount = refCountByAyahRef.current.get(state.activeAyah) ?? 1;
    const dispCount = displayCountByAyahRef.current.get(state.activeAyah) ?? refCount;
    const dispWordIdx = mapRefWordToDisplayWordIndex(state.activeWordIndex, refCount, dispCount);

    const mappedSkipped = state.skippedWordKeys.map((k) => {
      const [aStr, wStr] = k.split(':');
      const aNum = Number(aStr);
      const wNum = Number(wStr);
      const rc = refCountByAyahRef.current.get(aNum) ?? 1;
      const dc = displayCountByAyahRef.current.get(aNum) ?? rc;
      return `${aNum}:${mapRefWordToDisplayWordIndex(wNum, rc, dc)}`;
    });

    const mappedCommitted: Record<string, LiveWordMatchStatus> = {};
    for (const entry of Object.values(state.committedWords)) {
      const rc = refCountByAyahRef.current.get(entry.ayah) ?? 1;
      const dc = displayCountByAyahRef.current.get(entry.ayah) ?? rc;
      const dIdx = mapRefWordToDisplayWordIndex(entry.wordIndex, rc, dc);
      mappedCommitted[`${entry.ayah}:${dIdx}`] = entry.status;
    }

    return {
      activeAyah: state.activeAyah,
      activeWordIndex: dispWordIdx,
      activeWordKey: `${state.activeAyah}:${dispWordIdx}`,
      subwordProgress: state.subwordProgress,
      skippedWordKeys: mappedSkipped,
      committedWords: mappedCommitted,
      lastActivityAtMs: lastActivityAtRef.current,
      reanchored: state.reanchored,
      visitedAyahs: state.visitedAyahs,
    };
  }, []);

  const closeActiveSession = useCallback(async () => {
    if (closingSessionRef.current) {
      await closingSessionRef.current.catch(() => {});
      return;
    }

    const job = (async () => {
      // Cancel any running silent self-check first so the model slot is guaranteed free
      selfCheckCancelRef.current = true;
      const scSession = selfCheckSessionRef.current;
      selfCheckSessionRef.current = null;
      if (scSession) {
        await scSession.cancel().catch(() => {});
      }

      if (micRef.current) {
        micRef.current.close();
        micRef.current = null;
      }
      audioEnergyRef.current = 0;

      const active = sessionRef.current;
      sessionRef.current = null;
      const pendingFinish = finishPromiseRef.current;
      finishPromiseRef.current = null;

      if (active) {
        try {
          if (pendingFinish) {
            await pendingFinish;
          } else {
            await active.cancel();
          }
        } catch {
          // ignore if session already ended cleanly
        }
      } else if (pendingFinish) {
        await pendingFinish.catch(() => {});
      }
    })();

    closingSessionRef.current = job;
    try {
      await job;
    } finally {
      if (closingSessionRef.current === job) {
        closingSessionRef.current = null;
      }
    }
  }, []);

  const runTake = useCallback(
    async (opts: {
      surah: number;
      ayah: number;
      startWordIndex?: number;
      verses?: AyahVerse[];
      from?: TajweedClip;
    }) => {
      if (listening) return null;
      await closeActiveSession();
      setError(null);
      setHeardText('');
      setSettledTokens([]);
      setPendingTokens([]);
      setIsFinal(false);
      setLastTake(null);

      try {
        cancelBeforeOpenRef.current = false;
        finishPromiseRef.current = null;
        if (!opts.from) {
          setListening(true);
          setActiveSource('mic');
        }
        const { client, model } = await ensureReady();

        if (cancelBeforeOpenRef.current) {
          setListening(false);
          setActiveSource(null);
          return null;
        }

        // Prepare phonetic reference timeline across the active Mushaf page/window
        const refEntries = await loadAyahReferencesForRange(
          model,
          opts.surah,
          opts.ayah,
          opts.verses,
        );
        if (cancelBeforeOpenRef.current) {
          setListening(false);
          setActiveSource(null);
          return null;
        }

        displayCountByAyahRef.current.clear();
        refCountByAyahRef.current.clear();
        for (const e of refEntries) {
          displayCountByAyahRef.current.set(e.ayah, e.displayWordCount);
          refCountByAyahRef.current.set(e.ayah, e.refWords.length);
        }

        const timeline = buildPhonemeTimeline(
          refEntries.map((e) => ({
            ayah: e.ayah,
            words: e.refWords,
            crossAyah: e.crossAyah,
          })),
        );
        timelineRef.current = timeline;
        const initAlign = createInitialAlignState(
          timeline,
          opts.ayah,
          opts.startWordIndex ?? 0,
        );
        alignStateRef.current = initAlign;
        lastActivityAtRef.current = Date.now();
        lastTokenSignatureRef.current = '';
        setTracking(toDisplayTrackingSnapshot(initAlign));

        setListening(true);
        setActiveSource(opts.from ? 'clip' : 'mic');

        audioEnergyRef.current = 0;

        const runContext =
          selectedContextRef.current ??
          selectFastestContext({
            availableContexts: model.contexts ?? [model.defaultContext],
            defaultContext: model.defaultContext,
            chunkMs: (c) => model.chunkMs(c),
            calibrationContexts: model.calibration?.contexts ?? null,
          }).context;
        const runHeads =
          sessionHeadsRef.current.length > 0
            ? sessionHeadsRef.current
            : resolveSessionHeads(model.heads?.map((h) => h.name));
        lastRunContextRef.current = runContext;

        let mic: Microphone | null = null;
        let session: TajweedSession;

        if (opts.from) {
          session = await model.listen({
            from: opts.from,
            context: runContext,
            heads: runHeads,
            pace: 'fast',
            backend: 'cpu',
          });
        } else {
          mic = await Microphone.open();
          micRef.current = mic;
          if (cancelBeforeOpenRef.current) {
            mic.close();
            micRef.current = null;
            setListening(false);
            setActiveSource(null);
            return null;
          }
          session = model.session({
            context: runContext,
            sampleRate: Math.round(mic.sampleRate),
            heads: runHeads,
            endOnSilenceMs: 0,
            backend: 'auto',
          });
        }

        sessionRef.current = session;
        if (cancelBeforeOpenRef.current) {
          if (mic) {
            mic.close();
            micRef.current = null;
          }
          await session.cancel().catch(() => {});
          sessionRef.current = null;
          audioEnergyRef.current = 0;
          setListening(false);
          setActiveSource(null);
          return null;
        }

        // Pump single OS microphone stream at ~50Hz & measure true instantaneous RMS loudness
        const micPumpPromise = mic
          ? (async () => {
              try {
                for await (const block of mic.samples()) {
                  if (cancelBeforeOpenRef.current || sessionRef.current !== session) break;
                  let sumSq = 0;
                  for (let i = 0; i < block.length; i += 1) {
                    const s = block[i];
                    sumSq += s * s;
                  }
                  const rms = Math.sqrt(sumSq / Math.max(1, block.length));
                  const db = 20 * Math.log10(Math.max(1e-5, rms));
                  audioEnergyRef.current = Math.max(0, Math.min(1, (db + 52) / 36));
                  try {
                    session.push(block);
                  } catch {
                    break;
                  }
                }
              } finally {
                audioEnergyRef.current = 0;
              }
            })()
          : Promise.resolve();

        let latestText = '';
        for await (const chunk of session.chunks) {
          if (opts.from) {
            audioEnergyRef.current = chunk.speech ? 0.72 : 0.12;
          }
          latestText = chunk.decoded.text;
          const sig = `${chunk.decoded.settled}:${chunk.decoded.tokens.length}:${latestText.length}`;
          if (sig !== lastTokenSignatureRef.current) {
            lastTokenSignatureRef.current = sig;
            lastActivityAtRef.current = Date.now();
          }
          setHeardText(latestText);
          setSettledTokens(chunk.decoded.tokens.slice(0, chunk.decoded.settled));
          setPendingTokens(chunk.decoded.tokens.slice(chunk.decoded.settled));
          setIsFinal(chunk.decoded.isFinal);

          if (timelineRef.current && alignStateRef.current && timelineRef.current.words.length > 0) {
            const nextAlign = alignStreamingTake(
              timelineRef.current,
              alignStateRef.current,
              chunk.decoded.tokens,
              chunk.decoded.settled,
              { isFinal: chunk.decoded.isFinal },
            );
            alignStateRef.current = nextAlign;
            setTracking(toDisplayTrackingSnapshot(nextAlign));
          }
        }

        if (mic) {
          mic.close();
          micRef.current = null;
        }
        await micPumpPromise;
        audioEnergyRef.current = 0;

        if (!finishPromiseRef.current) {
          finishPromiseRef.current = session.finish();
        }
        const wholeHeads = await finishPromiseRef.current;
        finishPromiseRef.current = null;
        sessionRef.current = null;
        setListening(false);
        setActiveSource(null);

        const finalAlign = alignStateRef.current;
        const evalResult = await evaluateWholeTake({
          model,
          heads: wholeHeads,
          surah: opts.surah,
          startAyah: opts.ayah,
          visitedAyahs: finalAlign?.visitedAyahs ?? [opts.ayah],
          ayahSpansMs: finalAlign?.ayahSpansMs ?? {},
          finalAlign,
          contextNameUsed:
            lastRunContextRef.current ??
            selectedContextRef.current ??
            model.defaultContext,
          finalText: latestText,
          clipName: opts.from ? opts.from.name : null,
          activePreset: preset,
          includeUnverified: optInUnverified,
          verses: opts.verses,
        });

        // Report recited ayah range cleanly (with calibrated outcome when available)
        try {
          if (evalResult.outcome) {
            session.reportRecited(opts.surah, evalResult.fromAyah, evalResult.toAyah, {
              outcome: evalResult.outcome,
              perAyah: evalResult.perAyah,
            });
          } else {
            session.reportRecited(opts.surah, evalResult.fromAyah, evalResult.toAyah);
          }
        } catch {
          // ignore if reporting window expired
        }

        const diag = await client.diagnose().catch(() => null);
        if (diag) setDiagnosis(diag);

        return { text: latestText, diagnosis: diag };
      } catch (err) {
        if (micRef.current) {
          micRef.current.close();
          micRef.current = null;
        }
        audioEnergyRef.current = 0;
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
    [
      closeActiveSession,
      ensureReady,
      evaluateWholeTake,
      listening,
      loadAyahReferencesForRange,
      optInUnverified,
      preset,
      runOriginCheck,
      toDisplayTrackingSnapshot,
    ],
  );

  const setManualCursor = useCallback((ayah: number, wordIndex: number) => {
    setTracking({
      activeAyah: ayah,
      activeWordIndex: wordIndex,
      activeWordKey: `${ayah}:${wordIndex}`,
      subwordProgress: 0.16,
      skippedWordKeys: [],
      committedWords: {},
      lastActivityAtMs: 0,
      reanchored: false,
      visitedAyahs: [ayah],
    });
  }, []);

  const clearFeedback = useCallback(() => {
    setLastTake(null);
    setHeardText('');
    setSettledTokens([]);
    setPendingTokens([]);
    setIsFinal(false);
    setTracking((prev) =>
      prev
        ? {
            ...prev,
            skippedWordKeys: [],
            committedWords: {},
            reanchored: false,
          }
        : null,
    );
  }, []);

  const stop = useCallback(async () => {
    cancelBeforeOpenRef.current = true;
    if (micRef.current) {
      micRef.current.close();
      micRef.current = null;
    }
    audioEnergyRef.current = 0;
    const s = sessionRef.current;
    if (!s) {
      setListening(false);
      setActiveSource(null);
      return;
    }
    try {
      if (!finishPromiseRef.current) {
        finishPromiseRef.current = s.finish();
      }
      await finishPromiseRef.current;
    } catch {
      // ignore if already ended
    }
  }, []);

  const cancel = useCallback(async () => {
    cancelBeforeOpenRef.current = true;
    if (micRef.current) {
      micRef.current.close();
      micRef.current = null;
    }
    audioEnergyRef.current = 0;
    const s = sessionRef.current;
    if (!s) {
      setListening(false);
      setActiveSource(null);
      return;
    }
    try {
      await s.cancel();
    } catch {
      // ignore
    }
    finishPromiseRef.current = null;
    sessionRef.current = null;
    setListening(false);
    setActiveSource(null);
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && sessionRef.current) {
        void stop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [stop]);

  // Silent background self-check: runs sampleClips[0] once when ready & idle to verify
  // calibration integrity, context chunkMs, latency, and client.diagnose() in console.
  // Yields immediately if the user starts reciting.
  useEffect(() => {
    if (status !== 'ready') return;
    if (selfCheckRanRef.current) return;
    if (listening || sessionRef.current) return;
    const client = clientRef.current;
    const model = modelRef.current;
    const clip = sampleClips[0];
    if (!client || !model || !clip) return;

    selfCheckRanRef.current = true;
    selfCheckCancelRef.current = false;

    const timer = window.setTimeout(() => {
      if (selfCheckCancelRef.current || sessionRef.current) return;

      void (async () => {
        const startedAt = performance.now();
        let firstChunkMs: number | null = null;
        let lastText = '';
        const ctxName = selectedContextRef.current ?? model.defaultContext;
        const ctxChunkMs = selectedChunkMsRef.current;
        let session: TajweedSession | null = null;

        try {
          session = await model.listen({
            from: clip,
            context: ctxName,
            heads: sessionHeadsRef.current,
            pace: 'fast',
            backend: 'cpu',
          });
          selfCheckSessionRef.current = session;

          if (selfCheckCancelRef.current) {
            await session.cancel().catch(() => {});
            selfCheckSessionRef.current = null;
            return;
          }

          for await (const chunk of session.chunks) {
            if (selfCheckCancelRef.current) break;
            if (firstChunkMs === null) {
              firstChunkMs = Math.round(performance.now() - startedAt);
            }
            lastText = chunk.decoded.text;
          }

          if (selfCheckCancelRef.current) {
            await session.cancel().catch(() => {});
            selfCheckSessionRef.current = null;
            return;
          }

          await session.finish().catch(() => {});
          selfCheckSessionRef.current = null;
          const totalDurationMs = Math.round(performance.now() - startedAt);

          const diag = await client.diagnose().catch(() => null);
          if (diag) setDiagnosis(diag);

          const calData = model.calibration
            ? (model.calibration.json as unknown as CalibrationData)
            : null;
          const resolvedCal = readCalibrationContext(calData, ctxName);
          const calChecks = resolvedCal ? summarizeCalibrationStatuses(resolvedCal.context) : null;

          const report: SelfCheckReport = {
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
          setSelfCheck(report);

          console.log('[QuranLab Self-Check] status:', report.passed ? 'OK' : 'WARN', {
            clip: report.clipName,
            context: report.context,
            chunkMs: report.chunkMs,
            firstChunkLatencyMs: report.firstChunkLatencyMs,
            totalDurationMs: report.totalDurationMs,
            calibrationSha256: report.calibrationSha256,
            calibrationContextFound: report.calibrationContextFound,
            calibrationChecks: report.calibrationChecks,
            diagnose: diag
              ? {
                  sdk: diag.sdk,
                  model: diag.model,
                  context: diag.context,
                  backend: diag.backend?.name ?? null,
                  droppedChunks: diag.droppedChunks,
                  lastError: diag.lastError,
                }
              : null,
          });
        } catch (err) {
          if (session) {
            await session.cancel().catch(() => {});
          }
          selfCheckSessionRef.current = null;
          if (!selfCheckCancelRef.current) {
            console.warn('[QuranLab Self-Check] skipped:', err instanceof Error ? err.message : String(err));
          }
        }
      })();
    }, 350);

    return () => {
      window.clearTimeout(timer);
    };
  }, [listening, sampleClips, status]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (sampleRanRef.current) return;
    if (status !== 'ready') return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('quranlab-sample')) return;
    const clip = sampleClips[0];
    if (!clip) return;

    sampleRanRef.current = true;
    selfCheckRanRef.current = true;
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

  const readinessPhase: EngineReadinessPhase = listening
    ? 'listening'
    : evaluating
      ? 'processing'
      : status === 'loading' || status === 'idle'
        ? 'loading'
        : status === 'error'
          ? 'error'
          : 'ready';
  const readinessLabelAr = formatReadinessLabelAr(readinessPhase);

  return {
    status,
    readinessPhase,
    readinessLabelAr,
    loadingLabel,
    downloadProgress,
    error,
    originCheck,
    diagnosis,
    sampleClips,
    modelInfo,
    selfCheck,
    listening,
    activeSource,
    evaluating,
    heardText,
    settledTokens,
    pendingTokens,
    isFinal,
    tracking,
    lastTake,
    wordFeedbackState,
    sampleAutoResult,
    preset,
    setPreset,
    optInUnverified,
    setOptInUnverified,
    setManualCursor,
    clearFeedback,
    startMic: (surah: number, ayah: number, verses?: AyahVerse[], startWordIndex?: number) =>
      runTake({ surah, ayah, verses, startWordIndex }),
    playSampleClip: (
      surah: number,
      ayah: number,
      clip?: TajweedClip,
      verses?: AyahVerse[],
      startWordIndex?: number,
    ) => {
      const target = clip ?? sampleClips[0];
      if (!target) return Promise.resolve(null);
      return runTake({ surah, ayah, verses, startWordIndex, from: target });
    },
    stop,
    cancel,
    refreshDiagnosis,
    retryInit: () => ensureReady(),
    audioEnergyRef,
  };
}
