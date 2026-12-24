import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ChapterMeta } from '../data/quranLoader';
import { formatAyahCountAr, toArabicIndic } from '../engine/labelsAr';

interface SurahIndexViewProps {
  chapters: ChapterMeta[];
  selectedSurah: number;
  onSelectSurah: (id: number) => void;
}

export function SurahIndexView({
  chapters,
  selectedSurah,
  onSelectSurah,
}: SurahIndexViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'makkah' | 'madinah'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chapters.filter((c) => {
      if (filter !== 'all' && c.revelationPlace !== filter) return false;
      if (!q) return true;
      return (
        c.nameArabic.includes(q) ||
        c.nameSimple.toLowerCase().includes(q) ||
        String(c.id) === q
      );
    });
  }, [chapters, filter, query]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display-kufi text-2xl font-bold text-[#8C5A2B] dark:text-[#DEAB65]">
            فهرس سور القرآن الكريم
          </h1>
          <p className="mt-1 text-sm text-[#6B4E2E] dark:text-[#C5D2C9]">
            ١١٤ سورة بالرسم العثماني الموثّق لرواية حفص عن عاصم — اختر السورة للانتقال للتلاوة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B4E2E] dark:text-[#DEAB65]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث باسم السورة أو رقمها..."
              aria-label="ابحث باسم السورة أو رقمها"
              className="w-60 rounded-xl border border-[#8C5A2B]/30 bg-[#FBF3E6] py-2 pr-9 pl-3 text-sm text-[#1C1917] placeholder:text-[#8C5A2B]/60 dark:border-[#DEAB65]/30 dark:bg-[#06201D] dark:text-[#F3E9D6] dark:placeholder:text-[#A8BDB2]"
            />
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-[#8C5A2B]/25 bg-[#EFE7D8] p-1 dark:border-[#DEAB65]/25 dark:bg-[#06201D]">
            {(
              [
                ['all', 'الكل'],
                ['makkah', 'مكية'],
                ['madinah', 'مدنية'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  filter === id
                    ? 'bg-linear-to-b from-[#F0C987] to-[#C8924A] text-[#06201D]'
                    : 'text-[#5E3A0D] hover:text-[#1C1917] dark:text-[#C5D2C9] dark:hover:text-[#F3E9D6]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="mt-10 rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] py-14 text-center text-sm text-[#6B4E2E] dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85 dark:text-[#C5D2C9]">
          لا توجد سورة مطابقة لعبارة البحث.
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((ch) => {
            const isSelected = ch.id === selectedSurah;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => onSelectSurah(ch.id)}
                className={`flex items-center justify-between gap-4 rounded-[16px_16px_6px_6px] border p-4 text-right transition-colors ${
                  isSelected
                    ? 'border-[#8C5A2B] bg-[#DEAB65]/20 dark:border-[#DEAB65] dark:bg-[#DEAB65]/18'
                    : 'border-[#8C5A2B]/20 bg-[#FBF3E6] hover:bg-[#EFE7D8] dark:border-[#DEAB65]/20 dark:bg-[#0C332E]/85 dark:hover:bg-[#0C332E]'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <span className="tabular-nums flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFE7D8] text-sm font-bold text-[#8C5A2B] dark:bg-[#06201D] dark:text-[#DEAB65]">
                    {toArabicIndic(ch.id)}
                  </span>
                  <div>
                    <div className="font-uthmani text-xl text-[#1C1917] dark:text-[#F3E9D6]">
                      {ch.nameArabic}
                    </div>
                    <div className="mt-0.5 text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
                      {ch.revelationPlace === 'makkah' ? 'مكية' : 'مدنية'} ·{' '}
                      {formatAyahCountAr(ch.versesCount)}
                    </div>
                  </div>
                </div>
                <span className="tabular-nums text-xs text-[#6B4E2E] dark:text-[#DEAB65]/80">
                  ص {toArabicIndic(ch.pages[0])}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
