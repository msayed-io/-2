import {
  fontFileName,
  hasWoff2MagicHeader,
  QCF_FONT_PACK_TAG,
  QCF_FONT_PACK_URL,
  QCF_FONT_PACK_VERSION,
  QCF_MIN_FONT_BYTES,
  QCF_MIN_SAMPLE_FONT_BYTES,
  QCF_SAMPLE_SIZE_PAGES,
  QCF_TOTAL_PAGES,
  QcfPackError,
  validatePageNumber,
  type QcfErrorCategory,
  type QcfFontPackMetadata,
} from './qcfPackConfig';

export const QCF_IDB_NAME = 'murattal_qcf_fonts_db';
export const QCF_IDB_VERSION = 2;
export const QCF_FONTS_STORE = 'fonts';
export const QCF_META_STORE = 'meta';
export const QCF_PAGES_STORE = 'mushaf_pages';
const PACK_META_KEY = 'pack_metadata';

export interface StoredFontRecord {
  fileName: string;
  page: number;
  byteLength: number;
  buffer: ArrayBuffer;
}

export interface StoredMushafPageRecord {
  page: number;
  data: unknown;
  cachedAt: string;
}

export interface StoredPackIntegrityResult {
  valid: boolean;
  needsUpdate: boolean;
  count: number;
  metadata: QcfFontPackMetadata | null;
  reason?: string;
  errorCategory?: QcfErrorCategory;
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new QcfPackError('storage', 'المتصفح لا يدعم IndexedDB لتخزين خطوط المصحف.'),
    );
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QCF_IDB_NAME, QCF_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QCF_FONTS_STORE)) {
        db.createObjectStore(QCF_FONTS_STORE, { keyPath: 'fileName' });
      }
      if (!db.objectStoreNames.contains(QCF_META_STORE)) {
        db.createObjectStore(QCF_META_STORE);
      }
      if (!db.objectStoreNames.contains(QCF_PAGES_STORE)) {
        db.createObjectStore(QCF_PAGES_STORE, { keyPath: 'page' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      reject(
        new QcfPackError(
          'storage',
          `تعذر فتح قاعدة تخزين الخطوط المحلية: ${req.error?.message ?? 'خطأ غير معروف'}`,
        ),
      );
    };
  });
}

function mapIdbError(err: unknown, fallback: string): QcfPackError {
  if (err instanceof QcfPackError) return err;
  const domName = (err as { name?: string } | null)?.name;
  if (domName === 'QuotaExceededError') {
    return new QcfPackError(
      'storage',
      'مساحة التخزين المحلية في المتصفح غير كافية لحفظ خطوط المصحف (97 ميجابايت).',
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new QcfPackError('storage', `${fallback}: ${msg}`);
}

export async function getPackMetadata(): Promise<QcfFontPackMetadata | null> {
  const db = await openDb();
  try {
    return await new Promise<QcfFontPackMetadata | null>((resolve, reject) => {
      const tx = db.transaction(QCF_META_STORE, 'readonly');
      const store = tx.objectStore(QCF_META_STORE);
      const req = store.get(PACK_META_KEY);
      req.onsuccess = () => resolve((req.result as QcfFontPackMetadata | undefined) ?? null);
      req.onerror = () => reject(mapIdbError(req.error, 'تعذر قراءة بيانات إصدار الخطوط'));
    });
  } finally {
    db.close();
  }
}

export async function setPackMetadata(meta: QcfFontPackMetadata): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QCF_META_STORE, 'readwrite');
      const store = tx.objectStore(QCF_META_STORE);
      store.put(meta, PACK_META_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(mapIdbError(tx.error, 'تعذر حفظ بيانات إصدار الخطوط'));
      tx.onabort = () => reject(mapIdbError(tx.error, 'تم إجهاض حفظ بيانات إصدار الخطوط'));
    });
  } finally {
    db.close();
  }
}

