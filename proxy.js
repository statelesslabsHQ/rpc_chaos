import { createServer } from 'node:http';

export const faults = ['pass', 'drop', 'lose', 'delay', 'rate-limit', 'outage'];
const submissions = new Set(['eth_sendRawTransaction', 'eth_sendTransaction', 'sendTransaction']);

export function createProxy({
  upstream, fault = 'pass', method, nth, times, ms = 5000, report = () => {},
}) {
  const target = new URL(upstream);
  if (target.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname)
      || target.username || target.password) {
    throw new Error('Use an HTTP loopback development node without credentials');
  }
  if (!faults.includes(fault)) throw new Error('Unknown fault');
  if (method !== undefined && !method) throw new Error('Expected a method name');
  if (nth !== undefined && (!Number.isSafeInteger(nth) || nth < 1)) {
    throw new Error('nth must be a positive integer');
  }
  if (times !== undefined && (!Number.isSafeInteger(times) || times < 1)) {
    throw new Error('times must be a positive integer');
  }
  const first = nth ?? 1;
  const count = times ?? (nth === undefined ? Infinity : 1);
  if (!Number.isInteger(ms) || ms < 1 || ms > 600000) {
    throw new Error('ms must be between 1 and 600000');
  }

  let matches = 0;
  let requests = 0;
  return createServer(async (req, res) => {
    const event = { request: ++requests, forwarded: false };
    const start = Date.now();
    let timer;
    res.on('close', () => {
      clearTimeout(timer);
      report({ ...event, status: res.writableFinished ? res.statusCode : 'disconnected',
        elapsedMs: Date.now() - start });
    });

    function reply(status, body = '', type = 'text/plain') {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    }

    if (req.method !== 'POST') return reply(405, 'Use POST');
    let body;
    let rpc;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) return reply(413);
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
      rpc = JSON.parse(body);
    } catch {
      return reply(400, 'Invalid JSON');
    }
    if (Array.isArray(rpc) || typeof rpc?.method !== 'string' || !rpc.method) {
      return reply(400, 'Expected a single RPC call with a method');
    }

    event.method = rpc.method;
    const transactionFault = fault === 'drop' || fault === 'lose';
    const eligible = method ? rpc.method === method : !transactionFault || submissions.has(rpc.method);
    if (eligible) event.match = ++matches;
    const action = eligible && matches >= first && matches - first < count ? fault : 'pass';
    event.action = action;

    if (action === 'rate-limit') return reply(429, 'Rate limited');
    if (action === 'outage') return reply(503, 'Unavailable');
    if (action === 'drop') {
      timer = setTimeout(() => reply(504, 'RPC timeout'), ms);
      return;
    }

    try {
      event.forwarded = true;
      const response = await fetch(target, {
        method: 'POST', body, headers: { 'content-type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(30000),
      });
      event.upstreamStatus = response.status;
      const data = Buffer.from(await response.arrayBuffer());
      if (res.destroyed) return;
      if (action === 'lose') {
        timer = setTimeout(() => reply(504, 'RPC timeout'), ms);
        return;
      }
      const deliver = () => reply(response.status, data,
        response.headers.get('content-type') || 'application/json');
      if (action === 'delay') timer = setTimeout(deliver, ms);
      else deliver();
    } catch {
      reply(502, 'Upstream request failed');
    }
  });
}

export function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve('http://127.0.0.1:' + server.address().port);
    });
  });
}
