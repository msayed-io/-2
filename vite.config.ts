import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { defineConfig, type Plugin } from 'vite';

const OFFICIAL_QCF_ZIP_URL =
  'https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip';

const MAX_PROXY_QUERY_CHUNK_BYTES = 8 * 1024 * 1024;

function resolveUpstreamRangeHeader(reqUrl: string | undefined, rawRange: string | string[] | undefined): string | null {
  if (typeof rawRange === 'string' && /^bytes=\d+-\d*$/i.test(rawRange.trim())) {
    return rawRange.trim();
  }
  if (!reqUrl) return null;
  try {
    const parsed = new URL(reqUrl, 'http://localhost');
    const startRaw = parsed.searchParams.get('start');
    const endRaw = parsed.searchParams.get('end');
    if (startRaw !== null && endRaw !== null) {
      const start = Number.parseInt(startRaw, 10);
      const end = Number.parseInt(endRaw, 10);
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start) {
        const clampedEnd = Math.min(end, start + MAX_PROXY_QUERY_CHUNK_BYTES - 1);
        return `bytes=${start}-${clampedEnd}`;
      }
    }
  } catch {
    // ignore malformed query URL
  }
  return null;
}

function attachQcfFontsProxyMiddleware(middlewares: { use: (route: string, fn: (req: any, res: any) => void) => void }): void {
  middlewares.use('/api/qcf-fonts.zip', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end('Method Not Allowed');
      return;
    }

    const ac = new AbortController();
    const onResClose = () => {
      if (!res.writableFinished) {
        ac.abort();
      }
    };
    res.on('close', onResClose);

    try {
      const rangeHeader = resolveUpstreamRangeHeader(req.url, req.headers?.range);
      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'Murattal-QCF-Proxy/1.0',
      };
      if (rangeHeader) {
        upstreamHeaders.Range = rangeHeader;
      }

      const upstream = await fetch(OFFICIAL_QCF_ZIP_URL, {
        method: req.method,
        headers: upstreamHeaders,
        redirect: 'follow',
        cache: 'no-store',
        signal: ac.signal,
      });

      res.statusCode = upstream.status;
      const contentType = upstream.headers.get('content-type') || 'application/zip';
      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Accept-Ranges', acceptRanges);
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }

      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.statusCode = 502;
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (ac.signal.aborted) return;
      if (!res.headersSent) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      if (!res.writableEnded) {
        res.end(
          JSON.stringify({
            error: err instanceof Error ? err.message : 'Upstream fetch failed',
          }),
        );
      }
    } finally {
      res.off('close', onResClose);
    }
  });

  middlewares.use('/api/mushaf-page', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end('Method Not Allowed');
      return;
    }
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const pageNum = Number.parseInt(parsed.searchParams.get('page') || '', 10);
      if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > 604) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Invalid page number (1..604)' }));
        return;
      }
      const padded = String(pageNum).padStart(3, '0');
      const targetUrl = `https://raw.githubusercontent.com/msayed-io/sakina/main/public/data/mushaf/page-${padded}.json`;
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: { 'User-Agent': 'Murattal-QCF-Proxy/1.0' },
        redirect: 'follow',
      });
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const body = await upstream.text();
      res.end(body);
    } catch (err) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Upstream fetch failed' }));
    }
  });
}

function qcfFontsProxyPlugin(): Plugin {
  return {
    name: 'qcf-fonts-proxy',
    configureServer(server) {
      attachQcfFontsProxyMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachQcfFontsProxyMiddleware(server.middlewares);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      qcfFontsProxyPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    worker: {
      format: 'es' as const,
    },
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'fflate'],
      exclude: ['@quran-lab/tajweedformer'],
    },
    build: {
      rollupOptions: {
        external: [/^node:/],
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
