import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ChapterMeta } from '../data/quranLoader';
import { formatAyahCountAr, toArabicIndic } from '../engine/labelsAr';

interface SurahIndexViewProps {
  chapters: ChapterMeta[];
  selectedSurah: number;
  currentPage?: number;
  onSelectSurah: (id: number) => void;
  onSelectPage?: (page: number) => void;
}

export function SurahIndexView({
  chapters,
  selectedSurah,
  currentPage,
  onSelectSurah,
  onSelectPage,
}: SurahIndexViewProps) {
  const [query, setQuery] = useState('');
  const [pageInput, setPageInput] = useState(() => (currentPage ? String(currentPage) : ''));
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

  const handlePageJump = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSelectPage) return;
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 604) {
      onSelectPage(parsed);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-bold text-[#141413] dark:text-[#F5F2EA]">
            فهرس السور
          </h1>
          <p className="mt-1 text-xs text-[#6B655B] dark:text-white/55">
            ١١٤ سورة بالرسم العثماني (حفص عن عاصم) — اختر السورة أو رقم الصفحة (١–٦٠٤).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onSelectPage && (
            <form onSubmit={handlePageJump} className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={604}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                placeholder="صفحة ١–٦٠٤"
                aria-label="الانتقال إلى رقم الصفحة"
                data-testid="mushaf-page-jump-input"
                className="w-28 rounded-full border border-black/10 bg-black/[0.04] px-3 py-2 text-xs text-[#141413] placeholder:text-[#6B655B]/70 dark:border-white/12 dark:bg-white/[0.06] dark:text-[#F5F2EA] dark:placeholder:text-white/40"
              />
              <button
                type="submit"
                data-testid="mushaf-page-jump-submit"
                className="rounded-full border border-black/10 bg-black/[0.06] px-3 py-2 text-xs font-semibold text-[#141413] hover:bg-black/10 dark:border-white/12 dark:bg-white/[0.08] dark:text-[#F5F2EA] dark:hover:bg-white/14"
              >
                انتقال
              </button>
            </form>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B655B] dark:text-white/45" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث باسم السورة أو رقمها..."
              aria-label="ابحث باسم السورة أو رقمها"
              className="w-56 rounded-full border border-black/10 bg-black/[0.04] py-2 pr-9 pl-4 text-xs text-[#141413] placeholder:text-[#6B655B]/70 dark:border-white/12 dark:bg-white/[0.06] dark:text-[#F5F2EA] dark:placeholder:text-white/40"
            />
          </div>

          <div className="flex items-center gap-1 rounded-full border border-black/10 bg-black/[0.04] p-1 dark:border-white/12 dark:bg-white/[0.06]">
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
                className={`rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  filter === id
                    ? 'bg-[#141416] text-white dark:bg-white dark:text-[#141416]'
                    : 'text-[#6B655B] hover:text-[#141413] dark:text-white/60 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-black/10 bg-black/[0.03] py-12 text-center text-sm text-[#6B655B] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/55">
          لا توجد سورة مطابقة لعبارة البحث.
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((ch) => {
            const isSelected = ch.id === selectedSurah;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => onSelectSurah(ch.id)}
                className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-right transition-colors ${
                  isSelected
                    ? 'border-[#141416]/40 bg-black/[0.07] dark:border-white/40 dark:bg-white/[0.12]'
                    : 'border-black/8 bg-black/[0.02] hover:bg-black/[0.05] dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.07]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="tabular-nums flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-xs font-semibold text-[#141413] dark:bg-white/10 dark:text-white/90">
                    {toArabicIndic(ch.id)}
                  </span>
                  <div>
                    <div className="font-uthmani text-xl leading-snug text-[#141413] dark:text-[#F5F2EA]">
                      {ch.nameArabic}
                    </div>
                    <div className="text-[11px] text-[#6B655B] dark:text-white/55">
                      {ch.revelationPlace === 'makkah' ? 'مكية' : 'مدنية'} ·{' '}
                      {formatAyahCountAr(ch.versesCount)}
                    </div>
                  </div>
                </div>
                <span className="tabular-nums text-[11px] text-[#6B655B] dark:text-white/45">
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
