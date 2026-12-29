/**
 * Content-Security-Policy of the site — single source of truth.
 *
 * `vercel.json` (production) and the Vite dev/preview server (vite.config.ts) both use the
 * production string built here; `tests/security-headers.test.ts` verifies they stay identical.
 *
 * QuranLab hosts are the official list of https://sdk.quranlab.ai/docs/quickstart/web (script,
 * frame and connect). `'wasm-unsafe-eval'` is required by the Flutter `--wasm` build of the
 * quran_tarteel engine (`public/quran-tarteel/main.dart.wasm`). COOP/COEP are NOT set: the
 * engine runs on the main thread and does not use SharedArrayBuffer (INTEGRATION_WEB.md).
 */
const QURANLAB_SCRIPT_HOSTS = [
  'https://web.quranlab.ai',
  'https://web2.quranlab.ai',
  'https://web-b.tajweedformer.com',
  'https://web-g.tajweedformer.com',
  'https://web-a.tajweedformer.com',
];
const QURANLAB_CONNECT_HOSTS = [
  ...QURANLAB_SCRIPT_HOSTS,
  'https://api.quranlab.ai',
  'https://api-b.tajweedformer.com',
  'https://api-g.tajweedformer.com',
  'https://api-a.tajweedformer.com',
  'https://*.r2.cloudflarestorage.com',
];

export const QURANLAB_SCRIPT_SRC = QURANLAB_SCRIPT_HOSTS.join(' ');
export const QURANLAB_CONNECT_SRC = QURANLAB_CONNECT_HOSTS.join(' ');

export function buildContentSecurityPolicy(options: { dev?: boolean } = {}): string {
  const dev = options.dev === true;
  const scriptEval = dev ? "'unsafe-eval' " : '';
  const devConnect = dev ? ' ws: wss: http://localhost:3000 http://0.0.0.0:3000' : '';
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${scriptEval}blob: ${QURANLAB_SCRIPT_SRC}`,
    `frame-src 'self' ${QURANLAB_SCRIPT_SRC}`, // the model runs inside QuranLab's hosted iframe
    `connect-src 'self' https://github.com https://release-assets.githubusercontent.com https://objects.githubusercontent.com https://raw.githubusercontent.com https://api.quran.com https://everyayah.com https://*.everyayah.com https://cdn.islamic.network https://*.islamic.network https://audio.qurancdn.com https://verses.quran.com ${QURANLAB_CONNECT_SRC}${devConnect}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com blob:",
    "img-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "media-src 'self' blob: https://everyayah.com https://*.everyayah.com https://cdn.islamic.network https://*.islamic.network https://audio.qurancdn.com https://verses.quran.com",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');
}

/** Production CSP (what vercel.json must contain verbatim). */
export const PRODUCTION_CONTENT_SECURITY_POLICY = buildContentSecurityPolicy({ dev: false });
export const PERMISSIONS_POLICY = 'microphone=(self)';
