import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import {
  clearAllFontStorage,
  putFontsBatch,
  setPackMetadata,
} from '../services/qcfIndexedDb';
import {
  buildRangedProxyUrl,
  extractQcfPageNumber,
  fontFileName,
  hasWoff2MagicHeader,
  hasZipMagicHeader,
  parseContentRangeHeader,
  QCF_EXPECTED_PACK_BYTES,
  QCF_FONT_PACK_TAG,
  QCF_FONT_PACK_URL,
  QCF_FONT_PACK_VERSION,
  QCF_MIN_PACK_BYTES,
  QCF_RANGE_CHUNK_BYTES,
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

export interface WorkerBeginStreamMessage {
  type: 'begin_stream';
  totalBytes: number;
}

export interface WorkerStreamChunkMessage {
  type: 'stream_chunk';
  data: ArrayBuffer;
}

export interface WorkerEndStreamMessage {
  type: 'end_stream';
  totalBytes: number;
}

export interface WorkerCancelMessage {
  type: 'cancel';
}

export type WorkerInMessage =
  | WorkerStartMessage
  | WorkerBeginStreamMessage
  | WorkerStreamChunkMessage
  | WorkerEndStreamMessage
  | WorkerCancelMessage;

export type WorkerOutMessage =
  | { type: 'progress'; percent: number; stage: string; detail?: string }
  | { type: 'complete'; count: number; downloadedAt: string }
  | { type: 'error'; category: QcfErrorCategory; message: string };

const MAX_RETRIES = 2;
const STORE_BATCH_SIZE = 24;

interface ActiveSession {
  mode: 'fetch' | 'stream';
  abortController: AbortController;
  pipeline: UnzipPipeline | null;
  streamExpectedBytes: number;
  streamTaskChain: Promise<void>;
}

let activeSession: ActiveSession | null = null;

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

class UnzipPipeline {
  private readonly fontSizes = new Map<number, number>();
  private pendingBatch: Array<{ page: number; fileName: string; buffer: ArrayBuffer }> = [];
  private writeChain: Promise<void> = Promise.resolve();
  private storedCount = 0;
  private unexpectedFilesCount = 0;
  private streamError: unknown = null;
  private downloadedBytes = 0;
  private checkedHeader = false;
  private lastProgressAt = 0;
  private readonly unzipper: Unzip;

  constructor(
    private readonly signal: AbortSignal,
    private totalExpected: number,
  ) {
    this.unzipper = new Unzip((file) => {
      const page = extractQcfPageNumber(file.name);
      if (page === null) {
        if (!file.name.endsWith('/')) {
          this.unexpectedFilesCount += 1;
        }
        return;
      }

      if (this.fontSizes.has(page)) {
        this.streamError = new QcfPackError(
          'integrity',
          `تم اكتشاف ملف خط مكرر داخل الحزمة: ${fontFileName(page)}.`,
        );
        return;
      }

      const chunks: Uint8Array[] = [];
      let byteTotal = 0;

      file.ondata = (err, data, final) => {
        if (this.streamError || this.signal.aborted) return;
        if (err) {
          this.streamError = new QcfPackError(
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
            this.streamError = new QcfPackError(
              'integrity',
              `الملف ${fontFileName(page)} ليس خط WOFF2 صالحاً.`,
            );
            return;
          }

          this.fontSizes.set(page, merged.byteLength);
          this.pendingBatch.push({
            page,
            fileName: fontFileName(page),
            buffer: merged.buffer,
          });

          if (this.fontSizes.size === 1) {
            post({
              type: 'progress',
              percent: 50,
              stage: 'بدء فك ضغط الحزمة...',
            });
          } else if (this.fontSizes.size % 40 === 0 || this.fontSizes.size === QCF_TOTAL_PAGES) {
            const pct = Math.min(
              70,
              50 + Math.round((this.fontSizes.size / QCF_TOTAL_PAGES) * 20),
            );
            post({
              type: 'progress',
              percent: pct,
              stage: 'استخراج وفحص ملفات الخطوط...',
              detail: `${this.fontSizes.size} / ${QCF_TOTAL_PAGES} خط`,
            });
          }

          if (this.pendingBatch.length >= STORE_BATCH_SIZE) {
            this.flushPendingBatch();
          }
        }
      };

      file.start();
    });

    this.unzipper.register(UnzipPassThrough);
    this.unzipper.register(UnzipInflate);
  }

  setTotalExpected(bytes: number): void {
    if (Number.isFinite(bytes) && bytes >= QCF_MIN_PACK_BYTES) {
      this.totalExpected = bytes;
    }
  }

  getDownloadedBytes(): number {
    return this.downloadedBytes;
  }

  private flushPendingBatch(): void {
    if (this.pendingBatch.length === 0) return;
    const batch = this.pendingBatch;
    this.pendingBatch = [];
    this.writeChain = this.writeChain.then(async () => {
      if (this.signal.aborted) return;
      await putFontsBatch(batch);
      this.storedCount += batch.length;
      const pct = Math.min(85, 70 + Math.round((this.storedCount / QCF_TOTAL_PAGES) * 15));
      post({
        type: 'progress',
        percent: pct,
        stage: 'تخزين الخطوط في IndexedDB...',
        detail: `${this.storedCount} / ${QCF_TOTAL_PAGES} خط`,
      });
    });
  }

  pushChunk(value: Uint8Array): void {
    if (this.signal.aborted) {
      throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
    }
    if (!value || value.byteLength === 0) return;

    if (!this.checkedHeader) {
      this.checkedHeader = true;
      if (!hasZipMagicHeader(value)) {
        throw new QcfPackError(
          'integrity',
          'الاستجابة المستلمة ليست ملف ZIP صالحاً (تم رفض صفحة خطأ أو صيغة غير مدعومة).',
        );
      }
      post({
        type: 'progress',
        percent: 8,
        stage: 'تنزيل حزمة خطوط المصحف الشريف...',
        detail: `0.0 / ${formatMb(this.totalExpected)}`,
      });
    }

    this.downloadedBytes += value.byteLength;
    this.unzipper.push(value, false);

    if (this.streamError) {
      throw this.streamError;
    }

    const now = Date.now();
    if (now - this.lastProgressAt >= 120) {
      this.lastProgressAt = now;
      const ratio = Math.min(1, this.downloadedBytes / this.totalExpected);
      const dlPct = Math.min(20, 5 + Math.round(ratio * 15));
      post({
        type: 'progress',
        percent: dlPct,
        stage: 'تنزيل حزمة خطوط المصحف الشريف...',
        detail: `${formatMb(this.downloadedBytes)} / ${formatMb(this.totalExpected)}`,
      });
    }
  }

  async waitForPendingWrites(): Promise<void> {
    await this.writeChain.catch(() => {});
  }

  async finalize(expectedTotalBytes?: number): Promise<{ count: number; downloadedAt: string }> {
    if (this.signal.aborted) {
      await this.waitForPendingWrites();
      throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
    }

    this.unzipper.push(new Uint8Array(0), true);

    if (this.streamError) {
      await this.waitForPendingWrites();
      throw this.streamError;
    }

    post({
      type: 'progress',
      percent: 20,
      stage: 'اكتمل تنزيل الحزمة',
      detail: formatMb(this.downloadedBytes),
    });

    if (this.downloadedBytes < QCF_MIN_PACK_BYTES) {
      await this.waitForPendingWrites();
      throw new QcfPackError(
        'network',
        `انقطع تنزيل الحزمة قبل اكتمالها (${formatMb(this.downloadedBytes)} فقط).`,
      );
    }

    if (
      expectedTotalBytes &&
      expectedTotalBytes > 0 &&
      this.downloadedBytes !== expectedTotalBytes
    ) {
      await this.waitForPendingWrites();
      throw new QcfPackError(
        'network',
        `حجم الحزمة المنزّلة (${this.downloadedBytes}) لا يطابق الحجم المعلن (${expectedTotalBytes}).`,
      );
    }

    post({
      type: 'progress',
      percent: 35,
      stage: 'فحص الحزمة والتحقق من رأس ZIP...',
    });

    if (this.unexpectedFilesCount > 0 && this.fontSizes.size < QCF_TOTAL_PAGES) {
      await this.waitForPendingWrites();
      throw new QcfPackError(
        'integrity',
        'الحزمة لا تحتوي على ملفات خطوط QCF المتوقعة بالكامل.',
      );
    }

    verifyExtractedFontMap(this.fontSizes);

    this.flushPendingBatch();
    await this.writeChain;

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
}

function validateZipResponse(response: Response): void {
  if (!response.ok) {
    throw new QcfPackError(
      'network',
      `رفض الخادم طلب حزمة الخطوط (HTTP ${response.status}).`,
    );
  }
  if (response.type === 'opaqueredirect') {
    throw new QcfPackError(
      'network',
      'تم توجيه طلب خطوط المصحف إلى بوابة تحقق خارجية.',
    );
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new QcfPackError(
      'integrity',
      `استجاب الخادم بملف غير مضغوط (${contentType}) بدل حزمة ZIP.`,
    );
  }
}

async function fetchRangeChunkWithRetry(
  baseUrl: string,
  start: number,
  end: number,
  signal: AbortSignal,
): Promise<{ response: Response; bytes?: Uint8Array }> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (signal.aborted) {
      throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
    }
    try {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
      const url = buildRangedProxyUrl(baseUrl, start, end);
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'follow',
        headers: {
          Range: `bytes=${start}-${end}`,
        },
        signal,
      });
      validateZipResponse(response);
      if (response.status === 206) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { response, bytes };
      }
      // If upstream returned full 200 stream instead of 206, hand Response back directly
      return { response };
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

