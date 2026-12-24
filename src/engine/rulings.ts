import { CITATION_STATUS_LABELS_AR } from './labelsAr';

export interface RulingRecord {
  rule_id: string;
  phase: string;
  name_ar: string;
  name_en: string;
  spec: string;
  citation?: string;
}

export interface CitationRecord {
  rule_id: string;
  n: number;
  cited?: string;
  status: string;
  work?: string;
  work_ar?: string;
  author?: string;
  edition?: string;
  volume?: number;
  page?: number;
  bayt?: string | number;
  excerpt?: string;
  remark?: string;
  url?: string;
}

const VERIFIED_STATUSES = new Set(['quoted', 'bayt', 'on_cited_page', 'located']);

export interface VerifiedCitationView {
  ruleId: string;
  nameAr: string;
  nameEn: string;
  citation?: {
    workAr?: string;
    work?: string;
    author?: string;
    edition?: string;
    volume?: number;
    page?: number;
    bayt?: string | number;
    excerpt?: string;
    url?: string;
    status: string;
    statusLabelAr: string;
  };
}

let cachedRulings: RulingRecord[] | null = null;
let cachedCitations: CitationRecord[] | null = null;

function parseJsonl<T>(text: string): T[] {
  const rows: T[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed) as T);
    } catch {
      // ignore malformed trailing lines
    }
  }
  return rows;
}

export async function loadRulingsData(): Promise<{
  rulings: RulingRecord[];
  citations: CitationRecord[];
}> {
  if (cachedRulings && cachedCitations) {
    return { rulings: cachedRulings, citations: cachedCitations };
  }
  const [rRes, cRes] = await Promise.all([
    fetch('/data/quranlab/rulings.jsonl'),
    fetch('/data/quranlab/rule_citations.jsonl'),
  ]);
  if (!rRes.ok || !cRes.ok) {
    throw new Error('تعذر تحميل ملفات مراجع أحكام التجويد.');
  }
  const [rText, cText] = await Promise.all([rRes.text(), cRes.text()]);
  cachedRulings = parseJsonl<RulingRecord>(rText);
  cachedCitations = parseJsonl<CitationRecord>(cText);
  return { rulings: cachedRulings, citations: cachedCitations };
}

/**
 * Returns the ruling name and first verified citation row strictly obeying ref/engine.md:
 * only rows with status quoted, bayt, on_cited_page, or located may show;
 * excerpt is omitted whenever `remark` is present.
 */
export function resolveVerifiedCitation(
  ruleId: string,
  rulings: RulingRecord[],
  citations: CitationRecord[],
): VerifiedCitationView | null {
  const ruling = rulings.find((r) => r.rule_id === ruleId);
  if (!ruling) return null;

  const matching = citations
    .filter((c) => c.rule_id === ruleId && VERIFIED_STATUSES.has(c.status))
    .sort((a, b) => a.n - b.n);

  const first = matching[0];
  return {
    ruleId: ruling.rule_id,
    nameAr: ruling.name_ar,
    nameEn: ruling.name_en,
    citation: first
      ? {
          workAr: first.work_ar,
          work: first.work,
          author: first.author,
          edition: first.edition,
          volume: first.volume,
          page: first.page,
          bayt: first.bayt,
          excerpt: first.remark ? undefined : first.excerpt,
          url: first.url && /^https?:\/\//i.test(first.url) ? first.url : undefined,
          status: first.status,
          statusLabelAr: CITATION_STATUS_LABELS_AR[first.status] ?? first.status,
        }
      : undefined,
  };
}
