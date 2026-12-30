import { createHash, timingSafeEqual } from 'node:crypto';

interface Env {
  /** Workers VPC binding: a private route through the tunnel to Minutes on the home machine. */
  APP: { fetch(url: string, init: Request): Promise<Response> };
  APP_PASSWORD?: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Minutes has no login of its own, so this is the only thing between the internet and the recordings. */
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const expected = env.APP_PASSWORD && `Basic ${btoa(`minutes:${env.APP_PASSWORD}`)}`;
    if (!expected || !timingSafeEqual(sha(req.headers.get('authorization') ?? ''), sha(expected))) {
      return new Response('Login required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Minutes", charset="UTF-8"' } });
    }
    // Browsers attach Basic credentials to requests started by other sites too; don't let those change anything.
    const site = req.headers.get('sec-fetch-site');
    if (!['GET', 'HEAD'].includes(req.method) && site && site !== 'same-origin') return new Response('Forbidden', { status: 403 });

    const { pathname, search } = new URL(req.url);
    const upstream = new Request(req);
    upstream.headers.delete('authorization');
    try {
      return await env.APP.fetch(`http://127.0.0.1:3001${pathname}${search}`, upstream);
    } catch {
      // 5xx makes the recorder keep the chunk and retry.
      return new Response('Minutes is offline: the computer it runs on is asleep, off or disconnected.', { status: 503 });
    }
  },
};
