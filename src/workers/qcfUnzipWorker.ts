import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import {
  clearAllFontStorage,
  putFontsBatch,
  setPackMetadata,
} from '../services/qcfIndexedDb';
import {
  extractQcfPageNumber,
  fontFileName,
  hasWoff2MagicHeader,
  hasZipMagicHeader,
  QCF_EXPECTED_PACK_BYTES,
  QCF_FONT_PACK_TAG,
  QCF_FONT_PACK_URL,
  QCF_FONT_PACK_VERSION,
  QCF_MIN_PACK_BYTES,
  QCF_TOTAL_PAGES,
  QcfPackError,
  verifyExtractedFontMap,
  type QcfErrorCategory,
} from '../services/qcfPackConfig';

export interface WorkerStartMessage {
  type: 'start';
  primaryUrl: string;
  fallbackUrl?: string;
}

export interface WorkerCancelMessage {
  type: 'cancel';
}

export type WorkerInMessage = WorkerStartMessage | WorkerCancelMessage;

export type WorkerOutMessage =
  | { type: 'progress'; percent: number; stage: string; detail?: string }
  | { type: 'complete'; count: number; downloadedAt: string }
  | { type: 'error'; category: QcfErrorCategory; message: string };

const MAX_RETRIES = 2;
const STORE_BATCH_SIZE = 24;

let activeAbortController: AbortController | null = null;

function post(msg: WorkerOutMessage): void {
  self.postMessage(msg);
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError') ||
    (err instanceof QcfPackError && err.category === 'cancelled')
  );
}

function classifyError(err: unknown): { category: QcfErrorCategory; message: string } {
  if (err instanceof QcfPackError) {
    return { category: err.category, message: err.message };
  }
  if (isAbortError(err)) {
    return { category: 'cancelled', message: 'تم إلغاء تنزيل خطوط المصحف.' };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('IndexedDB') || msg.includes('Quota')) {
    return { category: 'storage', message: msg };
  }
  return { category: 'network', message: msg || 'تعذر تنزيل حزمة الخطوط.' };
}

