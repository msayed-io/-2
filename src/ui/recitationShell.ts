import { useCallback, useRef, useState } from 'react';
import type { AyahVerse } from '../data/quranLoader';

export type EngineReadinessPhase = 'waiting_for_package';
export type SitePreset = 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';
export type StreamingContextMode = 'accurate' | 'fast';
export type LiveWordMatchStatus = 'matched' | 'warning' | 'missed';

export interface LiveTrackingSnapshot {
  activeAyah: number;
  activeWordIndex: number;
  activeWordKey: string;
  committedWords: Record<string, LiveWordMatchStatus>;
  visitedAyahs: number[];
  estimatedTransitionMs: number;
  lastActivityAtMs?: number;
  subwordProgress?: number;
}

export interface WordFeedbackNote {
  titleAr: string;
  detailAr: string;
  ruleCategory?: string | null;
  unverified?: boolean;
}

export interface AcousticInsight {
  durationMs: number | null;
  totalPhonemes: number;
  alignedPhonemes: number;
  maddTelemetry: Array<{ maddClass: string; measuredCount: number | null; ratioToShortVowel: number | null }>;
}

export interface WordFeedbackItem {
  status: LiveWordMatchStatus;
  notes: WordFeedbackNote[];
  acousticInsight?: AcousticInsight;
}

export interface MasterySummary {
  weakSpots: Array<{ wordKey: string; ayah: number; wordIndex: number; text?: string; reason?: string; detailAr?: string }>;
  accuracyPct: number;
  matchedCount: number;
  missedCount: number;
  hintsCount: number;
  tajweedWarningsCount: number;
  ayahsRecited: number;
  totalEvaluatedWords: number;
  reviewItems: Array<{ wordKey: string; ayah: number; text?: string; reason: string; detailAr?: string }>;
}

export interface HifdhSessionSummary extends MasterySummary {}
export interface ModelDownloadInfo { state: 'checking' | 'needs_download' | 'downloading' | 'warming' | 'ready' | 'error'; percent: number; bytesDone: number; bytesTotal: number; storedBytes: number; error?: string | null }
export interface OriginCheckResult { ok: boolean; messageAr: string; checkedAt?: string }
export interface SelfCheckReport { ok: boolean; messageAr: string; checks?: Array<{ name: string; ok: boolean; detail?: string }> }
export interface TajweedDiagnosis { status: string; messageAr: string }
export interface ModelRuntimeInfo { status: string; messageAr: string }

export const PRESET_LABELS_AR: Record<SitePreset, { title: string }> = {
  strict: { title: 'صارم' }, balanced: { title: 'متوازن' }, sensitive: { title: 'حساس' }, very_sensitive: { title: 'حساس جداً' },
};
export const PAUSE_PROMPT_MS = 1800;
export const MADD_CLASS_LABELS_AR: Record<string, string> = { natural: 'مد طبيعي', wajib: 'مد واجب', jaiz: 'مد جائز', lazim: 'مد لازم' };

export function formatAyahCountAr(value: number): string { return `${toArabicIndic(value)} آية`; }

export function toArabicIndic(value: number | string): string {
  return String(value).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] ?? d);
}

export function resolveCapsuleActiveWordKey(params: { tracking: Pick<LiveTrackingSnapshot, 'activeWordKey' | 'activeAyah'> | null; verses: ReadonlyArray<{ ayah: number }>; selectedAyah: number }): string | null {
  const { tracking, verses, selectedAyah } = params;
  if (tracking?.activeWordKey && verses.some((v) => v.ayah === tracking.activeAyah)) return tracking.activeWordKey;
  const ayah = verses.some((v) => v.ayah === selectedAyah) ? selectedAyah : verses[0]?.ayah;
  return ayah === undefined ? null : `${ayah}:0`;
}

export function resolveCapsuleTransitionMs(tracking: Pick<LiveTrackingSnapshot, 'estimatedTransitionMs'> | null): number {
  const ms = tracking?.estimatedTransitionMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.max(60, Math.min(220, Math.round(ms))) : 115;
}

export function resolveSafeAutoPageTarget(..._args: unknown[]): number | null { return null; }
export function shouldShowPausePrompt(..._args: unknown[]): boolean { return false; }
export function findNextHiddenWordKey(..._args: unknown[]): string | null { return null; }
export function buildHifdhSummary(..._args: unknown[]): HifdhSessionSummary {
  return { weakSpots: [], accuracyPct: 0, matchedCount: 0, missedCount: 0, hintsCount: 0, tajweedWarningsCount: 0, ayahsRecited: 0, totalEvaluatedWords: 0, reviewItems: [] };
}

export function useRecitationShell() {
  const audioEnergyRef = useRef(0);
  const [preset, setPreset] = useState<SitePreset>('balanced');
  const [contextMode, setContextMode] = useState<StreamingContextMode>('accurate');
  const [optInUnverified, setOptInUnverified] = useState(false);
  const [includeExperimentalTajweed, setIncludeExperimentalTajweed] = useState(false);
  const [heardText] = useState('');
  const [error] = useState<string | null>(null);
  const noop = useCallback((..._args: unknown[]) => {}, []);
  const shellInfo: ModelDownloadInfo = { state: 'needs_download', percent: 0, bytesDone: 0, bytesTotal: 0, storedBytes: 0 };
  return {
    status: 'idle' as string, readinessPhase: 'waiting_for_package' as EngineReadinessPhase, readinessLabelAr: 'في انتظار الحزمة الرسمية',
    listening: false, evaluating: false, audioEnergyRef, activeSource: null, tracking: null as LiveTrackingSnapshot | null,
    wordFeedbackState: { byWordKey: {} as Record<string, WordFeedbackItem> }, masterySummary: null as MasterySummary | null,
    modelDownload: shellInfo, modelInfo: { status: 'waiting', messageAr: 'لم تُوصل الحزمة الرسمية بعد' } as ModelRuntimeInfo,
    diagnosis: { status: 'waiting', messageAr: 'التشخيص متاح بعد تركيب الحزمة الرسمية' } as TajweedDiagnosis,
    originCheck: null as OriginCheckResult | null, selfCheck: null as SelfCheckReport | null, sampleClips: [] as string[],
    preset, contextMode, optInUnverified, includeExperimentalTajweed, heardText, error,
    setPreset, setContextMode, setOptInUnverified, setIncludeExperimentalTajweed,
    stop: noop, retryInit: noop, clearFeedback: noop, dismissWordFeedback: noop,
    setManualCursor: noop, setVerseAudioPlaying: noop, warmAyahReferences: noop, refreshDiagnosis: async () => {}, runSelfCheck: async () => {}, playSampleClip: async (_s: number, _a: number, _c: string, _v: AyahVerse[]) => {},
  };
}
