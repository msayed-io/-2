import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

const OFFICIAL_QCF_ZIP_URL =
  'https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip';
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;

function resolveRangeHeader(reqUrl: string | undefined, rawRange: string | string[] | undefined): string {
  if (typeof rawRange === 'string' && /^bytes=\d+-\d*$/i.test(rawRange.trim())) {
    return rawRange.trim();
  }
  if (reqUrl) {
    try {
      const parsed = new URL(reqUrl, 'http://localhost');
      const startRaw = parsed.searchParams.get('start');
      const endRaw = parsed.searchParams.get('end');
      if (startRaw !== null && endRaw !== null) {
        const start = Number.parseInt(startRaw, 10);
        const end = Number.parseInt(endRaw, 10);
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start) {
          const clampedEnd = Math.min(end, start + MAX_CHUNK_BYTES - 1);
          return `bytes=${start}-${clampedEnd}`;
        }
      }
    } catch {
      // fall through to default chunk
    }
  }
  return `bytes=0-${MAX_CHUNK_BYTES - 1}`;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  const ac = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) ac.abort();
  };
  res.on('close', onClose);

  try {
    const rangeHeader = resolveRangeHeader(req.url, req.headers.range);
    const upstream = await fetch(OFFICIAL_QCF_ZIP_URL, {
      method: req.method,
      headers: {
        Range: rangeHeader,
        'User-Agent': 'Murattal-QCF-Proxy/1.0',
      },
      redirect: 'follow',
      cache: 'no-store',
      signal: ac.signal,
    });

    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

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
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Upstream fetch failed' }));
    }
  } finally {
    res.off('close', onClose);
  }
}
