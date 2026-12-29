import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createProxy, listen } from './proxy.js';

async function fixture(t, options) {
  const received = [];
  const events = [];
  const node = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(body);
    res.writeHead(200, { 'content-type': 'application/json' }).end(body);
  });
  const upstream = await listen(node);
  t.after(() => { node.close(); });
  const proxy = createProxy({ upstream, ms: 30, report: e => events.push(e), ...options });
  const url = await listen(proxy);
  t.after(() => { proxy.close(); });
  const post = body => fetch(url, { method: 'POST', body });
  const call = method => post(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: ['private-data'] }));
  return { received, events, post, call };
}

for (const method of ['eth_sendRawTransaction', 'eth_sendTransaction', 'sendTransaction']) {
  for (const fault of ['drop', 'lose']) {
    test(fault + ' ' + method, async t => {
      const { received, events, call } = await fixture(t, { fault, nth: 1 });
      assert.equal((await call('getBalance')).status, 200);
      assert.equal((await call(method)).status, 504);
      assert.equal(received.length, fault === 'lose' ? 2 : 1);
      assert.equal((await call(method)).status, 200);
      assert.equal(events[1].action, fault);
      assert.equal(events[1].forwarded, fault === 'lose');
      assert.ok(!JSON.stringify(events).includes('private-data'));
    });
  }
}

test('rate limit only the second and third matching calls', async t => {
  const { call, received } = await fixture(t, {
    fault: 'rate-limit', method: 'eth_call', nth: 2, times: 2,
  });
  const statuses = [];
  for (const method of ['eth_call', 'eth_call', 'getHealth', 'eth_call', 'eth_call']) {
    statuses.push((await call(method)).status);
  }
  assert.deepEqual(statuses, [200, 429, 200, 429, 200]);
  assert.equal(received.length, 3);
});

test('outage recovers after one match', async t => {
  const { call } = await fixture(t, { fault: 'outage', times: 1 });
  assert.equal((await call('getHealth')).status, 503);
  assert.equal((await call('getHealth')).status, 200);
});

test('delay preserves exact request and response bytes', async t => {
  const { post, received } = await fixture(t, { fault: 'delay', ms: 60 });
  const body = '{"method":"eth_call", "id":9007199254740993}';
  const before = Date.now();
  assert.equal(await (await post(body)).text(), body);
  assert.ok(Date.now() - before >= 55);
  assert.deepEqual(received, [body]);
});

test('reject malformed input and batches before forwarding', async t => {
  const { post, received } = await fixture(t, {});
  for (const body of ['{', 'null', '{}', '[{"method":"sendTransaction"}]']) {
    assert.equal((await post(body)).status, 400);
  }
  assert.deepEqual(received, []);
});

test('reject remote upstreams and invalid configuration', () => {
  assert.throws(() => createProxy({ upstream: 'http://example.org' }));
  for (const options of [{ nth: 0 }, { times: -1 }, { ms: NaN }, { fault: 'oops' }]) {
    assert.throws(() => createProxy({ upstream: 'http://127.0.0.1:8545', ...options }));
  }
});
