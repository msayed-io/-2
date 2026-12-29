/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** QuranLab Web key (origin-bound). Set in the Vercel project environment; never written to a file. */
  readonly VITE_QURANLAB_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
