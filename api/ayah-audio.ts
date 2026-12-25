import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

const RECITER_UPSTREAMS: Record<
  string,
  { folder: string; islamicSlug: string; islamicBitrate: number; fallbackFolder?: string }
> = {
  husary: {
    folder: 'Husary_128kbps',
    islamicSlug: 'ar.husary',
    islamicBitrate: 128,
  },
  minshawy: {
    folder: 'Minshawy_Murattal_128kbps',
    islamicSlug: 'ar.minshawi',
    islamicBitrate: 128,
  },
  minshawy_mujawwad: {
    folder: 'Minshawy_Mujawwad_192kbps',
    islamicSlug: 'ar.minshawimujawwad',
    islamicBitrate: 64,
  },
  husary_muallim: {
    folder: 'Husary_Muallim_128kbps',
    fallbackFolder: 'Husary_128kbps',
    islamicSlug: 'ar.husary',
    islamicBitrate: 128,
  },
};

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
    const parsed = new URL(req.url || '/', 'http://localhost');
    const reciterId = parsed.searchParams.get('reciter') || 'husary';
    const reciter = RECITER_UPSTREAMS[reciterId];
    const surah = Number.parseInt(parsed.searchParams.get('surah') || '', 10);
    const ayah = Number.parseInt(parsed.searchParams.get('ayah') || '', 10);
    const globalRaw = parsed.searchParams.get('global');
    const globalNum = globalRaw ? Number.parseInt(globalRaw, 10) : null;

    if (
      !reciter ||
      !Number.isInteger(surah) ||
      surah < 1 ||
      surah > 114 ||
      !Number.isInteger(ayah) ||
      ayah < 1 ||
      ayah > 286
    ) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Invalid reciter, surah, or ayah parameter' }));
      return;
    }

    const code = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}`;
    const candidateUrls = [`https://everyayah.com/data/${reciter.folder}/${code}.mp3`];
    if (reciter.fallbackFolder) {
      candidateUrls.push(`https://everyayah.com/data/${reciter.fallbackFolder}/${code}.mp3`);
    }
    if (globalNum && Number.isInteger(globalNum) && globalNum >= 1 && globalNum <= 6236) {
      candidateUrls.push(
        `https://cdn.islamic.network/quran/audio/${reciter.islamicBitrate}/${reciter.islamicSlug}/${globalNum}.mp3`,
      );
    }

    const upstreamHeaders: Record<string, string> = {
      'User-Agent': 'Murattal-Audio-Proxy/1.0',
    };
    const rawRange = req.headers?.range;
    if (typeof rawRange === 'string' && /^bytes=\d+-\d*$/i.test(rawRange.trim())) {
      upstreamHeaders.Range = rawRange.trim();
    }

    let upstream: Response | null = null;
    for (const targetUrl of candidateUrls) {
      try {
        const resp = await fetch(targetUrl, {
          method: req.method,
          headers: upstreamHeaders,
          redirect: 'follow',
          signal: ac.signal,
        });
        if (resp.ok || resp.status === 206) {
          upstream = resp;
          break;
        }
      } catch {
        if (ac.signal.aborted) return;
      }
    }

    if (!upstream) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'All upstream audio sources failed' }));
      return;
    }

    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    const contentLength = upstream.headers.get('content-length');
    const contentRange = upstream.headers.get('content-range');
    if (contentLength) res.setHeader('Content-Length', contentLength);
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
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Upstream audio proxy failed',
        }),
      );
    }
  } finally {
    res.off('close', onClose);
  }
}
