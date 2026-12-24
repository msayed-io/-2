export interface ChapterMeta {
  id: number;
  nameArabic: string;
  nameSimple: string;
  revelationPlace: 'makkah' | 'madinah';
  bismillahPre: boolean;
  versesCount: number;
  pages: [number, number];
}

export interface AyahVerse {
  ayah: number;
  key: string;
  text: string;
}

let chaptersCache: ChapterMeta[] | null = null;
const surahCache = new Map<number, AyahVerse[]>();

export async function loadChapters(): Promise<ChapterMeta[]> {
  if (chaptersCache) return chaptersCache;
  const res = await fetch('/data/chapters.json');
  if (!res.ok) throw new Error('تعذر تحميل فهرس السور.');
  const data = (await res.json()) as ChapterMeta[];
  chaptersCache = data;
  return data;
}

export async function loadSurahVerses(surahId: number): Promise<AyahVerse[]> {
  const existing = surahCache.get(surahId);
  if (existing) return existing;
  const res = await fetch(`/data/surahs/${surahId}.json`);
  if (!res.ok) throw new Error(`تعذر تحميل آيات السورة رقم ${surahId}.`);
  const raw = (await res.json()) as AyahVerse[];
  const cleaned = raw.map((v) => ({
    ayah: v.ayah,
    key: v.key,
    text: v.text.trim(),
  }));
  surahCache.set(surahId, cleaned);
  return cleaned;
}
