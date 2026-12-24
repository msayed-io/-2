import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import {
  loadRulingsData,
  resolveVerifiedCitation,
  type CitationRecord,
  type RulingRecord,
} from '../engine/rulings';

export function TajweedRulesView() {
  const [rulings, setRulings] = useState<RulingRecord[]>([]);
  const [citations, setCitations] = useState<CitationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let active = true;
    loadRulingsData()
      .then((data) => {
        if (!active) return;
        setRulings(data.rulings);
        setCitations(data.citations);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'تعذر تحميل مراجع الأحكام.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rulings
      .filter((r) => {
        if (!q) return true;
        return (
          r.name_ar.includes(q) ||
          r.name_en.toLowerCase().includes(q) ||
          r.rule_id.toLowerCase().includes(q)
        );
      })
      .map((r) => resolveVerifiedCitation(r.rule_id, rulings, citations))
      .filter((v): v is NonNullable<typeof v> => v !== null);
  }, [citations, query, rulings]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display-kufi text-2xl font-bold text-[#8C5A2B] dark:text-[#DEAB65]">
            مراجع أحكام التجويد في الكتب
          </h1>
          <p className="mt-1 text-sm text-[#6B4E2E] dark:text-[#C5D2C9]">
            عرض مباشر من ملفات مرجع مختبر القرآن (Quran-Lab/quran-tajweed-phonetics) للمواضع الموثّقة فقط.
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B4E2E] dark:text-[#DEAB65]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن حكم تجويدي..."
            aria-label="ابحث عن حكم تجويدي"
            className="w-64 rounded-xl border border-[#8C5A2B]/30 bg-[#FBF3E6] py-2 pr-9 pl-3 text-sm text-[#1C1917] placeholder:text-[#8C5A2B]/60 dark:border-[#DEAB65]/30 dark:bg-[#06201D] dark:text-[#F3E9D6] dark:placeholder:text-[#A8BDB2]"
          />
        </div>
      </div>

      {loading ? (
        <div className="mt-10 rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] py-14 text-center text-sm text-[#6B4E2E] dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85 dark:text-[#C5D2C9]">
          جارٍ تحميل جدول الأحكام والمصادر...
        </div>
      ) : error ? (
        <div className="mt-10 rounded-xl border border-[#B54534]/35 bg-[#B54534]/10 p-6 text-sm text-[#7A271C] dark:text-[#FFD6CE]">
          {error}
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {items.map((item) => (
            <article
              key={item.ruleId}
              className="rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] p-5 dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#F3E9D6]">
                  {item.nameAr}
                </h2>
                <span className="font-mono-tech text-xs text-[#6B4E2E] dark:text-[#DEAB65]/80">
                  {item.ruleId}
                </span>
              </div>

              {item.citation ? (
                <div className="mt-3 border-t border-[#8C5A2B]/20 pt-3 text-sm dark:border-[#DEAB65]/20">
                  <p className="text-xs font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
                    موضع القاعدة في كتب التجويد · {item.citation.statusLabelAr}
                  </p>
                  <p className="mt-1.5 text-[#5E3A0D] dark:text-[#E5D9C3]">
                    {item.citation.workAr || item.citation.work}
                    {item.citation.author ? ` — ${item.citation.author}` : ''}
                    {item.citation.volume ? ` · ج ${item.citation.volume}` : ''}
                    {item.citation.page ? ` · ص ${item.citation.page}` : ''}
                    {item.citation.bayt ? ` · بيت ${item.citation.bayt}` : ''}
                  </p>
                  {item.citation.excerpt && (
                    <blockquote className="mt-2 rounded-lg bg-[#EFE7D8] px-3.5 py-2.5 text-sm leading-relaxed text-[#1C1917] dark:bg-[#06201D]/80 dark:text-[#F3E9D6]">
                      {item.citation.excerpt}
                    </blockquote>
                  )}
                  {item.citation.url && (
                    <a
                      href={item.citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#8C5A2B] hover:underline dark:text-[#DEAB65]"
                    >
                      <span>عرض المصدر الموثّق</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-[#6B4E2E] dark:text-[#A8BDB2]">
                  لا توجد صفحة موثقة بحالة مقبولة لهذه القاعدة في الجدول الحالي.
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
