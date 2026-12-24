import {
  clearAllFontStorage,
  getFontRecord,
  getPackMetadata,
  setPackMetadata,
  verifyStoredPackIntegrity,
  type StoredPackIntegrityResult,
} from './qcfIndexedDb';
import {
  buildRangedProxyUrl,
  fontFileName,
  fontId,
  hasWoff2MagicHeader,
  hasZipMagicHeader,
  parseContentRangeHeader,
  QCF_EXPECTED_PACK_BYTES,
  QCF_FONT_PACK_PROXY_URL,
  QCF_FONT_PACK_TAG,
  QCF_FONT_PACK_URL,
  QCF_FONT_PACK_VERSION,
  QCF_MIN_PACK_BYTES,
  QCF_MIN_SAMPLE_FONT_BYTES,
  QCF_RANGE_CHUNK_BYTES,
  QCF_SAMPLE_FONTFACE_PAGES,
  QCF_SAMPLE_SIZE_PAGES,
  QCF_TOTAL_PAGES,
  QcfPackError,
  validatePageNumber,
  type QcfErrorCategory,
  type QcfFontPackMetadata,
  type QcfPackUiState,
  type QcfProgressEvent,
} from './qcfPackConfig';
import type { WorkerInMessage, WorkerOutMessage } from '../workers/qcfUnzipWorker';

export type PlatformKind = 'web' | 'native';

export interface PrefetchStats {
  succeeded: number;
  failed: number;
  lastError: string | null;
}

export interface PackStatusSnapshot {
  uiState: QcfPackUiState;
  platform: PlatformKind;
  integrity: StoredPackIntegrityResult;
}

const NATIVE_FONTS_DIR = 'qcf-fonts';
const NATIVE_ZIP_TEMP = 'qcf-fonts-temp.zip';

function getCapacitorCore(): { isNativePlatform?: () => boolean } | null {
  try {
    const cap = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor;
    return cap ?? null;
  } catch {
    return null;
  }
}

async function getCapacitorFilesystem(): Promise<any> {
  const modName = '@capacitor/filesystem';
  const mod = await (Function('m', 'return import(m)')(modName) as Promise<any>);
  return mod;
}

async function getCapacitorZip(): Promise<any> {
  const modName = '@capgo/capacitor-zip';
  const mod = await (Function('m', 'return import(m)')(modName) as Promise<any>);
  return mod.CapacitorZip;
}

