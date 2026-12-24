import { useCallback, useEffect, useRef, useState } from 'react';
import { MushafLayoutService, type MushafPageLayout } from '../services/MushafLayoutService';
import {
  QcfFontStorage,
  type QcfErrorCategory,
  type QcfFontPackMetadata,
  type QcfPackUiState,
  type QcfProgressEvent,
} from '../services/QcfFontStorage';
import { formatCategoryLabelAr, QcfPackError, QCF_TOTAL_PAGES } from '../services/qcfPackConfig';

export interface UseQcfFontResult {
  pageNumber: number;
  fontFamily: string | null;
  isLoaded: boolean;
  isLoading: boolean;
  error: string | null;
  pageLayout: MushafPageLayout | null;
  layoutLoading: boolean;
  layoutError: string | null;
}

export function useQcfFont(pageNumber: number, packReady: boolean): UseQcfFontResult {
  const validPage =
    Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= QCF_TOTAL_PAGES
      ? pageNumber
      : 1;

  const [state, setState] = useState<{
    loadedPage: number | null;
    fontFamily: string | null;
    isLoading: boolean;
    error: string | null;
  }>(() => {
    const ready = QcfFontStorage.isPageFontLoaded(validPage);
    return {
      loadedPage: ready ? validPage : null,
      fontFamily: ready ? QcfFontStorage.fontId(validPage) : null,
      isLoading: !ready,
      error: null,
    };
  });

  const [layoutState, setLayoutState] = useState<{
    page: number | null;
    layout: MushafPageLayout | null;
    isLoading: boolean;
    error: string | null;
  }>(() => {
    const cached = MushafLayoutService.getCachedPage(validPage);
    return {
      page: cached ? validPage : null,
      layout: cached,
      isLoading: !cached,
      error: null,
    };
  });

  useEffect(() => {
    let cancelled = false;

    // 1) Load per-page WOFF2 FontFace (pXXX.woff2 -> QCF_PXXX)
    if (QcfFontStorage.isPageFontLoaded(validPage)) {
      const family = QcfFontStorage.fontId(validPage);
      setState({
        loadedPage: validPage,
        fontFamily: family,
        isLoading: false,
        error: null,
      });
      if (packReady) {
        void QcfFontStorage.prefetchAdjacentPages(validPage, 2);
      }
    } else {
      setState({
        loadedPage: null,
        fontFamily: null,
        isLoading: true,
        error: null,
      });

      QcfFontStorage.loadFont(validPage)
        .then((face) => {
          if (cancelled) return;
          if (face.status !== 'loaded') {
            setState({
              loadedPage: null,
              fontFamily: null,
              isLoading: false,
              error: `لم يكتمل تحميل خط الصفحة ${validPage}.`,
            });
            return;
          }
          setState({
            loadedPage: validPage,
            fontFamily: QcfFontStorage.fontId(validPage),
            isLoading: false,
            error: null,
          });
          if (packReady) {
            void QcfFontStorage.prefetchAdjacentPages(validPage, 2);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          setState({
            loadedPage: null,
            fontFamily: null,
            isLoading: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }

    // 2) Load per-page QCF V2 PUA glyph layout (cached in IndexedDB)
    const cachedLayout = MushafLayoutService.getCachedPage(validPage);
    if (cachedLayout) {
      setLayoutState({
        page: validPage,
        layout: cachedLayout,
        isLoading: false,
        error: null,
      });
      if (packReady) {
        void MushafLayoutService.prefetchPages(validPage, 2);
      }
    } else {
      setLayoutState({
        page: null,
        layout: null,
        isLoading: true,
        error: null,
      });

      MushafLayoutService.getPage(validPage)
        .then((layout) => {
          if (cancelled) return;
          setLayoutState({
            page: validPage,
            layout,
            isLoading: false,
            error: null,
          });
          if (packReady) {
            void MushafLayoutService.prefetchPages(validPage, 2);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          setLayoutState({
            page: null,
            layout: null,
            isLoading: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }

    return () => {
      cancelled = true;
    };
  }, [validPage, packReady]);

  const isCurrentPageLoaded = state.loadedPage === validPage && state.fontFamily !== null;
  const currentLayout = layoutState.page === validPage ? layoutState.layout : null;

  return {
    pageNumber: validPage,
    fontFamily: isCurrentPageLoaded ? state.fontFamily : null,
    isLoaded: isCurrentPageLoaded,
    isLoading: !isCurrentPageLoaded && state.isLoading,
    error: state.error,
    pageLayout: currentLayout,
    layoutLoading: currentLayout === null && layoutState.isLoading,
    layoutError: layoutState.error,
  };
}

export interface QcfPackManagerState {
  uiState: QcfPackUiState;
  checking: boolean;
  progress: QcfProgressEvent;
  metadata: QcfFontPackMetadata | null;
  storedCount: number;
  error: { category?: QcfErrorCategory; categoryLabel: string; message: string } | null;
  startDownload: () => Promise<boolean>;
  cancelDownload: () => void;
  deleteAllFonts: () => Promise<void>;
  refreshStatus: () => Promise<void>;
}

export function useQcfPackManager(): QcfPackManagerState {
  const [uiState, setUiState] = useState<QcfPackUiState>('needs_download');
  const [checking, setChecking] = useState<boolean>(true);
  const [progress, setProgress] = useState<QcfProgressEvent>({
    percent: 0,
    stage: 'التحقق من حالة خطوط المصحف...',
  });
  const [metadata, setMetadata] = useState<QcfFontPackMetadata | null>(null);
  const [storedCount, setStoredCount] = useState<number>(0);
  const [error, setError] = useState<{
    category?: QcfErrorCategory;
    categoryLabel: string;
    message: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const refreshStatus = useCallback(async () => {
    setChecking(true);
    try {
      const snap = await QcfFontStorage.getPackStatus();
      setUiState(snap.uiState);
      setMetadata(snap.integrity.metadata);
      setStoredCount(snap.integrity.count);
      if (snap.uiState === 'ready') {
        setError(null);
        setProgress({ percent: 100, stage: 'اكتمل تهيئة خطوط المصحف الشريف' });
      } else if (snap.uiState === 'needs_update') {
        setError({
          category: 'version',
          categoryLabel: formatCategoryLabelAr('version'),
          message: snap.integrity.reason ?? 'يتوفر إصدار أحدث من حزمة خطوط المصحف.',
        });
      } else if (snap.uiState === 'failed') {
        setError({
          category: snap.integrity.errorCategory,
          categoryLabel: formatCategoryLabelAr(snap.integrity.errorCategory),
          message: snap.integrity.reason ?? 'فشل آخر تنزيل لحزمة الخطوط.',
        });
      } else {
        setError(null);
      }
    } catch (err) {
      const category = err instanceof QcfPackError ? err.category : 'storage';
      setUiState('failed');
      setError({
        category,
        categoryLabel: formatCategoryLabelAr(category),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    return () => {
      abortRef.current?.abort();
      QcfFontStorage.cancelDownload();
    };
  }, [refreshStatus]);

  const startDownload = useCallback(async (): Promise<boolean> => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setUiState('downloading');
    setError(null);
    setProgress({ percent: 0, stage: 'التحقق من الحزمة المحفوظة والإصدار...' });

    try {
      await QcfFontStorage.downloadAndExtractFonts((evt) => {
        setProgress(evt);
      }, ac.signal);
      await refreshStatus();
      return true;
    } catch (err) {
      const category = err instanceof QcfPackError ? err.category : 'network';
      const message = err instanceof Error ? err.message : String(err);
      if (category === 'cancelled') {
        setProgress({ percent: 0, stage: 'تم إلغاء التنزيل' });
        await refreshStatus();
        return false;
      }
      setUiState('failed');
      setError({
        category,
        categoryLabel: formatCategoryLabelAr(category),
        message,
      });
      return false;
    } finally {
      if (abortRef.current === ac) {
        abortRef.current = null;
      }
    }
  }, [refreshStatus]);

  const cancelDownload = useCallback(() => {
    abortRef.current?.abort();
    QcfFontStorage.cancelDownload();
  }, []);

  const deleteAllFonts = useCallback(async () => {
    abortRef.current?.abort();
    MushafLayoutService.clearMemoryCache();
    await QcfFontStorage.clearAllFonts();
    setProgress({ percent: 0, stage: 'تم حذف جميع خطوط المصحف من التخزين المحلي' });
    await refreshStatus();
  }, [refreshStatus]);

  return {
    uiState,
    checking,
    progress,
    metadata,
    storedCount,
    error,
    startDownload,
    cancelDownload,
    deleteAllFonts,
    refreshStatus,
  };
}
