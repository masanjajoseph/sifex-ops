import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';

test('Spring refusals and transport failures never replay writes', async () => {
  const calls: string[] = [];
  const service = createServer((req, res) => {
    calls.push(req.url!);
    assert.match(req.headers.authorization ?? '', /^Bearer /);
    const status = Number(req.url!.slice(1));
    if (status === 302) res.setHeader('Location', '/200');
    res.writeHead(status);
    res.end(JSON.stringify({ success: false }));
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  const address = service.address();
  assert(address && typeof address === 'object');
  process.env.SPRING_API_URL = 'http://127.0.0.1:' + address.port;
  process.env.SIFEX_JWT_SECRET = randomBytes(32).toString('hex');
  const { springApiFetch } = await import('../lib/spring-api');
  const init = { method: 'POST', user: { id: 'test' }, body: '{}' };
  try {
    for (const code of [401, 403, 409, 500]) {
      assert.equal((await springApiFetch('/' + code, init)).status, code);
    }
    assert.equal((await springApiFetch('/302', init)).status, 503);
    assert.deepEqual(calls, ['/401', '/403', '/409', '/500', '/302']);
  } finally {
    service.close();
    await once(service, 'close');
  }
  assert.equal((await springApiFetch('/200', init)).status, 503);
});
