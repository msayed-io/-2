import { useEffect, useState } from 'react';
import { MushafLayoutService, type MushafPageLayout } from '../services/MushafLayoutService';
import { QcfFontStorage } from '../services/QcfFontStorage';
import { QCF_TOTAL_PAGES } from '../services/qcfPackConfig';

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

/**
 * Loads both the self-hosted QPC V2 WOFF2 font (`/fonts/qcf/pXXX.woff2`) and layout JSON
 * (`/data/mushaf/page-XXX.json`) for the active page, and automatically prefetches ±2 pages.
 * Never exposes a page for rendering until its exact QPC V2 font is fully loaded.
 */
export function useQcfFont(pageNumber: number): UseQcfFontResult {
  const validPage =
    Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= QCF_TOTAL_PAGES
      ? pageNumber
      : 1;

  const [fontState, setFontState] = useState<{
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

    // 1) Load exact QPC V2 FontFace for this page
    if (QcfFontStorage.isPageFontLoaded(validPage)) {
      setFontState({
        loadedPage: validPage,
        fontFamily: QcfFontStorage.fontId(validPage),
        isLoading: false,
        error: null,
      });
      void QcfFontStorage.prefetchAdjacentPages(validPage, 2);
    } else {
      setFontState({
        loadedPage: null,
        fontFamily: null,
        isLoading: true,
        error: null,
      });

      QcfFontStorage.loadFont(validPage)
        .then((face) => {
          if (cancelled) return;
          if (face.status !== 'loaded') {
            setFontState({
              loadedPage: null,
              fontFamily: null,
              isLoading: false,
              error: `لم يكتمل تحميل خط الصفحة ${validPage}.`,
            });
            return;
          }
          setFontState({
            loadedPage: validPage,
            fontFamily: QcfFontStorage.fontId(validPage),
            isLoading: false,
            error: null,
          });
          void QcfFontStorage.prefetchAdjacentPages(validPage, 2);
        })
        .catch((err) => {
          if (cancelled) return;
          setFontState({
            loadedPage: null,
            fontFamily: null,
            isLoading: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }

    // 2) Load exact QPC V2 line layout JSON for this page
    const cachedLayout = MushafLayoutService.getCachedPage(validPage);
    if (cachedLayout) {
      setLayoutState({
        page: validPage,
        layout: cachedLayout,
        isLoading: false,
        error: null,
      });
      void MushafLayoutService.prefetchPages(validPage, 2);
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
          void MushafLayoutService.prefetchPages(validPage, 2);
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
  }, [validPage]);

  const isCurrentPageLoaded = fontState.loadedPage === validPage && fontState.fontFamily !== null;
  const currentLayout = layoutState.page === validPage ? layoutState.layout : null;

  return {
    pageNumber: validPage,
    fontFamily: isCurrentPageLoaded ? fontState.fontFamily : null,
    isLoaded: isCurrentPageLoaded,
    isLoading: !isCurrentPageLoaded && fontState.isLoading,
    error: fontState.error,
    pageLayout: currentLayout,
    layoutLoading: currentLayout === null && layoutState.isLoading,
    layoutError: layoutState.error,
  };
}
