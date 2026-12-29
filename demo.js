import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { createProxy, listen } from './proxy.js';

// A toy ledger with immediate settlement. The client knows the transaction
// identifier before submission, as it would for a locally signed transaction.
async function run(fault) {
  const id = 'demo-transfer';
  const settled = new Set();
  let balance = 100;
  const node = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { method, params } = JSON.parse(body);
    const [tx] = params;
    let result;
    if (method === 'eth_sendRawTransaction') {
      if (!settled.has(tx)) balance -= 10;
      settled.add(tx);
      result = tx;
    } else if (method === 'eth_getTransactionReceipt') {
      result = settled.has(tx) ? { status: '0x1' } : null;
    } else {
      res.writeHead(400).end();
      return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  });
  const proxy = createProxy({ upstream: await listen(node), fault, nth: 1 });
  try {
    const url = await listen(proxy);
    async function call(method, timeout = 2000) {
      const response = await fetch(url, {
        method: 'POST', signal: AbortSignal.timeout(timeout),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [id] }),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return (await response.json()).result;
    }

    await assert.rejects(call('eth_sendRawTransaction', 500), { name: 'TimeoutError' });
    const receipt = await call('eth_getTransactionReceipt');
    assert.equal(receipt?.status ?? null, fault === 'lose' ? '0x1' : null);
    assert.equal(balance, fault === 'lose' ? 90 : 100);
    console.log(fault.padEnd(6), 'timeout   ', receipt ? 'confirmed    stop      ' : 'unknown      poll again', balance);
  } finally {
    proxy.close();
    node.close();
  }
}

console.log('Mock sender starts each run with 100 units and sends 10.');
console.log('Fault  Client     Receipt      Decision   Balance');
await run('drop');
await run('lose');