export async function putFontsBatch(
  entries: Array<{ page: number; fileName: string; buffer: ArrayBuffer }>,
): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QCF_FONTS_STORE, 'readwrite');
      const store = tx.objectStore(QCF_FONTS_STORE);
      for (const entry of entries) {
        const record: StoredFontRecord = {
          fileName: entry.fileName,
          page: entry.page,
          byteLength: entry.buffer.byteLength,
          buffer: entry.buffer,
        };
        store.put(record);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(mapIdbError(tx.error, 'تعذر تخزين ملفات الخطوط في IndexedDB'));
      tx.onabort = () => reject(mapIdbError(tx.error, 'تم إيقاف عملية تخزين الخطوط'));
    });
  } finally {
    db.close();
  }
}

export async function getFontRecord(pageNumber: number): Promise<StoredFontRecord | null> {
  const validPage = validatePageNumber(pageNumber);
  const fileName = fontFileName(validPage);
  const db = await openDb();
  try {
    return await new Promise<StoredFontRecord | null>((resolve, reject) => {
      const tx = db.transaction(QCF_FONTS_STORE, 'readonly');
      const store = tx.objectStore(QCF_FONTS_STORE);
      const req = store.get(fileName);
      req.onsuccess = () => resolve((req.result as StoredFontRecord | undefined) ?? null);
      req.onerror = () => reject(mapIdbError(req.error, `تعذر قراءة خط الصفحة ${validPage}`));
    });
  } finally {
    db.close();
  }
}

export async function getMushafPageRecord<T>(pageNumber: number): Promise<T | null> {
  const validPage = validatePageNumber(pageNumber);
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      if (!db.objectStoreNames.contains(QCF_PAGES_STORE)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(QCF_PAGES_STORE, 'readonly');
      const store = tx.objectStore(QCF_PAGES_STORE);
      const req = store.get(validPage);
      req.onsuccess = () => {
        const rec = req.result as StoredMushafPageRecord | undefined;
        resolve(rec ? (rec.data as T) : null);
      };
      req.onerror = () => reject(mapIdbError(req.error, `تعذر قراءة تخطيط الصفحة ${validPage}`));
    });
  } finally {
    db.close();
  }
}

export async function putMushafPageRecord<T>(pageNumber: number, data: T): Promise<void> {
  const validPage = validatePageNumber(pageNumber);
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      if (!db.objectStoreNames.contains(QCF_PAGES_STORE)) {
        resolve();
        return;
      }
      const tx = db.transaction(QCF_PAGES_STORE, 'readwrite');
      const store = tx.objectStore(QCF_PAGES_STORE);
      const rec: StoredMushafPageRecord = {
        page: validPage,
        data,
        cachedAt: new Date().toISOString(),
      };
      store.put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(mapIdbError(tx.error, `تعذر حفظ تخطيط الصفحة ${validPage}`));
    });
  } finally {
    db.close();
  }
}

export async function clearAllFontStorage(): Promise<void> {
  const db = await openDb();
  try {
    const stores = [QCF_FONTS_STORE, QCF_META_STORE];
    if (db.objectStoreNames.contains(QCF_PAGES_STORE)) {
      stores.push(QCF_PAGES_STORE);
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(QCF_FONTS_STORE).clear();
      tx.objectStore(QCF_META_STORE).clear();
      if (db.objectStoreNames.contains(QCF_PAGES_STORE)) {
        tx.objectStore(QCF_PAGES_STORE).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(mapIdbError(tx.error, 'تعذر مسح تخزين خطوط المصحف'));
    });
  } finally {
    db.close();
  }
}

/**
 * Performs a real physical integrity scan of IndexedDB:
 * - Rejects stale or mismatched pack versions (`needsUpdate: true`)
 * - Verifies all 604 pages `p001.woff2`..`p604.woff2` are present without duplicates
 * - Verifies actual ArrayBuffer byte sizes and WOFF2 magic bytes (`wOF2`)
 * - Verifies sample pages [1, 300, 604] are > 30,000 bytes
 */
