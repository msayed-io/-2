import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChapterMeta } from '../data/quranLoader';

export type ReciterId = 'husary' | 'minshawy' | 'minshawy_mujawwad' | 'husary_muallim';

export interface ReciterProfile {
  id: ReciterId;
  nameAr: string;
  styleAr: string;
  everyAyahFolder: string;
  islamicNetworkSlug?: string;
  islamicNetworkBitrate?: 64 | 128;
}

export const RECITERS: readonly ReciterProfile[] = [
  {
    id: 'husary',
    nameAr: 'محمود خليل الحصري',
    styleAr: 'المرتّل (حفص عن عاصم)',
    everyAyahFolder: 'Husary_128kbps',
    islamicNetworkSlug: 'ar.husary',
    islamicNetworkBitrate: 128,
  },
  {
    id: 'minshawy',
    nameAr: 'محمد صديق المنشاوي',
    styleAr: 'المرتّل (حفص عن عاصم)',
    everyAyahFolder: 'Minshawy_Murattal_128kbps',
    islamicNetworkSlug: 'ar.minshawi',
    islamicNetworkBitrate: 128,
  },
  {
    id: 'minshawy_mujawwad',
    nameAr: 'محمد صديق المنشاوي',
    styleAr: 'المجوّد',
    everyAyahFolder: 'Minshawy_Mujawwad_192kbps',
    islamicNetworkSlug: 'ar.minshawimujawwad',
    islamicNetworkBitrate: 64,
  },
  {
    id: 'husary_muallim',
    nameAr: 'محمود خليل الحصري',
    styleAr: 'المعلّم',
    everyAyahFolder: 'Husary_Muallim_128kbps',
    islamicNetworkSlug: 'ar.husary',
    islamicNetworkBitrate: 128,
  },
] as const;

export const DEFAULT_RECITER_ID: ReciterId = 'husary';

const RECITER_STORAGE_KEY = 'murattal-reciter';

