import {
  fontFileName,
  fontId,
  QCF_TOTAL_PAGES,
  QcfPackError,
  validatePageNumber,
  type QcfErrorCategory,
  type QcfFontPackMetadata,
  type QcfPackUiState,
  type QcfProgressEvent,
} from './qcfPackConfig';

export const QCF_SELF_HOSTED_VERSION = 'qpc_v2_1421h_self_hosted';
export const QCF_SELF_HOSTED_TAG = 'KFGQPC-V2-1421H';
export const QCF_FONT_BASE_PATH = '/fonts/qcf';

export interface PrefetchStats {
  succeeded: number;
  failed: number;
  lastError: string | null;
}

export interface PackStatusSnapshot {
  uiState: QcfPackUiState;
  platform: 'web';
  integrity: {
    valid: boolean;
    needsUpdate: boolean;
    count: number;
    metadata: QcfFontPackMetadata | null;
    errorCategory?: QcfErrorCategory;
    reason?: string;
  };
}

/**
 * Self-hosted QPC V2 (Madinah Mushaf 1421H print) Font Loader.
 * All 604 WOFF2 fonts live directly on our server at `/fonts/qcf/p001.woff2..p604.woff2`.
 * Zero external CDN requests, zero user download steps, automatic ±2 page prefetching,
 * and persistent offline caching via Service Worker (`/sw.js`).
 */
class MushafFontServiceImpl {
  readonly loadedFonts = new Map<number, FontFace>();
  readonly loadingFonts = new Map<number, Promise<FontFace>>();
  readonly prefetchStats: PrefetchStats = {
    succeeded: 0,
    failed: 0,
    lastError: null,
  };

  validatePageNumber = validatePageNumber;
  fontFileName = fontFileName;
  fontId = fontId;

  getFontUrl(pageNumber: number): string {
    return `${QCF_FONT_BASE_PATH}/${fontFileName(pageNumber)}`;
  }

  async getPackStatus(): Promise<PackStatusSnapshot> {
    return {
      uiState: 'ready',
      platform: 'web',
      integrity: {
        valid: true,
        needsUpdate: false,
        count: QCF_TOTAL_PAGES,
        metadata: {
          fontPackVersion: QCF_SELF_HOSTED_VERSION,
          fontPackTag: QCF_SELF_HOSTED_TAG,
          fontPackUrl: QCF_FONT_BASE_PATH,
          extractedFontCount: QCF_TOTAL_PAGES,
          downloadedAt: new Date().toISOString(),
          status: 'ready',
        },
      },
    };
  }

  async loadFont(pageNumber: number): Promise<FontFace> {
    const validPage = validatePageNumber(pageNumber);
    const cached = this.loadedFonts.get(validPage);
    if (cached && cached.status === 'loaded') {
      return cached;
    }

    const inflight = this.loadingFonts.get(validPage);
    if (inflight) {
      return inflight;
    }

    const task = (async () => {
      const family = fontId(validPage);
      const url = this.getFontUrl(validPage);
      try {
        const fontFace = new FontFace(family, `url(${url}) format("woff2")`, {
          display: 'block',
        });
        const loaded = await fontFace.load();
        if (loaded.status !== 'loaded') {
          throw new QcfPackError('network', `تعذر تفعيل خط الصفحة ${validPage}.`);
        }
        if (typeof document !== 'undefined' && document.fonts) {
          document.fonts.add(loaded);
        }
        this.loadedFonts.set(validPage, loaded);
        return loaded;
      } catch (err) {
        if (err instanceof QcfPackError) throw err;
        throw new QcfPackError(
          'network',
          `تعذر تحميل خط الصفحة ${validPage} (${fontFileName(validPage)}). تأكد من الاتصال عند فتح الصفحة لأول مرة.`,
        );
      } finally {
        this.loadingFonts.delete(validPage);
      }
    })();

    this.loadingFonts.set(validPage, task);
    return task;
  }

  /**
   * Prefetches the immediate adjacent Mushaf pages (±radius, default 2).
   * The Service Worker caches each fetched font for seamless offline reading.
   */
  async prefetchAdjacentPages(pageNumber: number, radius = 2): Promise<void> {
    const validPage = validatePageNumber(pageNumber);
    const candidates: number[] = [];
    for (let offset = 1; offset <= radius; offset++) {
      if (validPage + offset <= QCF_TOTAL_PAGES) candidates.push(validPage + offset);
      if (validPage - offset >= 1) candidates.push(validPage - offset);
    }

    await Promise.all(
      candidates.map(async (target) => {
        if (this.loadedFonts.has(target) || this.loadingFonts.has(target)) return;
        try {
          await this.loadFont(target);
          this.prefetchStats.succeeded += 1;
        } catch (err) {
          this.prefetchStats.failed += 1;
          this.prefetchStats.lastError = err instanceof Error ? err.message : String(err);
        }
      }),
    );
  }

  isPageFontLoaded(pageNumber: number): boolean {
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > QCF_TOTAL_PAGES) {
      return false;
    }
    const cached = this.loadedFonts.get(pageNumber);
    return Boolean(cached && cached.status === 'loaded');
  }
}

export const QcfFontStorage = new MushafFontServiceImpl();
export { QCF_TOTAL_PAGES };
export type { QcfErrorCategory, QcfFontPackMetadata, QcfPackUiState, QcfProgressEvent };
