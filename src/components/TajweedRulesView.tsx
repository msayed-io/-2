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
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-bold text-[#141413] dark:text-[#F5F2EA]">
            مراجع أحكام التجويد
          </h1>
          <p className="mt-1 text-xs text-[#6B655B] dark:text-white/55">
            عرض مباشر من ملفات مرجع مختبر القرآن (Quran-Lab/quran-tajweed-phonetics) للمواضع الموثّقة فقط.
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B655B] dark:text-white/45" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن حكم تجويدي..."
            aria-label="ابحث عن حكم تجويدي"
            className="w-60 rounded-full border border-black/10 bg-black/[0.04] py-2 pr-9 pl-4 text-xs text-[#141413] placeholder:text-[#6B655B]/70 dark:border-white/12 dark:bg-white/[0.06] dark:text-[#F5F2EA] dark:placeholder:text-white/40"
          />
        </div>
      </div>

      {loading ? (
        <div className="mt-8 rounded-2xl border border-black/10 bg-black/[0.03] py-12 text-center text-xs text-[#6B655B] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/55">
          جارٍ تحميل جدول الأحكام والمصادر...
        </div>
      ) : error ? (
        <div className="mt-8 rounded-2xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-5 text-xs text-[#991B1B] dark:text-[#FCA5A5]">
          {error}
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {items.map((item) => (
            <article
              key={item.ruleId}
              className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#141413] dark:text-[#F5F2EA]">
                  {item.nameAr}
                </h2>
                <span className="font-mono-tech text-[11px] text-[#6B655B] dark:text-white/45">
                  {item.ruleId}
                </span>
              </div>

              {item.citation ? (
                <div className="mt-2.5 border-t border-black/8 pt-2.5 text-xs dark:border-white/10">
                  <p className="font-medium text-[#4A463E] dark:text-white/75">
                    {item.citation.workAr || item.citation.work}
                    {item.citation.author ? ` — ${item.citation.author}` : ''}
                    {item.citation.volume ? ` · ج ${item.citation.volume}` : ''}
                    {item.citation.page ? ` · ص ${item.citation.page}` : ''}
                    {item.citation.bayt ? ` · بيت ${item.citation.bayt}` : ''}
                  </p>
                  {item.citation.excerpt && (
                    <blockquote className="mt-2 rounded-xl bg-black/[0.04] px-3 py-2 leading-relaxed text-[#141413] dark:bg-white/[0.06] dark:text-[#F5F2EA]">
                      {item.citation.excerpt}
                    </blockquote>
                  )}
                  {item.citation.url && (
                    <a
                      href={item.citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline dark:text-[#93C5FD]"
                    >
                      <span>عرض المصدر الموثّق</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ) : (
                <p className="mt-1.5 text-[11px] text-[#6B655B] dark:text-white/45">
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