export function readStoredReciterId(): ReciterId {
  try {
    const val = localStorage.getItem(RECITER_STORAGE_KEY);
    if (
      val === 'husary' ||
      val === 'minshawy' ||
      val === 'minshawy_mujawwad' ||
      val === 'husary_muallim'
    ) {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_RECITER_ID;
}

export function saveStoredReciterId(id: ReciterId): void {
  try {
    localStorage.setItem(RECITER_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export function getReciterProfile(id: ReciterId): ReciterProfile {
  return RECITERS.find((r) => r.id === id) ?? RECITERS[0];
}

export function formatSurahAyahCode(surah: number, ayah: number): string {
  const s = String(Math.max(1, Math.trunc(surah))).padStart(3, '0');
  const a = String(Math.max(1, Math.trunc(ayah))).padStart(3, '0');
  return `${s}${a}`;
}

export function computeGlobalAyahNumber(
  surah: number,
  ayah: number,
  chapters: readonly Pick<ChapterMeta, 'id' | 'versesCount'>[],
): number | null {
  if (!chapters || chapters.length === 0) return null;
  let offset = 0;
  for (const ch of chapters) {
    if (ch.id < surah) {
      offset += ch.versesCount;
    } else if (ch.id === surah) {
      if (ayah < 1 || ayah > ch.versesCount) return null;
      return offset + ayah;
    }
  }
  return null;
}

export function getAyahAudioUrls(
  reciterId: ReciterId,
  surah: number,
  ayah: number,
  chapters: readonly Pick<ChapterMeta, 'id' | 'versesCount'>[] = [],
): string[] {
  const profile = getReciterProfile(reciterId);
  const code = formatSurahAyahCode(surah, ayah);
  const urls: string[] = [`https://everyayah.com/data/${profile.everyAyahFolder}/${code}.mp3`];

  if (profile.id === 'husary_muallim') {
    urls.push(`https://everyayah.com/data/Husary_128kbps/${code}.mp3`);
  }

  const globalNum = computeGlobalAyahNumber(surah, ayah, chapters);
  if (globalNum !== null && profile.islamicNetworkSlug) {
    const br = profile.islamicNetworkBitrate ?? 128;
    urls.push(
      `https://cdn.islamic.network/quran/audio/${br}/${profile.islamicNetworkSlug}/${globalNum}.mp3`,
    );
  }

  const proxyParams = new URLSearchParams({
    reciter: profile.id,
    surah: String(Math.max(1, Math.trunc(surah))),
    ayah: String(Math.max(1, Math.trunc(ayah))),
  });
  if (globalNum !== null) {
    proxyParams.set('global', String(globalNum));
  }
  urls.push(`/api/ayah-audio?${proxyParams.toString()}`);

  return urls;
}

/**
 * Coordination with the recitation engine: the engine's rule is «no audio while listening».
 * `onBeforePlay` runs before a reciter clip starts (it may end the open microphone take and
 * returns a promise that resolves once the take is closed); `onPlaybackStopped` runs when the
 * clip ends, is stopped by the user, or fails, so listening can resume cleanly.
 */
export interface AyahAudioHooks {
  onBeforePlay?: () => void | Promise<void>;
  onPlaybackStopped?: (reason: 'ended' | 'stopped' | 'error') => void;
}

export function useAyahAudioPlayer(
  chapters: readonly ChapterMeta[],
  reciterId: ReciterId,
  hooks?: AyahAudioHooks,
) {
  const [playingAyahKey, setPlayingAyahKey] = useState<string | null>(null);
  const [loadingAyahKey, setLoadingAyahKey] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const fallbackQueueRef = useRef<string[]>([]);
  const hooksRef = useRef<AyahAudioHooks | undefined>(hooks);
  hooksRef.current = hooks;

  const notifyPlaybackStopped = useCallback((reason: 'ended' | 'stopped' | 'error') => {
    hooksRef.current?.onPlaybackStopped?.(reason);
  }, []);

  const cleanupAudio = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.onplaying = null;
      el.onwaiting = null;
      el.onended = null;
      el.onerror = null;
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
  }, []);

  const stop = useCallback(() => {
    const wasActive = activeKeyRef.current !== null || fallbackQueueRef.current.length > 0;
    activeKeyRef.current = null;
    fallbackQueueRef.current = [];
    cleanupAudio();
    setPlayingAyahKey(null);
    setLoadingAyahKey(null);
    if (wasActive) notifyPlaybackStopped('stopped');
  }, [cleanupAudio, notifyPlaybackStopped]);

  const playUrlList = useCallback(
    (key: string, urls: string[]) => {
      if (urls.length === 0) {
        activeKeyRef.current = null;
        setPlayingAyahKey(null);
        setLoadingAyahKey(null);
        setAudioError('تعذر تشغيل التلاوة الصوتية للآية حالياً.');
        return;
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.preload = 'auto';
      }

      const [nextUrl, ...rest] = urls;
      fallbackQueueRef.current = rest;

      const el = audioRef.current;
      el.onplaying = null;
      el.onwaiting = null;
      el.onended = null;
      el.onerror = null;
      el.pause();
      el.src = nextUrl;

      let advancedToFallback = false;
      const tryNextFallback = (fallbackErrMsg: string) => {
        if (activeKeyRef.current !== key || advancedToFallback) return;
        if (fallbackQueueRef.current.length > 0) {
          advancedToFallback = true;
          playUrlList(key, fallbackQueueRef.current);
        } else {
          activeKeyRef.current = null;
          setPlayingAyahKey(null);
          setLoadingAyahKey(null);
          setAudioError(fallbackErrMsg);
          notifyPlaybackStopped('error');
        }
      };

      el.onplaying = () => {
        if (activeKeyRef.current !== key) return;
        setLoadingAyahKey(null);
        setPlayingAyahKey(key);
        setAudioError(null);
      };

      el.onwaiting = () => {
        if (activeKeyRef.current !== key) return;
        setLoadingAyahKey(key);
      };

      el.onended = () => {
        if (activeKeyRef.current !== key) return;
        activeKeyRef.current = null;
        setPlayingAyahKey(null);
        setLoadingAyahKey(null);
        notifyPlaybackStopped('ended');
      };

      el.onerror = () => {
        tryNextFallback('تعذر الاتصال بخادم التلاوة الصوتية؛ تحقّق من الشبكة ثم أعد المحاولة.');
      };

      void el.play().catch((err) => {
        if (activeKeyRef.current !== key) return;
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        if (err instanceof Error && err.name === 'NotAllowedError') {
          activeKeyRef.current = null;
          setPlayingAyahKey(null);
          setLoadingAyahKey(null);
          setAudioError('يرجى الضغط مجدداً للسماح بتشغيل الصوت في المتصفح.');
          notifyPlaybackStopped('error');
          return;
        }
        tryNextFallback('تعذر تشغيل تلاوة الآية الصوتية.');
      });
    },
    [notifyPlaybackStopped],
  );

  const playAyah = useCallback(
    (surah: number, ayah: number) => {
      const key = `${surah}:${ayah}`;
      setAudioError(null);
      activeKeyRef.current = key;
      setLoadingAyahKey(key);
      setPlayingAyahKey(null);

      const startPlayback = () => {
        if (activeKeyRef.current !== key) return; // selection changed meanwhile
        const urls = getAyahAudioUrls(reciterId, surah, ayah, chapters);
        playUrlList(key, urls);
      };

      // Let the engine close any open microphone take before the clip starts.
      const gate = hooksRef.current?.onBeforePlay?.();
      if (gate && typeof (gate as Promise<void>).then === 'function') {
        void (gate as Promise<void>).then(startPlayback, startPlayback);
        return;
      }
      startPlayback();
    },
    [chapters, playUrlList, reciterId],
  );

  const toggleAyah = useCallback(
    (surah: number, ayah: number) => {
      const key = `${surah}:${ayah}`;
      if (activeKeyRef.current === key) {
        stop();
        return;
      }
      playAyah(surah, ayah);
    },
    [playAyah, stop],
  );

  useEffect(() => {
    return () => {
      cleanupAudio();
      audioRef.current = null;
    };
  }, [cleanupAudio]);

  return {
    playingAyahKey,
    loadingAyahKey,
    audioError,
    clearAudioError: () => setAudioError(null),
    playAyah,
    toggleAyah,
    stop,
  };
}