function getPlatform(): PlatformKind {
  try {
    const cap = getCapacitorCore();
    return cap?.isNativePlatform?.() ? 'native' : 'web';
  } catch {
    return 'web';
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Independent Mushaf QCF V2 Font Storage & Runtime Loader Service.
 * Responsible exclusively for platform detection, ZIP pack download & Web Worker extraction,
 * binary/count integrity verification, IndexedDB storage, FontFace lifecycle, and cleanup.
 */
class MushafFontServiceImpl {
  readonly loadedFonts = new Map<number, FontFace>();
  readonly loadingFonts = new Map<number, Promise<FontFace>>();
  readonly activeBlobUrls = new Map<number, string>();
  readonly prefetchStats: PrefetchStats = {
    succeeded: 0,
    failed: 0,
    lastError: null,
  };

  private activeWorker: Worker | null = null;
  private activeDownloadAbortController: AbortController | null = null;
  private activeDownloadPromise: Promise<void> | null = null;

  getPlatform = getPlatform;
  validatePageNumber = validatePageNumber;
  fontFileName = fontFileName;
  fontId = fontId;

  async getPackStatus(): Promise<PackStatusSnapshot> {
    const platform = getPlatform();
    const integrity = await this.verifyStorageIntegrity();

    let uiState: QcfPackUiState = 'needs_download';
    if (integrity.valid) {
      uiState = 'ready';
    } else if (integrity.needsUpdate) {
      uiState = 'needs_update';
    } else if (integrity.metadata?.status === 'failed') {
      uiState = 'failed';
    }

    return { uiState, platform, integrity };
  }

  async isExtracted(): Promise<boolean> {
    const res = await this.verifyStorageIntegrity();
    return res.valid;
  }

  async verifyStorageIntegrity(): Promise<StoredPackIntegrityResult> {
    if (getPlatform() === 'native') {
      try {
        const metadata = await getPackMetadata().catch(() => null);
        if (!metadata) {
          return {
            valid: false,
            needsUpdate: false,
            count: 0,
            metadata: null,
            reason: 'حزمة الخطوط غير منزّلة على الجهاز.',
          };
        }
        if (
          metadata.fontPackVersion !== QCF_FONT_PACK_VERSION ||
          metadata.fontPackTag !== QCF_FONT_PACK_TAG
        ) {
          return {
            valid: false,
            needsUpdate: true,
            count: metadata.extractedFontCount,
            metadata,
            errorCategory: 'version',
            reason: `إصدار خطوط قديم (${metadata.fontPackVersion}).`,
          };
        }
        const { Filesystem, Directory } = await getCapacitorFilesystem();
        for (const p of QCF_SAMPLE_SIZE_PAGES) {
          const stat = await Filesystem.stat({
            path: `${NATIVE_FONTS_DIR}/${fontFileName(p)}`,
            directory: Directory.Data,
          });
          if (!stat || stat.size <= QCF_MIN_SAMPLE_FONT_BYTES) {
            return {
              valid: false,
              needsUpdate: false,
              count: metadata.extractedFontCount,
              metadata,
              errorCategory: 'integrity',
              reason: `ملف الخط ${fontFileName(p)} غير مكتمل على الجهاز.`,
            };
          }
        }
        return {
          valid: metadata.extractedFontCount === QCF_TOTAL_PAGES,
          needsUpdate: false,
          count: metadata.extractedFontCount,
          metadata,
        };
      } catch (err) {
        return {
          valid: false,
          needsUpdate: false,
          count: 0,
          metadata: null,
          errorCategory: 'integrity',
          reason: err instanceof Error ? err.message : 'تعذر التحقق من خطوط الجهاز.',
        };
      }
    }

    return verifyStoredPackIntegrity();
  }

  /**
   * Downloads, unpacks in a background Web Worker (or native Capacitor Zip),
   * verifies all 604 WOFF2 files and sample FontFace loads, and persists metadata.
   */
  async downloadAndExtractFonts(
    onProgress?: (event: QcfProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.activeDownloadPromise) {
      return this.activeDownloadPromise;
    }

    const run = async () => {
      onProgress?.({
        percent: 0,
        stage: 'التحقق من الحزمة المحفوظة والإصدار...',
      });

      const current = await this.verifyStorageIntegrity();
      if (current.valid) {
        onProgress?.({
          percent: 95,
          stage: 'التحقق النهائي من جاهزية الخطوط...',
        });
        await this.verifySampleFontFaces();
        onProgress?.({
          percent: 100,
          stage: 'اكتمل تهيئة خطوط المصحف الشريف',
        });
        return;
      }

      if (current.needsUpdate) {
        await this.clearAllFonts();
      }

      if (getPlatform() === 'native') {
        await this.downloadNativePack(onProgress, signal);
      } else {
        await this.downloadWebPackInWorker(onProgress, signal);
      }

      // Final real browser FontFace verification on sample pages [1, 91, 300, 604]
      onProgress?.({
        percent: 96,
        stage: 'اختبار تشغيل عينة الخطوط عبر FontFace...',
      });
      await this.verifySampleFontFaces();

      onProgress?.({
        percent: 100,
        stage: 'اكتمل تنزيل وتهيئة 604 خطاً للمصحف الشريف',
      });
    };

    this.activeDownloadPromise = run().finally(() => {
      this.activeDownloadPromise = null;
    });
    return this.activeDownloadPromise;
  }

  private async downloadWebPackInWorker(
    onProgress?: (event: QcfProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    if (typeof Worker === 'undefined') {
      throw new QcfPackError('storage', 'المتصفح لا يدعم Web Workers لفك حزمة الخطوط.');
    }

    if (signal?.aborted) {
      throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
    }

    try {
      await this.runWorkerDirectFetch(onProgress, signal);
    } catch (err) {
      const category = err instanceof QcfPackError ? err.category : 'network';
      if (category === 'cancelled' || category === 'storage' || signal?.aborted) {
        throw err;
      }
      // Fallback: some cross-origin iframe / partitioned cookie environments block
      // fetch() inside a Dedicated Web Worker. Fetch 2 MiB Range chunks from the
      // main document context and transfer buffers into the Unzip Worker.
      await this.runMainThreadRangedFetchIntoWorker(onProgress, signal);
    }

    const verified = await verifyStoredPackIntegrity();
    if (!verified.valid) {
      await clearAllFontStorage().catch(() => {});
      throw new QcfPackError(
        verified.errorCategory ?? 'integrity',
        verified.reason ?? 'فشل التحقق النهائي من سلامة الخطوط المخزنة.',
      );
    }
  }

  private runWorkerDirectFetch(
    onProgress?: (event: QcfProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('../workers/qcfUnzipWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.activeWorker = worker;
      let settled = false;

      const cleanupListeners = () => {
        signal?.removeEventListener('abort', handleCancel);
        if (typeof window !== 'undefined') {
          window.removeEventListener('pagehide', handleUnload);
          window.removeEventListener('beforeunload', handleUnload);
        }
      };

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        if (this.activeWorker === worker) {
          this.activeWorker = null;
        }
        worker.terminate();
        fn();
      };

      const handleCancel = () => {
        try {
          worker.postMessage({ type: 'cancel' } satisfies WorkerInMessage);
        } catch {
          // ignore
        }
        finish(() => reject(new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.')));
      };

      const handleUnload = () => {
        handleCancel();
      };

      signal?.addEventListener('abort', handleCancel, { once: true });
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', handleUnload, { once: true });
        window.addEventListener('beforeunload', handleUnload, { once: true });
      }

      worker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
        const msg = event.data;
        if (msg.type === 'progress') {
          onProgress?.({
            percent: msg.percent,
            stage: msg.stage,
            detail: msg.detail,
          });
        } else if (msg.type === 'complete') {
          finish(() => resolve());
        } else if (msg.type === 'error') {
          finish(() => reject(new QcfPackError(msg.category, msg.message)));
        }
      };

      worker.onerror = (err) => {
        finish(() =>
          reject(
            new QcfPackError(
              'integrity',
              `تعذر تشغيل عامل فك الضغط في الخلفية: ${err.message || 'خطأ غير معروف'}`,
            ),
          ),
        );
      };

      worker.postMessage({
        type: 'start',
        primaryUrl: QCF_FONT_PACK_URL,
        fallbackUrl: QCF_FONT_PACK_PROXY_URL,
      } satisfies WorkerInMessage);
    });
  }

  private async runMainThreadRangedFetchIntoWorker(
    onProgress?: (event: QcfProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const ac = new AbortController();
    this.activeDownloadAbortController = ac;
    const onExternalAbort = () => ac.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', onExternalAbort, { once: true });
      window.addEventListener('beforeunload', onExternalAbort, { once: true });
    }

    const worker = new Worker(new URL('../workers/qcfUnzipWorker.ts', import.meta.url), {
      type: 'module',
    });
    this.activeWorker = worker;

    const workerDone = new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
        const msg = event.data;
        if (msg.type === 'progress') {
          onProgress?.({
            percent: msg.percent,
            stage: msg.stage,
            detail: msg.detail,
          });
        } else if (msg.type === 'complete') {
          resolve();
        } else if (msg.type === 'error') {
          reject(new QcfPackError(msg.category, msg.message));
        }
      };
      worker.onerror = (err) => {
        reject(
          new QcfPackError(
            'integrity',
            `تعذر تشغيل عامل فك الضغط في الخلفية: ${err.message || 'خطأ غير معروف'}`,
          ),
        );
      };
    });

    const fetchRangeChunk = async (
      start: number,
      end: number,
    ): Promise<{ response: Response; bytes?: Uint8Array }> => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= 2; attempt++) {
        if (ac.signal.aborted) {
          throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
        }
        try {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 500 * attempt));
          }
          const url = buildRangedProxyUrl(QCF_FONT_PACK_PROXY_URL, start, end);
          const response = await fetch(url, {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin',
            redirect: 'follow',
            headers: {
              Range: `bytes=${start}-${end}`,
            },
            signal: ac.signal,
          });
          if (!response.ok) {
            throw new QcfPackError(
              'network',
              `رفض الخادم طلب حزمة الخطوط (HTTP ${response.status}).`,
            );
          }
          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('text/html') || contentType.includes('application/json')) {
            throw new QcfPackError(
              'integrity',
              `استجاب الخادم بملف غير مضغوط (${contentType}) بدل حزمة ZIP.`,
            );
          }
          if (response.status === 206) {
            const bytes = new Uint8Array(await response.arrayBuffer());
            return { response, bytes };
          }
          return { response };
        } catch (err) {
          if (
            (err instanceof DOMException && err.name === 'AbortError') ||
            (err instanceof Error && err.name === 'AbortError') ||
            (err instanceof QcfPackError && err.category === 'cancelled')
          ) {
            throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
          }
          lastErr = err;
        }
      }
      if (lastErr instanceof QcfPackError) throw lastErr;
      throw new QcfPackError(
        'network',
        `تعذر الاتصال بمصدر خطوط المصحف عبر الشبكة: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
      );
    };

    try {
      onProgress?.({ percent: 5, stage: 'إعادة الاتصال بمصدر خطوط المصحف...' });

      const first = await fetchRangeChunk(0, QCF_RANGE_CHUNK_BYTES - 1);
      if (first.response.status === 206 && first.bytes) {
        const range = parseContentRangeHeader(first.response.headers.get('content-range'));
        if (!range || range.start !== 0 || range.total < QCF_MIN_PACK_BYTES) {
          throw new QcfPackError('integrity', 'نطاق البيانات المستلم من الخادم غير صالح.');
        }
        if (!hasZipMagicHeader(first.bytes)) {
          throw new QcfPackError(
            'integrity',
            'الاستجابة المستلمة ليست ملف ZIP صالحاً (تم رفض صفحة خطأ أو صيغة غير مدعومة).',
          );
        }

        worker.postMessage({
          type: 'begin_stream',
          totalBytes: range.total,
        } satisfies WorkerInMessage);

        const firstBuf = first.bytes.buffer as ArrayBuffer;
        worker.postMessage({ type: 'stream_chunk', data: firstBuf } satisfies WorkerInMessage, [
          firstBuf,
        ]);

        let offset = range.end + 1;
        while (offset < range.total) {
          if (ac.signal.aborted) {
            throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
          }
          const chunkEnd = Math.min(range.total - 1, offset + QCF_RANGE_CHUNK_BYTES - 1);
          const next = await fetchRangeChunk(offset, chunkEnd);
          if (next.response.status !== 206 || !next.bytes) {
            throw new QcfPackError('network', 'انقطع التنزيل المتتابع لحزمة الخطوط.');
          }
          const nextRange = parseContentRangeHeader(next.response.headers.get('content-range'));
          if (!nextRange || nextRange.start !== offset || nextRange.total !== range.total) {
            throw new QcfPackError('integrity', 'تعارض ترتيب الأجزاء أثناء تنزيل حزمة الخطوط.');
          }
          const buf = next.bytes.buffer as ArrayBuffer;
          worker.postMessage({ type: 'stream_chunk', data: buf } satisfies WorkerInMessage, [buf]);
          offset = nextRange.end + 1;
        }

        worker.postMessage({
          type: 'end_stream',
          totalBytes: range.total,
        } satisfies WorkerInMessage);
      } else {
        const contentLen = Number.parseInt(
          first.response.headers.get('content-length') || '0',
          10,
        );
        const totalExpected =
          Number.isFinite(contentLen) && contentLen >= QCF_MIN_PACK_BYTES
            ? contentLen
            : QCF_EXPECTED_PACK_BYTES;
        const reader = first.response.body?.getReader();
        if (!reader) {
          throw new QcfPackError('network', 'تعذر فتح تدفق البيانات لقراءة حزمة الخطوط.');
        }

        worker.postMessage({
          type: 'begin_stream',
          totalBytes: totalExpected,
        } satisfies WorkerInMessage);

        while (true) {
          if (ac.signal.aborted) {
            await reader.cancel().catch(() => {});
            throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            const copy = value.slice();
            worker.postMessage(
              { type: 'stream_chunk', data: copy.buffer } satisfies WorkerInMessage,
              [copy.buffer],
            );
          }
        }

        worker.postMessage({
          type: 'end_stream',
          totalBytes: Number.isFinite(contentLen) && contentLen > 0 ? contentLen : 0,
        } satisfies WorkerInMessage);
      }

      await workerDone;
    } catch (err) {
      try {
        worker.postMessage({ type: 'cancel' } satisfies WorkerInMessage);
      } catch {
        // ignore
      }
      if (ac.signal.aborted) {
        throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
      }
      throw err;
    } finally {
      signal?.removeEventListener('abort', onExternalAbort);
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', onExternalAbort);
        window.removeEventListener('beforeunload', onExternalAbort);
      }
      if (this.activeDownloadAbortController === ac) {
        this.activeDownloadAbortController = null;
      }
      if (this.activeWorker === worker) {
        this.activeWorker = null;
      }
      worker.terminate();
    }
  }

  private async downloadNativePack(
    onProgress?: (event: QcfProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const { Filesystem, Directory } = await getCapacitorFilesystem();
    const Zip = await getCapacitorZip();

    onProgress?.({ percent: 5, stage: 'بدء الاتصال بمصدر GitHub Releases...' });

    try {
      await Filesystem.mkdir({
        path: NATIVE_FONTS_DIR,
        directory: Directory.Data,
        recursive: true,
      });
    } catch {
      // already exists
    }

    try {
      const response = await fetch(QCF_FONT_PACK_URL, {
        cache: 'no-store',
        redirect: 'follow',
        signal,
      });
      if (!response.ok) {
        throw new QcfPackError('network', `فشل تنزيل الخطوط (HTTP ${response.status}).`);
      }
      const buf = await response.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength < QCF_MIN_PACK_BYTES || !hasZipMagicHeader(bytes)) {
        throw new QcfPackError('integrity', 'حزمة الخطوط المستلمة غير صالحة أو ناقصة.');
      }

      onProgress?.({ percent: 35, stage: 'فحص الحزمة والتحقق من رأس ZIP...' });
      await Filesystem.writeFile({
        path: NATIVE_ZIP_TEMP,
        data: arrayBufferToBase64(buf),
        directory: Directory.Data,
        recursive: true,
      });

      onProgress?.({ percent: 55, stage: 'فك ضغط 604 صفحة على الجهاز...' });
      const zipUri = await Filesystem.getUri({ path: NATIVE_ZIP_TEMP, directory: Directory.Data });
      const dirUri = await Filesystem.getUri({ path: NATIVE_FONTS_DIR, directory: Directory.Data });
      await Zip.unzip({ source: zipUri.uri, destination: dirUri.uri });

      onProgress?.({ percent: 85, stage: 'التحقق من ملفات الخطوط المستخرجة...' });
      for (const samplePage of QCF_SAMPLE_SIZE_PAGES) {
        const stat = await Filesystem.stat({
          path: `${NATIVE_FONTS_DIR}/${fontFileName(samplePage)}`,
          directory: Directory.Data,
        });
        if (!stat || stat.size <= QCF_MIN_SAMPLE_FONT_BYTES) {
          throw new QcfPackError(
            'integrity',
            `حجم خط العينة ${fontFileName(samplePage)} غير مكتمل.`,
          );
        }
      }

      await Filesystem.deleteFile({ path: NATIVE_ZIP_TEMP, directory: Directory.Data }).catch(() => {});

      await setPackMetadata({
        fontPackVersion: QCF_FONT_PACK_VERSION,
        fontPackTag: QCF_FONT_PACK_TAG,
        fontPackUrl: QCF_FONT_PACK_URL,
        extractedFontCount: QCF_TOTAL_PAGES,
        downloadedAt: new Date().toISOString(),
        status: 'ready',
      });
    } catch (err) {
      await Filesystem.deleteFile({ path: NATIVE_ZIP_TEMP, directory: Directory.Data }).catch(() => {});
      await Filesystem.rmdir({
        path: NATIVE_FONTS_DIR,
        directory: Directory.Data,
        recursive: true,
      }).catch(() => {});
      throw err;
    }
  }

  private async verifySampleFontFaces(): Promise<void> {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
    for (const page of QCF_SAMPLE_FONTFACE_PAGES) {
      const face = await this.loadFont(page);
      if (face.status !== 'loaded') {
        throw new QcfPackError(
          'integrity',
          `تعذر تفعيل خط العينة ${fontId(page)} عبر FontFace.`,
        );
      }
    }
  }

  cancelDownload(): void {
    if (this.activeDownloadAbortController) {
      this.activeDownloadAbortController.abort();
      this.activeDownloadAbortController = null;
    }
    if (this.activeWorker) {
      try {
        this.activeWorker.postMessage({ type: 'cancel' } satisfies WorkerInMessage);
      } catch {
        // ignore
      }
      this.activeWorker.terminate();
      this.activeWorker = null;
    }
  }

  async readFontAsBlobUrl(pageNumber: number): Promise<string> {
    const validPage = validatePageNumber(pageNumber);
    const fileName = fontFileName(validPage);

    if (getPlatform() === 'native') {
      try {
        const { Filesystem, Directory } = await getCapacitorFilesystem();
        const result = await Filesystem.readFile({
          path: `${NATIVE_FONTS_DIR}/${fileName}`,
          directory: Directory.Data,
        });
        const byteArray = base64ToUint8Array(result.data as string);
        if (!hasWoff2MagicHeader(byteArray)) {
          throw new QcfPackError('integrity', `ملف ${fileName} تالف على الجهاز.`);
        }
        const blob = new Blob([byteArray.buffer as ArrayBuffer], { type: 'font/woff2' });
        const url = URL.createObjectURL(blob);
        this.trackBlobUrl(validPage, url);
        return url;
      } catch (err) {
        if (err instanceof QcfPackError) throw err;
        throw new QcfPackError('storage', `تعذر قراءة خط الصفحة ${validPage} من ذاكرة الجهاز.`);
      }
    }

    // 1) Read from IndexedDB permanent storage first (full 604 offline pack)
    const cached = await getFontRecord(validPage);
    if (cached && cached.buffer instanceof ArrayBuffer) {
      const view = new Uint8Array(cached.buffer);
      if (hasWoff2MagicHeader(view)) {
        const blob = new Blob([cached.buffer], { type: 'font/woff2' });
        const url = URL.createObjectURL(blob);
        this.trackBlobUrl(validPage, url);
        return url;
      }
    }

    // 2) Development sample fallback ONLY for p001.woff2 / p002.woff2 while full pack is not downloaded
    if (validPage === 1 || validPage === 2) {
      try {
        const res = await fetch(`/fonts/qcf/${fileName}`, { cache: 'default' });
        if (res.ok) {
          const buf = await res.arrayBuffer();
          const view = new Uint8Array(buf);
          if (hasWoff2MagicHeader(view)) {
            const blob = new Blob([buf], { type: 'font/woff2' });
            const url = URL.createObjectURL(blob);
            this.trackBlobUrl(validPage, url);
            return url;
          }
        }
      } catch {
        // fall through to user-facing error below
      }
    }

    throw new QcfPackError(
      'storage',
      `خط الصفحة ${validPage} (${fileName}) غير منزّل بعد. يرجى تنزيل حزمة خطوط المصحف الشريف أولاً.`,
    );
  }

  private trackBlobUrl(pageNumber: number, url: string): void {
    const existing = this.activeBlobUrls.get(pageNumber);
    if (existing && existing !== url) {
      URL.revokeObjectURL(existing);
    }
    this.activeBlobUrls.set(pageNumber, url);
  }

  revokeFontBlobUrl(pageNumber: number): void {
    const url = this.activeBlobUrls.get(pageNumber);
    if (url) {
      URL.revokeObjectURL(url);
      this.activeBlobUrls.delete(pageNumber);
    }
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
      const blobUrl = await this.readFontAsBlobUrl(validPage);
      try {
        const fontFace = new FontFace(family, `url(${blobUrl}) format("woff2")`, {
          display: 'block',
        });
        const loaded = await fontFace.load();
        if (typeof document !== 'undefined' && document.fonts) {
          document.fonts.add(loaded);
        }
        this.loadedFonts.set(validPage, loaded);
        return loaded;
      } finally {
        // Safe to revoke once FontFace.load() finishes and browser caches the decoded face
        this.revokeFontBlobUrl(validPage);
        this.loadingFonts.delete(validPage);
      }
    })();

    this.loadingFonts.set(validPage, task);
    return task;
  }

  /**
   * Prefetches immediate adjacent Mushaf pages only (never all 604 at once).
   * Tracks success/failure counts and last error reason.
   */
  async prefetchAdjacentPages(pageNumber: number, radius = 2): Promise<void> {
    const validPage = validatePageNumber(pageNumber);
    const candidates: number[] = [];
    for (let offset = 1; offset <= radius; offset++) {
      if (validPage + offset <= QCF_TOTAL_PAGES) candidates.push(validPage + offset);
      if (validPage - offset >= 1) candidates.push(validPage - offset);
    }

    for (const target of candidates) {
      if (this.loadedFonts.has(target) || this.loadingFonts.has(target)) continue;
      try {
        await this.loadFont(target);
        this.prefetchStats.succeeded += 1;
      } catch (err) {
        this.prefetchStats.failed += 1;
        this.prefetchStats.lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  async clearAllFonts(): Promise<void> {
    this.cancelDownload();

    for (const [page, url] of this.activeBlobUrls.entries()) {
      URL.revokeObjectURL(url);
      this.activeBlobUrls.delete(page);
    }

    if (typeof document !== 'undefined' && document.fonts) {
      for (const face of this.loadedFonts.values()) {
        try {
          document.fonts.delete(face);
        } catch {
          // ignore
        }
      }
    }

    this.loadedFonts.clear();
    this.loadingFonts.clear();
    this.prefetchStats.succeeded = 0;
    this.prefetchStats.failed = 0;
    this.prefetchStats.lastError = null;

    if (getPlatform() === 'native') {
      try {
        const { Filesystem, Directory } = await getCapacitorFilesystem();
        await Filesystem.rmdir({
          path: NATIVE_FONTS_DIR,
          directory: Directory.Data,
          recursive: true,
        }).catch(() => {});
        await Filesystem.deleteFile({ path: NATIVE_ZIP_TEMP, directory: Directory.Data }).catch(
          () => {},
        );
      } catch {
        // ignore
      }
    }

    await clearAllFontStorage();
  }

  async getMetadata(): Promise<QcfFontPackMetadata | null> {
    return getPackMetadata();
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
export { QCF_FONT_PACK_TAG, QCF_FONT_PACK_URL, QCF_FONT_PACK_VERSION, QCF_TOTAL_PAGES };
export type { QcfErrorCategory, QcfFontPackMetadata, QcfPackUiState, QcfProgressEvent };
