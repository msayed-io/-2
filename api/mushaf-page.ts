import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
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
}