async function downloadUrlIntoPipeline(
  url: string,
  signal: AbortSignal,
): Promise<{ count: number; downloadedAt: string }> {
  const firstEnd = QCF_RANGE_CHUNK_BYTES - 1;
  const first = await fetchRangeChunkWithRetry(url, 0, firstEnd, signal);

  if (first.response.status === 206 && first.bytes) {
    const contentRange = parseContentRangeHeader(first.response.headers.get('content-range'));
    if (!contentRange || contentRange.start !== 0) {
      throw new QcfPackError(
        'integrity',
        'استجاب الخادم بنطاق بايت غير صالح لحزمة الخطوط.',
      );
    }
    if (contentRange.total < QCF_MIN_PACK_BYTES) {
      throw new QcfPackError(
        'integrity',
        `حجم الحزمة المعلن (${contentRange.total} بايت) أصغر من الحجم المتوقع للحزمة الرسمية.`,
      );
    }

    const pipeline = new UnzipPipeline(signal, contentRange.total);
    try {
      pipeline.pushChunk(first.bytes);
      let offset = contentRange.end + 1;

      while (offset < contentRange.total) {
        const chunkEnd = Math.min(contentRange.total - 1, offset + QCF_RANGE_CHUNK_BYTES - 1);
        const next = await fetchRangeChunkWithRetry(url, offset, chunkEnd, signal);
        if (next.response.status !== 206 || !next.bytes) {
          throw new QcfPackError(
            'network',
            'توقف الخادم عن دعم تنزيل الأجزاء المتتابعة لحزمة الخطوط.',
          );
        }
        const nextRange = parseContentRangeHeader(next.response.headers.get('content-range'));
        if (!nextRange || nextRange.start !== offset || nextRange.total !== contentRange.total) {
          throw new QcfPackError(
            'integrity',
            'تعارض ترتيب الأجزاء أثناء تنزيل حزمة الخطوط.',
          );
        }
        pipeline.pushChunk(next.bytes);
        offset = nextRange.end + 1;
      }

      return await pipeline.finalize(contentRange.total);
    } catch (err) {
      await pipeline.waitForPendingWrites();
      throw err;
    }
  }

  // Fallback for proxies/servers that answer 200 OK instead of 206 Partial Content
  const contentLengthHeader = first.response.headers.get('content-length');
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

  const reader = first.response.body?.getReader();
  if (!reader) {
    throw new QcfPackError('network', 'تعذر فتح تدفق البيانات لقراءة حزمة الخطوط.');
  }

  const totalExpected =
    expectedHeaderBytes >= QCF_MIN_PACK_BYTES ? expectedHeaderBytes : QCF_EXPECTED_PACK_BYTES;
  const pipeline = new UnzipPipeline(signal, totalExpected);

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        pipeline.pushChunk(value);
      }
    }
    return await pipeline.finalize(expectedHeaderBytes > 0 ? expectedHeaderBytes : undefined);
  } catch (err) {
    await reader.cancel().catch(() => {});
    await pipeline.waitForPendingWrites();
    throw err;
  }
}

