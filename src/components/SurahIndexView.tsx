import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpLeft, Search, X } from 'lucide-react';
import type { ChapterMeta } from '../data/quranLoader';
import type { MushafPageIndexEntry } from '../services/MushafLayoutService';
import { formatAyahCountAr, toArabicIndic } from '../ui/recitationShell';
import { buildJuzEntries, chapterMatchesQuery } from '../services/surahIndexUtils';

interface SurahIndexViewProps {
  chapters: ChapterMeta[];
  pageIndex?: MushafPageIndexEntry[];
  selectedSurah: number;
  currentPage?: number;
  onSelectSurah: (id: number) => void;
  onSelectPage?: (page: number) => void;
}

type IndexTab = 'surahs' | 'juz';
type RevelationFilter = 'all' | 'makkah' | 'madinah';

function SurahNumberMark({ num, active }: { num: number; active: boolean }) {
  return (
    <span
      className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center ${
        active ? 'text-white' : 'text-white/85'
      }`}
    >
      <svg
        viewBox="0 0 40 40"
        aria-hidden="true"
        className={`absolute inset-0 h-full w-full ${
          active ? 'text-white/90' : 'text-white/22'
        }`}
      >
        {/* Subtle Islamic 8-point geometric frame (two overlapping squares) */}
        <rect
          x="7.5"
          y="7.5"
          width="25"
          height="25"
          rx="3"
          fill={active ? 'rgba(255,255,255,0.12)' : 'none'}
          stroke="currentColor"
          strokeWidth={active ? '1.35' : '1'}
        />
        <rect
          x="7.5"
          y="7.5"
          width="25"
          height="25"
          rx="3"
          transform="rotate(45 20 20)"
          fill="none"
          stroke="currentColor"
          strokeWidth={active ? '1.35' : '1'}
        />
      </svg>
      <span className="tabular-nums relative z-10 text-[12px] font-semibold leading-none">
        {toArabicIndic(num)}
      </span>
    </span>
  );
}

export function SurahIndexView({
  chapters,
  pageIndex = [],
  selectedSurah,
  currentPage,
  onSelectSurah,
  onSelectPage,
}: SurahIndexViewProps) {
  const [tab, setTab] = useState<IndexTab>('surahs');
  const [query, setQuery] = useState('');
  const [pageInput, setPageInput] = useState(() => (currentPage ? String(currentPage) : ''));
  const [pageError, setPageError] = useState(false);
  const [filter, setFilter] = useState<RevelationFilter>('all');

  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const didAutoScrollRef = useRef(false);

  const juzEntries = useMemo(
    () => buildJuzEntries(pageIndex, chapters),
    [chapters, pageIndex],
  );

  const currentJuz = useMemo(() => {
    if (!currentPage || pageIndex.length === 0) return 1;
    return pageIndex[currentPage - 1]?.j ?? 1;
  }, [currentPage, pageIndex]);

  const filteredChapters = useMemo(() => {
    return chapters.filter((c) => {
      if (filter !== 'all' && c.revelationPlace !== filter) return false;
      return chapterMatchesQuery(c, query);
    });
  }, [chapters, filter, query]);

  const filteredJuz = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return juzEntries;
    return juzEntries.filter((j) => {
      return (
        j.labelAr.includes(q) ||
        j.startSurahName.includes(q) ||
        String(j.juz) === q ||
        toArabicIndic(j.juz) === q ||
        String(j.startPage) === q
      );
    });
  }, [juzEntries, query]);

  // Gently center the currently open surah once when opening the index
  useEffect(() => {
    if (didAutoScrollRef.current || tab !== 'surahs' || query.trim()) return;
    const node = activeRowRef.current;
    if (node) {
      didAutoScrollRef.current = true;
      node.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [filteredChapters.length, query, tab]);

  const handlePageJump = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSelectPage) return;
    const raw = pageInput.trim().replace(/[٠-٩]/g, (d) =>
      String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)),
    );
    const parsed = Number.parseInt(raw, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 604) {
      setPageError(false);
      onSelectPage(parsed);
    } else {
      setPageError(true);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setFilter('all');
  };

  const hasMakkiMadani = tab === 'surahs';

  return (
    <div dir="rtl" className="min-h-full bg-black text-white">
      {/* Sticky sleek OLED control header */}
      <div className="sticky top-0 z-20 border-b border-white/10 bg-black/92 backdrop-blur-md">
        <div className="mx-auto max-w-5xl px-4 pb-3 pt-3 sm:px-6">
          {/* Row 1: Primary Segmented Switcher (السور / الأجزاء) + Quick Page Jump */}
          <div className="flex items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="أقسام الفهرس"
              className="inline-flex h-10 shrink-0 items-center rounded-full bg-[#161616] p-1"
            >
              {(
                [
                  ['surahs', 'السور', chapters.length || 114],
                  ['juz', 'الأجزاء', juzEntries.length || 30],
                ] as const
              ).map(([id, label, count]) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    data-testid={`index-tab-${id}`}
                    onClick={() => setTab(id)}
                    className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-3.5 text-[13px] font-semibold transition-colors sm:px-4 ${
                      active
                        ? 'bg-white text-black'
                        : 'text-[#BCBCBC] hover:text-white'
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`tabular-nums hidden text-[11px] font-medium sm:inline ${
                        active ? 'text-black/65' : 'text-white/45'
                      }`}
                    >
                      ({toArabicIndic(count)})
                    </span>
                  </button>
                );
              })}
            </div>

            {onSelectPage && (
              <form
                onSubmit={handlePageJump}
                className={`flex h-10 shrink-0 items-center gap-1 rounded-full bg-[#161616] pr-3 pl-1 transition-colors ${
                  pageError ? 'ring-1 ring-[#FCA5A5]/70' : 'focus-within:ring-1 focus-within:ring-white/30'
                }`}
              >
                <span className="text-[12px] text-[#BCBCBC]">ص</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={604}
                  value={pageInput}
                  onChange={(e) => {
                    setPageInput(e.target.value);
                    if (pageError) setPageError(false);
                  }}
                  placeholder="١–٦٠٤"
                  aria-label="الانتقال إلى رقم الصفحة"
                  data-testid="mushaf-page-jump-input"
                  className="tabular-nums w-12 bg-transparent text-center text-[13px] font-semibold text-white placeholder:text-white/35 focus:outline-none sm:w-16"
                />
                <button
                  type="submit"
                  data-testid="mushaf-page-jump-submit"
                  aria-label="انتقال إلى الصفحة"
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-white/12 px-2.5 text-[12px] font-semibold text-white transition-colors hover:bg-white/20 sm:px-3"
                >
                  <span className="hidden sm:inline">انتقال</span>
                  <ArrowUpLeft className="h-3.5 w-3.5" />
                </button>
              </form>
            )}
          </div>

          {/* Row 2: Instant Arabic Search + Quiet Revelation Underline Filters */}
          <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-md">
              <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  tab === 'surahs'
                    ? 'ابحث باسم السورة أو رقمها...'
                    : 'ابحث باسم السورة أو رقم الجزء...'
                }
                aria-label="بحث في فهرس المصحف"
                data-testid="surah-index-search"
                className="h-10 w-full rounded-full bg-[#161616] pr-10 pl-9 text-[13px] text-white placeholder:text-white/40 focus:outline-none focus:ring-1 focus:ring-white/30 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="مسح البحث"
                  className="absolute left-2 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {hasMakkiMadani && (
              <div className="flex items-center gap-5 px-1 text-[13px]" role="group" aria-label="تصفية حسب مكان النزول">
                {(
                  [
                    ['all', 'الكل'],
                    ['makkah', 'مكية'],
                    ['madinah', 'مدنية'],
                  ] as const
                ).map(([id, label]) => {
                  const active = filter === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(id)}
                      className={`relative cursor-pointer py-1.5 font-medium transition-colors ${
                        active ? 'text-white' : 'text-[#BCBCBC] hover:text-white'
                      }`}
                    >
                      <span>{label}</span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 -bottom-0.5 h-[2px] rounded-full bg-white"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="mx-auto max-w-5xl px-4 pb-16 pt-3 sm:px-6">
        {tab === 'surahs' ? (
          filteredChapters.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <p className="text-[15px] font-medium text-white/80">
                لا توجد سورة مطابقة لبحثك
              </p>
              <p className="mt-1 text-[13px] text-[#BCBCBC]">
                جرّب البحث باسم السورة بدون تشكيل أو برقمها من ١ إلى ١١٤
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-5 cursor-pointer rounded-full bg-[#161616] px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-white/15"
              >
                إظهار جميع السور
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2 lg:grid-cols-3">
              {filteredChapters.map((ch) => {
                const isSelected = ch.id === selectedSurah;
                return (
                  <button
                    key={ch.id}
                    ref={isSelected ? activeRowRef : undefined}
                    type="button"
                    data-testid={`surah-row-${ch.id}`}
                    data-active={isSelected ? 'true' : 'false'}
                    onClick={() => onSelectSurah(ch.id)}
                    className={`group flex min-h-[68px] w-full cursor-pointer items-center justify-between gap-3 border-b border-white/[0.08] px-2.5 py-3 text-right transition-colors ${
                      isSelected
                        ? 'rounded-2xl border-b-transparent bg-[#161616]'
                        : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <SurahNumberMark num={ch.id} active={isSelected} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-uthmani truncate text-[22px] leading-snug text-white">
                            {ch.nameArabic}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[12px] text-[#BCBCBC]">
                          {ch.revelationPlace === 'makkah' ? 'مكية' : 'مدنية'} ·{' '}
                          {formatAyahCountAr(ch.versesCount)}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end">
                      <span
                        className={`tabular-nums text-[13px] font-semibold ${
                          isSelected ? 'text-white' : 'text-white/80 group-hover:text-white'
                        }`}
                      >
                        ص {toArabicIndic(ch.pages[0])}
                      </span>
                      <span className="mt-0.5 text-[11px] text-white/40">
                        {ch.nameSimple}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : filteredJuz.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <p className="text-[15px] font-medium text-white/80">
              {juzEntries.length === 0 ? 'جارٍ تحميل بيانات الأجزاء...' : 'لا يوجد جزء مطابق لبحثك'}
            </p>
            {juzEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-5 cursor-pointer rounded-full bg-[#161616] px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-white/15"
              >
                إظهار الأجزاء كلها
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2 lg:grid-cols-3">
            {filteredJuz.map((entry) => {
              const isCurrent = entry.juz === currentJuz;
              return (
                <button
                  key={entry.juz}
                  type="button"
                  data-testid={`juz-row-${entry.juz}`}
                  onClick={() => onSelectPage?.(entry.startPage)}
                  className={`group flex min-h-[68px] w-full cursor-pointer items-center justify-between gap-3 border-b border-white/[0.08] px-2.5 py-3 text-right transition-colors ${
                    isCurrent
                      ? 'rounded-2xl border-b-transparent bg-[#161616]'
                      : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <SurahNumberMark num={entry.juz} active={isCurrent} />
                    <div className="min-w-0">
                      <div className="truncate text-[16px] font-bold leading-snug text-white">
                        {entry.labelAr}
                      </div>
                      <div className="mt-0.5 text-[12px] text-[#BCBCBC]">
                        {entry.startSurahName ? `يبدأ من سورة ${entry.startSurahName}` : ''}{' '}
                        {entry.startSurahName ? '· ' : ''}
                        {toArabicIndic(entry.pageCount)} صفحة
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end">
                    <span className="tabular-nums text-[13px] font-semibold text-white/90">
                      ص {toArabicIndic(entry.startPage)}
                    </span>
                    <span className="tabular-nums mt-0.5 text-[11px] text-white/40">
                      إلى {toArabicIndic(entry.endPage)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
