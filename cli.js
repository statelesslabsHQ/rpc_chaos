import { parseArgs } from 'node:util';
import { createProxy, faults, listen } from './proxy.js';

try {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: {
    upstream: string, port: string, fault: string, method: string,
    nth: string, times: string, ms: string, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help || !values.upstream) {
    console.log(`Usage: node cli.js --upstream http://127.0.0.1:8545 [options]
  --port PORT    Listen on 127.0.0.1 (default 9545)
  --fault NAME   ${faults.join(', ')} (default pass)
  --method NAME  Match one exact RPC method
  --nth N        Start at match N (one fault unless --times is set)
  --times N      Affect N consecutive matches (default all without --nth)
  --ms N         Delay or timeout in milliseconds (default 5000)

drop and lose target transaction submissions by default.
Use only with disposable local nodes. lose forwards real submissions.`);
    if (!values.help) process.exitCode = 1;
  } else {
    const port = Number(values.port ?? 9545);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
    const url = new URL(values.upstream);
    if (Number(url.port || 80) === port) throw new Error('Choose a different upstream port');
    const proxy = createProxy({
      upstream: url, method: values.method, fault: values.fault,
      nth: values.nth === undefined ? undefined : Number(values.nth),
      times: values.times === undefined ? undefined : Number(values.times),
      ms: values.ms === undefined ? undefined : Number(values.ms),
      report: event => console.log(JSON.stringify(event)),
    });
    console.error('RPC Chaos listening at', await listen(proxy, port));
  }
} catch (error) {
  console.error('RPC Chaos:', error.message);
  process.exitCode = 1;
}
