/**
 * tajweedformer.d.ts — Ambient declaration for the real SDK package.
 *
 * Declared in a standalone .d.ts (no top-level imports/exports) so the
 * `declare module` below is an AMBIENT module declaration, which lets
 * `await import('@quran-lab/tajweedformer')` in modelManager.ts type-check in
 * a consumer project BEFORE the package is installed, without us vendoring
 * the SDK. Once the real package is installed its own types take over (both
 * shapes are compatible: the npm package exports `TajweedClient` directly —
 * web quickstart: `import { TajweedClient } from '@quran-lab/tajweedformer'`).
 */

declare module '@quran-lab/tajweedformer' {
  export interface TajweedClientLike {
    model(): Promise<any>;
    prefetch?(): Promise<void>;
    storage?: string;
    removeModels?(): Promise<void>;
    diagnose?(): Promise<unknown>;
  }
  export const TajweedClient: {
    create(opts: {
      key: string;
      storage?: string;
      threads?: string;
      appId?: string;
    }): Promise<TajweedClientLike>;
  };
  export const QuranLab:
    | {
        TajweedClient: {
          create(opts: {
            key: string;
            storage?: string;
            threads?: string;
            appId?: string;
          }): Promise<TajweedClientLike>;
        };
      }
    | undefined;
}
