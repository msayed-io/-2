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
          <h1 className="text-2xl font-bold text-[#13201C] dark:text-[#F0EDE5]">
            فهرس سور القرآن الكريم
          </h1>
          <p className="mt-1 text-sm text-[#55635D] dark:text-[#9CB0A8]">
            ١١٤ سورة بالرسم العثماني الموثّق لرواية حفص عن عاصم — اختر السورة للانتقال للتلاوة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#66746E]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث باسم السورة أو رقمها..."
              aria-label="ابحث باسم السورة أو رقمها"
              className="w-60 rounded-lg border border-[#13201C]/15 bg-white py-2 pr-9 pl-3 text-sm text-[#13201C] placeholder:text-[#7D8C86] dark:border-white/15 dark:bg-[#141D1A] dark:text-[#F0EDE5]"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#F2EFE9] p-1 dark:bg-white/5">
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
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  filter === id
                    ? 'bg-white text-[#13201C] shadow-xs dark:bg-[#23332E] dark:text-[#F0EDE5]'
                    : 'text-[#55635D] hover:text-[#13201C] dark:text-[#9CB0A8]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-[#13201C]/10 bg-white py-14 text-center text-sm text-[#55635D] dark:border-white/10 dark:bg-[#141D1A] dark:text-[#9CB0A8]">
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
                className={`flex items-center justify-between gap-4 rounded-xl border p-4 text-right transition-colors ${
                  isSelected
                    ? 'border-[#0F5A45] bg-[#0F5A45]/6 dark:border-[#53B694] dark:bg-[#46A887]/12'
                    : 'border-[#13201C]/10 bg-white hover:bg-[#FAF8F4] dark:border-white/10 dark:bg-[#141D1A] dark:hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <span className="tabular-nums flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#F2EFE9] text-sm font-semibold text-[#0F4C3A] dark:bg-white/8 dark:text-[#7CD0B1]">
                    {toArabicIndic(ch.id)}
                  </span>
                  <div>
                    <div className="font-uthmani text-xl text-[#13201C] dark:text-[#F0EDE5]">
                      {ch.nameArabic}
                    </div>
                    <div className="mt-0.5 text-xs text-[#66746E] dark:text-[#9CB0A8]">
                      {ch.revelationPlace === 'makkah' ? 'مكية' : 'مدنية'} ·{' '}
                      {formatAyahCountAr(ch.versesCount)}
                    </div>
                  </div>
                </div>
                <span className="tabular-nums text-xs text-[#74827C] dark:text-[#8CA098]">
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
