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
          <h1 className="text-2xl font-bold text-[#13201C] dark:text-[#F0EDE5]">
            مراجع أحكام التجويد في الكتب
          </h1>
          <p className="mt-1 text-sm text-[#55635D] dark:text-[#9CB0A8]">
            عرض مباشر من ملفات مرجع مختبر القرآن (Quran-Lab/quran-tajweed-phonetics) للمواضع الموثّقة فقط.
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#66746E]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن حكم تجويدي..."
            aria-label="ابحث عن حكم تجويدي"
            className="w-64 rounded-lg border border-[#13201C]/15 bg-white py-2 pr-9 pl-3 text-sm text-[#13201C] placeholder:text-[#7D8C86] dark:border-white/15 dark:bg-[#141D1A] dark:text-[#F0EDE5]"
          />
        </div>
      </div>

      {loading ? (
        <div className="mt-10 rounded-2xl border border-[#13201C]/10 bg-white py-14 text-center text-sm text-[#55635D] dark:border-white/10 dark:bg-[#141D1A]">
          جارٍ تحميل جدول الأحكام والمصادر...
        </div>
      ) : error ? (
        <div className="mt-10 rounded-2xl border border-[#B54534]/25 bg-[#B54534]/6 p-6 text-sm text-[#7A271C] dark:text-[#F4BEB5]">
          {error}
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {items.map((item) => (
            <article
              key={item.ruleId}
              className="rounded-xl border border-[#13201C]/10 bg-white p-5 dark:border-white/10 dark:bg-[#141D1A]"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-[#13201C] dark:text-[#F0EDE5]">
                  {item.nameAr}
                </h2>
                <span className="font-mono-tech text-xs text-[#66746E] dark:text-[#8CA098]">
                  {item.ruleId}
                </span>
              </div>

              {item.citation ? (
                <div className="mt-3 border-t border-[#13201C]/8 pt-3 text-sm dark:border-white/8">
                  <p className="text-xs font-medium text-[#0F5A45] dark:text-[#7CD0B1]">
                    موضع القاعدة في كتب التجويد · {item.citation.statusLabelAr}
                  </p>
                  <p className="mt-1.5 text-[#35453F] dark:text-[#C4D3CD]">
                    {item.citation.workAr || item.citation.work}
                    {item.citation.author ? ` — ${item.citation.author}` : ''}
                    {item.citation.volume ? ` · ج ${item.citation.volume}` : ''}
                    {item.citation.page ? ` · ص ${item.citation.page}` : ''}
                    {item.citation.bayt ? ` · بيت ${item.citation.bayt}` : ''}
                  </p>
                  {item.citation.excerpt && (
                    <blockquote className="mt-2 rounded-lg bg-[#FAF8F4] px-3.5 py-2.5 text-sm leading-relaxed text-[#24332E] dark:bg-white/5 dark:text-[#DCE6E2]">
                      {item.citation.excerpt}
                    </blockquote>
                  )}
                  {item.citation.url && (
                    <a
                      href={item.citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#0F5A45] hover:underline dark:text-[#7CD0B1]"
                    >
                      <span>عرض المصدر الموثّق</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-[#74827C] dark:text-[#8CA098]">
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