async function runWorkerFetchMode(
  primaryUrl: string,
  fallbackUrl: string | undefined,
  signal: AbortSignal,
): Promise<{ count: number; downloadedAt: string }> {
  post({ type: 'progress', percent: 5, stage: 'بدء الاتصال بمصدر خطوط المصحف...' });

  // On Web, prefer the same-origin /api/qcf-fonts.zip Range proxy first because
  // GitHub release-assets.githubusercontent.com redirects omit CORS headers.
  const candidates: string[] = [];
  if (fallbackUrl && fallbackUrl.startsWith('/')) {
    candidates.push(fallbackUrl);
  }
  if (primaryUrl && !candidates.includes(primaryUrl)) {
    candidates.push(primaryUrl);
  }
  if (fallbackUrl && !candidates.includes(fallbackUrl)) {
    candidates.push(fallbackUrl);
  }

  let lastErr: unknown = null;
  for (const url of candidates) {
    if (signal.aborted) {
      throw new QcfPackError('cancelled', 'تم إلغاء تنزيل خطوط المصحف.');
    }
    try {
      return await downloadUrlIntoPipeline(url, signal);
    } catch (err) {
      const info = classifyError(err);
      if (info.category === 'cancelled' || info.category === 'storage') {
        throw err;
      }
      lastErr = err;
      await clearAllFontStorage().catch(() => {});
    }
  }

  throw lastErr ?? new QcfPackError('network', 'تعذر تنزيل حزمة خطوط المصحف.');
}

