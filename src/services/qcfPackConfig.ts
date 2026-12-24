export const QCF_FONT_PACK_VERSION = 'v2_qcf_v1_remote';
export const QCF_FONT_PACK_TAG = 'v1.0.0-mushaf-fonts';
export const QCF_FONT_PACK_URL =
  'https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip';
export const QCF_FONT_PACK_PROXY_URL = '/api/qcf-fonts.zip';
export const QCF_ARCHITECTURE = 'remote-first';

export const QCF_TOTAL_PAGES = 604;
export const QCF_EXPECTED_PACK_BYTES = 97_806_642;
export const QCF_MIN_PACK_BYTES = 90_000_000;
export const QCF_RANGE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB chunks stay safely below Cloud Run 32 MiB & serverless limits
export const QCF_MIN_SAMPLE_FONT_BYTES = 30_000;
export const QCF_MIN_FONT_BYTES = 4_000;

export const QCF_SAMPLE_SIZE_PAGES = [1, 300, 604] as const;
export const QCF_SAMPLE_FONTFACE_PAGES = [1, 91, 300, 604] as const;

export type QcfErrorCategory =
  | 'network'
  | 'version'
  | 'integrity'
  | 'storage'
  | 'cancelled';

export type QcfPackUiState =
  | 'ready'
  | 'downloading'
  | 'needs_download'
  | 'needs_update'
  | 'failed';

export interface QcfFontPackMetadata {
  fontPackVersion: string;
  fontPackTag: string;
  fontPackUrl: string;
  extractedFontCount: number;
  downloadedAt: string;
  status: 'ready' | 'downloading' | 'failed';
  errorCategory?: QcfErrorCategory;
  errorMessage?: string;
}

export interface QcfProgressEvent {
  percent: number;
  stage: string;
  detail?: string;
}

export class QcfPackError extends Error {
  readonly category: QcfErrorCategory;

  constructor(category: QcfErrorCategory, message: string) {
    super(message);
    this.name = 'QcfPackError';
    this.category = category;
  }
}

export function validatePageNumber(pageNumber: number): number {
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > QCF_TOTAL_PAGES) {
    throw new QcfPackError(
      'integrity',
      `رقم صفحة المصحف غير صالح (${String(pageNumber)}). يجب أن يكون بين 1 و ${QCF_TOTAL_PAGES}.`,
    );
  }
  return pageNumber;
}

export function fontFileName(pageNumber: number): string {
  const valid = validatePageNumber(pageNumber);
  return `p${String(valid).padStart(3, '0')}.woff2`;
}

export function fontId(pageNumber: number): string {
  const valid = validatePageNumber(pageNumber);
  return `QCF_P${String(valid).padStart(3, '0')}`;
}

const QCF_FILENAME_RE = /(?:^|\/)p(\d{3})\.woff2$/i;

/**
 * Extracts page number 1..604 from a ZIP entry path regardless of folder nesting.
 * Returns null for directories, path traversal attempts, or any non-QCF/non-WOFF2 file
 * (such as JS, HTML, JSON, or executable files).
 */
export function extractQcfPageNumber(entryPath: string): number | null {
  if (!entryPath || entryPath.endsWith('/')) return null;
  const normalized = entryPath.replace(/\\/g, '/').trim();
  if (normalized.includes('..') || normalized.startsWith('/')) return null;
  const match = QCF_FILENAME_RE.exec(normalized);
  if (!match) return null;
  const page = Number.parseInt(match[1], 10);
  if (!Number.isInteger(page) || page < 1 || page > QCF_TOTAL_PAGES) return null;
  return page;
}

/**
 * Checks ZIP local file header magic (`PK\x03\x04`) and explicitly rejects HTML or JSON error bodies.
 */
