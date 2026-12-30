import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../../../deploy/cloudflare/worker.mts';

test('cloudflare worker: nothing reaches the app without the password', async () => {
  const seen: { url: string; req: Request }[] = [];
  const APP = { fetch: async (url: string, req: Request) => (seen.push({ url, req }), new Response('app')) };
  const call = (env: object, headers: Record<string, string> = {}, method = 'GET') =>
    worker.fetch(new Request('https://minutes.example/api/search?q=a%20b', { method, headers }), { APP, ...env });
  const auth = (pw: string) => ({ authorization: `Basic ${btoa(`minutes:${pw}`)}` });
  const env = { APP_PASSWORD: 'right' };

  assert.equal((await call(env)).status, 401);
  assert.equal((await call(env, auth('wrong'))).status, 401);
  assert.equal((await call({}, auth('undefined'))).status, 401); // secret not set: closed, not open
  assert.equal((await call({ APP_PASSWORD: '' }, auth(''))).status, 401);
  assert.equal((await call(env, { ...auth('right'), 'sec-fetch-site': 'cross-site' }, 'POST')).status, 403);
  assert.equal(seen.length, 0);

  assert.equal((await call(env, auth('right'))).status, 200);
  assert.equal((await call(env, { ...auth('right'), 'sec-fetch-site': 'same-origin' }, 'POST')).status, 200);
  assert.equal(seen[0].url, 'http://127.0.0.1:3001/api/search?q=a%20b');
  assert.equal(seen[0].req.headers.get('authorization'), null);

  const down = { APP: { fetch: async () => { throw new Error('tunnel down'); } }, APP_PASSWORD: 'right' };
  assert.equal((await worker.fetch(new Request('https://minutes.example/', { headers: auth('right') }), down)).status, 503);
});