async function handleFailure(session: ActiveSession, err: unknown): Promise<void> {
  if (session.pipeline) {
    await session.pipeline.waitForPendingWrites();
  }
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
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    activeSession?.abortController.abort();
    return;
  }

  if (msg.type === 'start') {
    activeSession?.abortController.abort();
    const ac = new AbortController();
    const session: ActiveSession = {
      mode: 'fetch',
      abortController: ac,
      pipeline: null,
      streamExpectedBytes: QCF_EXPECTED_PACK_BYTES,
      streamTaskChain: Promise.resolve(),
    };
    activeSession = session;

    try {
      await clearAllFontStorage().catch(() => {});
      const res = await runWorkerFetchMode(msg.primaryUrl, msg.fallbackUrl, ac.signal);
      post({ type: 'complete', count: res.count, downloadedAt: res.downloadedAt });
    } catch (err) {
      await handleFailure(session, err);
    } finally {
      if (activeSession === session) {
        activeSession = null;
      }
    }
    return;
  }

  if (msg.type === 'begin_stream') {
    activeSession?.abortController.abort();
    const ac = new AbortController();
    const totalExpected =
      msg.totalBytes >= QCF_MIN_PACK_BYTES ? msg.totalBytes : QCF_EXPECTED_PACK_BYTES;
    const session: ActiveSession = {
      mode: 'stream',
      abortController: ac,
      pipeline: new UnzipPipeline(ac.signal, totalExpected),
      streamExpectedBytes: msg.totalBytes,
      streamTaskChain: Promise.resolve(),
    };
    activeSession = session;

    session.streamTaskChain = session.streamTaskChain.then(async () => {
      await clearAllFontStorage().catch(() => {});
    });
    return;
  }

  if (msg.type === 'stream_chunk') {
    const session = activeSession;
    if (!session || session.mode !== 'stream' || !session.pipeline) return;
    session.streamTaskChain = session.streamTaskChain
      .then(() => {
        if (session.abortController.signal.aborted || !session.pipeline) return;
        session.pipeline.pushChunk(new Uint8Array(msg.data));
      })
      .catch(async (err) => {
        session.abortController.abort();
        await handleFailure(session, err);
        if (activeSession === session) {
          activeSession = null;
        }
      });
    return;
  }

  if (msg.type === 'end_stream') {
    const session = activeSession;
    if (!session || session.mode !== 'stream' || !session.pipeline) return;
    const expectedBytes = msg.totalBytes > 0 ? msg.totalBytes : undefined;
    session.streamTaskChain = session.streamTaskChain
      .then(async () => {
        if (!session.pipeline) return;
        const res = await session.pipeline.finalize(expectedBytes);
        post({ type: 'complete', count: res.count, downloadedAt: res.downloadedAt });
      })
      .catch(async (err) => {
        await handleFailure(session, err);
      })
      .finally(() => {
        if (activeSession === session) {
          activeSession = null;
        }
      });
  }
};
