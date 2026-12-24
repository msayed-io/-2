import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { defineConfig, type Plugin } from 'vite';

const OFFICIAL_QCF_ZIP_URL =
  'https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip';

function qcfFontsProxyPlugin(): Plugin {
  return {
    name: 'qcf-fonts-proxy',
    configureServer(server) {
      server.middlewares.use('/api/qcf-fonts.zip', async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        const ac = new AbortController();
        const abortUpstream = () => ac.abort();
        req.on('close', abortUpstream);
        try {
          const upstream = await fetch(OFFICIAL_QCF_ZIP_URL, {
            method: req.method,
            redirect: 'follow',
            cache: 'no-store',
            signal: ac.signal,
          });
          res.statusCode = upstream.status;
          const contentType = upstream.headers.get('content-type') || 'application/zip';
          const contentLength = upstream.headers.get('content-length');
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');
          if (contentLength) {
            res.setHeader('Content-Length', contentLength);
          }
          if (req.method === 'HEAD' || !upstream.body) {
            res.end();
            return;
          }
          const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
          nodeStream.on('error', () => {
            if (!res.headersSent) res.statusCode = 502;
            res.end();
          });
          nodeStream.pipe(res);
        } catch (err) {
          if (ac.signal.aborted) return;
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Upstream fetch failed',
            }),
          );
        } finally {
          req.off('close', abortUpstream);
        }
      });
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
        apply: 'build',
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
      format: 'es',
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