async function openZipResponse(
  primaryUrl: string,
  fallbackUrl: string | undefined,
  signal: AbortSignal,
): Promise<Response> {
  const candidates = fallbackUrl && fallbackUrl !== primaryUrl ? [primaryUrl, fallbackUrl] : [primaryUrl];
  let lastErr: unknown = null;

  for (const url of candidates) {
    if (signal.aborted) {
      throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
    }
    try {
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        redirect: 'follow',
        signal,
      });
      if (!response.ok) {
        lastErr = new QcfPackError(
          'network',
          `رفض الخادم طلب حزمة الخطوط (HTTP ${response.status}).`,
        );
        continue;
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        lastErr = new QcfPackError(
          'integrity',
          `استجاب الخادم بملف غير مضغوط (${contentType}) بدل حزمة ZIP.`,
        );
        continue;
      }
      return response;
    } catch (err) {
      if (isAbortError(err)) throw err;
      lastErr = err;
    }
  }

  if (lastErr instanceof QcfPackError) throw lastErr;
  throw new QcfPackError(
    'network',
    `تعذر الاتصال بمصدر خطوط المصحف عبر الشبكة: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
}

async function runAttempt(
  primaryUrl: string,
  fallbackUrl: string | undefined,
  signal: AbortSignal,
): Promise<{ count: number; downloadedAt: string }> {
  post({ type: 'progress', percent: 5, stage: 'بدء الاتصال بمصدر GitHub Releases...' });

  const response = await openZipResponse(primaryUrl, fallbackUrl, signal);
  const contentLengthHeader = response.headers.get('content-length');
  const expectedHeaderBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

  if (
    Number.isFinite(expectedHeaderBytes) &&
    expectedHeaderBytes > 0 &&
    expectedHeaderBytes < QCF_MIN_PACK_BYTES
  ) {
    throw new QcfPackError(
      'integrity',
      `حجم الحزمة المعلن (${expectedHeaderBytes} بايت) أصغر من الحجم المتوقع للحزمة الرسمية.`,
    );
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new QcfPackError('network', 'تعذر فتح تدفق البيانات لقراءة حزمة الخطوط.');
  }

  const totalExpected =
    expectedHeaderBytes >= QCF_MIN_PACK_BYTES ? expectedHeaderBytes : QCF_EXPECTED_PACK_BYTES;

  const fontSizes = new Map<number, number>();
  let pendingBatch: Array<{ page: number; fileName: string; buffer: ArrayBuffer }> = [];
  let writeChain: Promise<void> = Promise.resolve();
  let storedCount = 0;
  let unexpectedFilesCount = 0;
  let streamError: unknown = null;

  const flushPendingBatch = () => {
    if (pendingBatch.length === 0) return;
    const batch = pendingBatch;
    pendingBatch = [];
    writeChain = writeChain.then(async () => {
      if (signal.aborted) return;
      await putFontsBatch(batch);
      storedCount += batch.length;
      const pct = Math.min(85, 70 + Math.round((storedCount / QCF_TOTAL_PAGES) * 15));
      post({
        type: 'progress',
        percent: pct,
        stage: 'تخزين الخطوط في IndexedDB...',
        detail: `${storedCount} / ${QCF_TOTAL_PAGES} خط`,
      });
    });
  };

  const unzipper = new Unzip((file) => {
    const page = extractQcfPageNumber(file.name);
    if (page === null) {
      // Strictly reject non-font / unexpected executable entries; ignore directory stubs
      if (!file.name.endsWith('/')) {
        unexpectedFilesCount += 1;
      }
      return;
    }

    if (fontSizes.has(page)) {
      streamError = new QcfPackError(
        'integrity',
        `تم اكتشاف ملف خط مكرر داخل الحزمة: ${fontFileName(page)}.`,
      );
      return;
    }

    const chunks: Uint8Array[] = [];
    let byteTotal = 0;

    file.ondata = (err, data, final) => {
      if (streamError || signal.aborted) return;
      if (err) {
        streamError = new QcfPackError(
          'integrity',
          `فشل فك ضغط الملف ${file.name}: ${err.message}`,
        );
        return;
      }
      if (data && data.byteLength > 0) {
        chunks.push(data);
        byteTotal += data.byteLength;
      }
      if (final) {
        const merged = new Uint8Array(byteTotal);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        chunks.length = 0;

        if (!hasWoff2MagicHeader(merged)) {
          streamError = new QcfPackError(
            'integrity',
            `الملف ${fontFileName(page)} ليس خط WOFF2 صالحاً.`,
          );
          return;
        }

        fontSizes.set(page, merged.byteLength);
        pendingBatch.push({
          page,
          fileName: fontFileName(page),
          buffer: merged.buffer,
        });

        if (fontSizes.size === 1) {
          post({
            type: 'progress',
            percent: 50,
            stage: 'بدء فك ضغط الحزمة...',
          });
        } else if (fontSizes.size % 40 === 0 || fontSizes.size === QCF_TOTAL_PAGES) {
          const pct = Math.min(70, 50 + Math.round((fontSizes.size / QCF_TOTAL_PAGES) * 20));
          post({
            type: 'progress',
            percent: pct,
            stage: 'استخراج وفحص ملفات الخطوط...',
            detail: `${fontSizes.size} / ${QCF_TOTAL_PAGES} خط`,
          });
        }

        if (pendingBatch.length >= STORE_BATCH_SIZE) {
          flushPendingBatch();
        }
      }
    };

    file.start();
  });

  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  let downloadedBytes = 0;
  let checkedHeader = false;
  let lastProgressAt = 0;

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
      }

      const { done, value } = await reader.read();
      if (done) {
        unzipper.push(new Uint8Array(0), true);
        break;
      }

      if (!value || value.byteLength === 0) continue;

      if (!checkedHeader) {
        checkedHeader = true;
        if (!hasZipMagicHeader(value)) {
          await reader.cancel().catch(() => {});
          throw new QcfPackError(
            'integrity',
            'الاستجابة المستلمة ليست ملف ZIP صالحاً (تم رفض صفحة خطأ أو صيغة غير مدعومة).',
          );
        }
        post({
          type: 'progress',
          percent: 8,
          stage: 'تنزيل حزمة خطوط المصحف الشريف...',
          detail: `0.0 / ${formatMb(totalExpected)}`,
        });
      }

      downloadedBytes += value.byteLength;
      unzipper.push(value, false);

      if (streamError) {
        await reader.cancel().catch(() => {});
        throw streamError;
      }

      const now = Date.now();
      if (now - lastProgressAt >= 120) {
        lastProgressAt = now;
        const ratio = Math.min(1, downloadedBytes / totalExpected);
        const dlPct = Math.min(20, 5 + Math.round(ratio * 15));
        post({
          type: 'progress',
          percent: dlPct,
          stage: 'تنزيل حزمة خطوط المصحف الشريف...',
          detail: `${formatMb(downloadedBytes)} / ${formatMb(totalExpected)}`,
        });
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    await writeChain.catch(() => {});
    throw err;
  }

  if (streamError) {
    await writeChain.catch(() => {});
    throw streamError;
  }

  post({
    type: 'progress',
    percent: 20,
    stage: 'اكتمل تنزيل الحزمة',
    detail: formatMb(downloadedBytes),
  });

  if (downloadedBytes < QCF_MIN_PACK_BYTES) {
    throw new QcfPackError(
      'network',
      `انقطع تنزيل الحزمة قبل اكتمالها (${formatMb(downloadedBytes)} فقط).`,
    );
  }

  if (expectedHeaderBytes > 0 && downloadedBytes !== expectedHeaderBytes) {
    throw new QcfPackError(
      'network',
      `حجم الحزمة المنزّلة (${downloadedBytes}) لا يطابق الحجم المعلن (${expectedHeaderBytes}).`,
    );
  }

  post({
    type: 'progress',
    percent: 35,
    stage: 'فحص الحزمة والتحقق من رأس ZIP...',
  });

  if (unexpectedFilesCount > 0 && fontSizes.size < QCF_TOTAL_PAGES) {
    throw new QcfPackError(
      'integrity',
      'الحزمة لا تحتوي على ملفات خطوط QCF المتوقعة بالكامل.',
    );
  }

  verifyExtractedFontMap(fontSizes);

  flushPendingBatch();
  await writeChain;

  post({
    type: 'progress',
    percent: 95,
    stage: 'التحقق النهائي من عدد الخطوط وفحص العينة...',
  });

  const downloadedAt = new Date().toISOString();
  await setPackMetadata({
    fontPackVersion: QCF_FONT_PACK_VERSION,
    fontPackTag: QCF_FONT_PACK_TAG,
    fontPackUrl: QCF_FONT_PACK_URL,
    extractedFontCount: QCF_TOTAL_PAGES,
    downloadedAt,
    status: 'ready',
  });

  return { count: QCF_TOTAL_PAGES, downloadedAt };
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    activeAbortController?.abort();
    return;
  }
  if (msg.type !== 'start') return;

  activeAbortController?.abort();
  const ac = new AbortController();
  activeAbortController = ac;

  try {
    await clearAllFontStorage().catch(() => {});

    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (ac.signal.aborted) {
        throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
      }
      try {
        if (attempt > 0) {
          post({
            type: 'progress',
            percent: 5,
            stage: `إعادة محاولة الاتصال (${attempt}/${MAX_RETRIES})...`,
          });
          await new Promise((r) => setTimeout(r, 800 * attempt));
        }
        const res = await runAttempt(msg.primaryUrl, msg.fallbackUrl, ac.signal);
        post({ type: 'complete', count: res.count, downloadedAt: res.downloadedAt });
        return;
      } catch (err) {
        lastErr = err;
        const info = classifyError(err);
        if (info.category === 'cancelled' || info.category === 'storage' || info.category === 'integrity') {
          throw err;
        }
        // Clean partial writes before retrying cleanly from 0
        await clearAllFontStorage().catch(() => {});
      }
    }
    throw lastErr;
  } catch (err) {
    await clearAllFontStorage().catch(() => {});
    const info = classifyError(err);
    if (info.category !== 'cancelled') {
      await setPackMetadata({
        fontPackVersion: QCF_FONT_PACK_VERSION,
        fontPackTag: QCF_FONT_PACK_TAG,
        fontPackUrl: QCF_FONT_PACK_URL,
        extractedFontCount: 0,
        downloadedAt: new Date().toISOString(),
        status: 'failed',
        errorCategory: info.category,
        errorMessage: info.message,
      }).catch(() => {});
    }
    post({ type: 'error', category: info.category, message: info.message });
  } finally {
    if (activeAbortController === ac) {
      activeAbortController = null;
    }
  }
};