export function hasZipMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  // Reject obvious HTML/XML or JSON payloads immediately
  const first = bytes[0];
  if (first === 0x3c /* '<' */ || first === 0x7b /* '{' */ || first === 0x5b /* '[' */) {
    return false;
  }
  return (
    bytes[0] === 0x50 && // 'P'
    bytes[1] === 0x4b && // 'K'
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/**
 * Checks WOFF2 magic signature (`wOF2`) and sensible minimum byte length.
 */
export function hasWoff2MagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < QCF_MIN_FONT_BYTES) return false;
  return (
    bytes[0] === 0x77 && // 'w'
    bytes[1] === 0x4f && // 'O'
    bytes[2] === 0x46 && // 'F'
    bytes[3] === 0x32 // '2'
  );
}

export function isPackMetadataCompatible(meta: QcfFontPackMetadata | null): boolean {
  if (!meta) return false;
  return (
    meta.status === 'ready' &&
    meta.fontPackVersion === QCF_FONT_PACK_VERSION &&
    meta.fontPackTag === QCF_FONT_PACK_TAG &&
    meta.fontPackUrl === QCF_FONT_PACK_URL &&
    meta.extractedFontCount === QCF_TOTAL_PAGES
  );
}

export function verifyExtractedFontMap(
  fonts: ReadonlyMap<number, number | Uint8Array | ArrayBuffer>,
): void {
  if (fonts.size !== QCF_TOTAL_PAGES) {
    throw new QcfPackError(
      'integrity',
      `الحزمة غير مكتملة: عدد الخطوط المستخرجة ${fonts.size} من أصل ${QCF_TOTAL_PAGES}.`,
    );
  }

  for (let page = 1; page <= QCF_TOTAL_PAGES; page++) {
    const val = fonts.get(page);
    if (val === undefined) {
      throw new QcfPackError(
        'integrity',
        `ملف الخط ${fontFileName(page)} مفقود من الحزمة.`,
      );
    }

    let size = 0;
    if (typeof val === 'number') {
      size = val;
    } else {
      const view = val instanceof Uint8Array ? val : new Uint8Array(val);
      size = view.byteLength;
      if (!hasWoff2MagicHeader(view)) {
        throw new QcfPackError(
          'integrity',
          `الملف ${fontFileName(page)} لا يحمل ترويسة WOFF2 صالحة.`,
        );
      }
    }

    if (size < QCF_MIN_FONT_BYTES) {
      throw new QcfPackError(
        'integrity',
        `حجم ملف الخط ${fontFileName(page)} غير صالح (${size} بايت).`,
      );
    }
  }

  for (const samplePage of QCF_SAMPLE_SIZE_PAGES) {
    const val = fonts.get(samplePage);
    const size =
      typeof val === 'number'
        ? val
        : val instanceof Uint8Array
          ? val.byteLength
          : val
            ? val.byteLength
            : 0;
    if (size <= QCF_MIN_SAMPLE_FONT_BYTES) {
      throw new QcfPackError(
        'integrity',
        `حجم ملف العينة ${fontFileName(samplePage)} أصغر من المتوقع (${size} بايت).`,
      );
    }
  }
}

export function formatCategoryLabelAr(category: QcfErrorCategory | undefined): string {
  switch (category) {
    case 'network':
      return 'مشكلة في الاتصال';
    case 'version':
      return 'تعارض في الإصدار';
    case 'integrity':
      return 'فشل في الفحص والتحقق';
    case 'storage':
      return 'مشكلة في التخزين المحلي';
    case 'cancelled':
      return 'تم الإلغاء';
    default:
      return 'تعذر التجهيز';
  }
}

export interface ParsedContentRange {
  start: number;
  end: number;
  total: number;
}

const CONTENT_RANGE_RE = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i;

export function parseContentRangeHeader(header: string | null): ParsedContentRange | null {
  if (!header) return null;
  const match = CONTENT_RANGE_RE.exec(header.trim());
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  const total = Number.parseInt(match[3], 10);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(total) ||
    start < 0 ||
    end < start ||
    total <= end
  ) {
    return null;
  }
  return { start, end, total };
}

export function buildRangedProxyUrl(url: string, start: number, end: number): string {
  if (!url.startsWith('/')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}start=${start}&end=${end}`;
}