export async function verifyStoredPackIntegrity(): Promise<StoredPackIntegrityResult> {
  const metadata = await getPackMetadata();
  if (!metadata) {
    return {
      valid: false,
      needsUpdate: false,
      count: 0,
      metadata: null,
      reason: 'حزمة خطوط المصحف غير منزّلة بعد.',
    };
  }

  if (
    metadata.fontPackVersion !== QCF_FONT_PACK_VERSION ||
    metadata.fontPackTag !== QCF_FONT_PACK_TAG ||
    metadata.fontPackUrl !== QCF_FONT_PACK_URL
  ) {
    return {
      valid: false,
      needsUpdate: true,
      count: metadata.extractedFontCount ?? 0,
      metadata,
      errorCategory: 'version',
      reason: `تم العثور على إصدار قديم من الخطوط (${metadata.fontPackVersion})؛ يلزم التحديث إلى ${QCF_FONT_PACK_VERSION}.`,
    };
  }

  if (metadata.status !== 'ready') {
    return {
      valid: false,
      needsUpdate: false,
      count: metadata.extractedFontCount ?? 0,
      metadata,
      errorCategory: metadata.errorCategory ?? 'integrity',
      reason: metadata.errorMessage || 'الحزمة لم يكتمل تنزيلها أو التحقق منها بعد.',
    };
  }

  const db = await openDb();
  try {
    const pages = new Map<number, number>();
    let invalidReason: string | null = null;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QCF_FONTS_STORE, 'readonly');
      const store = tx.objectStore(QCF_FONTS_STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const rec = cursor.value as Partial<StoredFontRecord> | undefined;
        if (
          !rec ||
          typeof rec.page !== 'number' ||
          rec.page < 1 ||
          rec.page > QCF_TOTAL_PAGES ||
          rec.fileName !== fontFileName(rec.page) ||
          !(rec.buffer instanceof ArrayBuffer)
        ) {
          invalidReason = `سجل خط غير صالح في التخزين المحلي (${String(cursor.key)}).`;
          resolve();
          return;
        }

        const view = new Uint8Array(rec.buffer);
        if (view.byteLength < QCF_MIN_FONT_BYTES || !hasWoff2MagicHeader(view)) {
          invalidReason = `ملف الخط ${rec.fileName} تالف أو غير مكتمل في التخزين المحلي.`;
          resolve();
          return;
        }

        if (pages.has(rec.page)) {
          invalidReason = `يوجد تكرار غير متوقع لملف الخط ${rec.fileName}.`;
          resolve();
          return;
        }
        pages.set(rec.page, view.byteLength);
        cursor.continue();
      };
      req.onerror = () => reject(mapIdbError(req.error, 'تعذر فحص ملفات الخطوط المخزنة'));
    });

    if (invalidReason) {
      return {
        valid: false,
        needsUpdate: false,
        count: pages.size,
        metadata,
        errorCategory: 'integrity',
        reason: invalidReason,
      };
    }

    if (pages.size !== QCF_TOTAL_PAGES) {
      return {
        valid: false,
        needsUpdate: false,
        count: pages.size,
        metadata,
        errorCategory: 'integrity',
        reason: `عدد الخطوط المخزنة (${pages.size}) أقل من المطلوب (${QCF_TOTAL_PAGES}).`,
      };
    }

    for (let page = 1; page <= QCF_TOTAL_PAGES; page++) {
      if (!pages.has(page)) {
        return {
          valid: false,
          needsUpdate: false,
          count: pages.size,
          metadata,
          errorCategory: 'integrity',
          reason: `خط الصفحة ${page} (${fontFileName(page)}) مفقود من التخزين المحلي.`,
        };
      }
    }

    for (const samplePage of QCF_SAMPLE_SIZE_PAGES) {
      const size = pages.get(samplePage) ?? 0;
      if (size <= QCF_MIN_SAMPLE_FONT_BYTES) {
        return {
          valid: false,
          needsUpdate: false,
          count: pages.size,
          metadata,
          errorCategory: 'integrity',
          reason: `ملف العينة ${fontFileName(samplePage)} حجمه غير مكتمل (${size} بايت).`,
        };
      }
    }

    return {
      valid: true,
      needsUpdate: false,
      count: QCF_TOTAL_PAGES,
      metadata,
    };
  } finally {
    db.close();
  }
}
