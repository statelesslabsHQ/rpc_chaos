# RPC Chaos

[![Test](https://github.com/statelesslabsHQ/rpc_chaos/actions/workflows/test.yml/badge.svg)](https://github.com/statelesslabsHQ/rpc_chaos/actions/workflows/test.yml)

**Your transaction timed out. Did it actually fail?**

RPC Chaos sits between your app and a local EVM or Solana node. Drop a submission before it reaches the node, or send it through and hide the response. See whether your keeper, wallet or backend can tell the difference.

## Try it in a minute

With Node.js 22 or newer, run the demo from the repository root. No dependencies, wallet, API key or blockchain required.

```sh
npm run demo
```

A mock sender starts with 100 units and sends 10. The same client hits its 500 ms deadline in both runs, then looks up the receipt using an ID it knew before submitting.

| Fault | Client sees | Receipt | Next decision | Sender balance |
| --- | --- | --- | --- | ---: |
| `drop` | timeout | unknown | poll again | 100 |
| `lose` | timeout | confirmed | stop | 90 |

The mock ledger settles immediately. The balance column shows what happened behind the proxy. The client only sees the timeout and receipt lookup. A missing receipt can also mean pending, so the demo leaves that outcome unresolved.

## Test your app

Use a disposable local development node. **The `lose` fault sends the actual request to the node.** Keep real funds and production credentials out of the experiment.

### EVM · hide the first submission response

Start your local node on port 8545. In a second terminal run

```sh
node cli.js --upstream http://127.0.0.1:8545 --fault lose --nth 1 --ms 10000
```

Point your app at `http://127.0.0.1:9545` and set its deadline below ten seconds. Submit one test transaction. Check the node directly for its receipt and inspect what your app did next. Reset the chain and app state, restart the proxy with `--fault drop`, and repeat.

### Solana · recover after two rate limits

With a local validator on port 8899, run

```sh
node cli.js --upstream http://127.0.0.1:8899 --fault rate-limit \
  --method getLatestBlockhash --times 2
```

Send the following request three times. Expect HTTP 429 twice, then the validator's response.

```sh
curl -i http://127.0.0.1:9545 -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestBlockhash","params":[]}'
```

## Faults and matching

| `--fault` | What happens on a match |
| --- | --- |
| `pass` (default) | Forward normally |
| `drop` | Skip the node, wait, return HTTP 504 |
| `lose` | Forward, discard the node's response, wait, return HTTP 504 |
| `delay` | Wait before delivering the node's response |
| `rate-limit` | Return HTTP 429 immediately |
| `outage` | Return HTTP 503 immediately |

- `drop` and `lose` match `eth_sendRawTransaction`, `eth_sendTransaction` and `sendTransaction` by default. Other faults match all methods. Override either default with `--method NAME`.
- Every match is affected unless limited. `--nth 3` affects only match 3. `--times 2` affects matches 1 and 2. Together they affect matches 3 and 4. The counter is shared across clients and resets on restart.
- `--ms` sets the wait (default 5000). Clients with a shorter deadline see their own timeout first. `--port` changes the listener port (default 9545).

## Inspect a run

Redirect stdout with `> run.jsonl` to save one JSON record per closed request. Startup messages go to stderr. A lost response might look like this

```json
{"request":1,"forwarded":true,"method":"sendTransaction","match":1,"action":"lose","upstreamStatus":200,"status":"disconnected","elapsedMs":501}
```

`forwarded` records an attempted upstream call. HTTP 200 can carry an RPC error. Check chain state separately to determine settlement. Reports omit parameters and response bodies.

## Scope and development

Early preview. Supports single HTTP POST calls up to 2 MiB on loopback. Disable client batching. WebSockets and batches are unsupported. The proxy forwards the body to the configured URL with a JSON content type, ignores incoming headers and paths, and returns HTTP 502 on upstream transport failures or a 30-second upstream timeout.

Run `npm test` for local HTTP integration tests and `node cli.js --help` for options. For a new failure scenario, include a minimal reproduction and the behavior you expected, with credentials and transaction data removed.

Built by [Stateless Labs](https://statelesslabs.xyz/) for developers testing how blockchain applications recover from infrastructure failures.
