import { test } from 'node:test';
import assert from 'node:assert/strict';

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';

import {
  createLineSplitter,
  createRedactor,
  createTail,
  stripAnsi,
} from '../src/core/logs.js';
import {
  collectSecretValues,
  installOutputMask,
  maskErrorInPlace,
  maskUncaughtErrors,
  maskValues,
  withheldErrorText,
} from '../src/server/outputMask.mjs';
import { isSecretName } from '../src/server/secretNames.mjs';

const OUTPUT_MASK = new URL('../src/server/outputMask.mjs', import.meta.url);

// Built at run time from parts: never a key-shaped literal in this file.
const fakeKey = (tag = 'crash') =>
  ['sk', 'test', tag, randomBytes(12).toString('hex')].join('-');

function recordingStream() {
  const calls = [];
  const stream = {
    calls,
    write(chunk, ...rest) {
      calls.push({ chunk, rest });
      const callback = rest.find((arg) => typeof arg === 'function');
      if (callback) callback();
      return true;
    },
  };
  return stream;
}

test('collectSecretValues takes the long values of secret-like names', () => {
  assert.deepEqual(
    collectSecretValues({
      OHGO_API_KEY: 'sk-test-1234567890',
      TFL_APP_KEY: 'short',
      FIRMS_MAP_KEY: 'sk-test-abcdefgh',
      OPENSKY_CLIENT_ID: 'sk-test-client-0001',
      PATH: '/usr/bin:/bin',
      HOME: '/Users/someone',
    }),
    ['sk-test-client-0001', 'sk-test-1234567890', 'sk-test-abcdefgh'],
  );
});

test('collectSecretValues trims, removes duplicates and honours minLength', () => {
  assert.deepEqual(
    collectSecretValues({
      A_TOKEN: '  sk-test-1234567890  ',
      B_TOKEN: 'sk-test-1234567890',
      C_KEY: 'abcd',
      D_KEY: undefined,
    }),
    ['sk-test-1234567890'],
  );
  assert.deepEqual(collectSecretValues({ C_KEY: 'abcd' }, { minLength: 4 }), [
    'abcd',
  ]);
});

test('maskValues replaces a value wherever it stands', () => {
  assert.equal(
    maskValues(
      'GET /api/area/csv/sk-test-abcdefgh/VIIRS and again sk-test-abcdefgh',
      ['sk-test-abcdefgh'],
    ),
    'GET /api/area/csv/***/VIIRS and again ***',
  );
  assert.equal(maskValues('nothing here', []), 'nothing here');
});

test('installOutputMask masks what is written and can be removed', () => {
  const stream = recordingStream();
  const original = stream.write;
  const env = { X_API_KEY: 'sk-test-1234567890' };
  const handle = installOutputMask({ streams: [stream], env });
  assert.notEqual(stream.write, original);

  stream.write('a sk-test-1234567890 b');
  stream.write(Buffer.from('a sk-test-1234567890 b'));
  let called = false;
  const result = stream.write('x', () => {
    called = true;
  });
  assert.equal(result, true);
  assert.equal(called, true);
  assert.deepEqual(
    stream.calls.slice(0, 2).map((call) => call.chunk),
    ['a *** b', 'a *** b'],
  );
  assert.equal(typeof stream.calls[2].rest[0], 'function');
  assert.equal(handle.mask('k=sk-test-1234567890'), 'k=***');

  handle.uninstall();
  assert.equal(stream.write, original);
});

test('installOutputMask restores an inherited write', () => {
  class Stream {
    write() {
      return 'proto';
    }
  }
  const stream = new Stream();
  const original = stream.write;
  const handle = installOutputMask({ streams: [stream], env: {} });
  assert.equal(Object.hasOwn(stream, 'write'), true);
  handle.uninstall();
  assert.equal(Object.hasOwn(stream, 'write'), false);
  assert.equal(stream.write, original);
});

test('a key saved later is masked too', () => {
  const stream = recordingStream();
  const env = {};
  const handle = installOutputMask({ streams: [stream], env, refreshMs: 0 });
  env.NEW_TOKEN = 'sk-test-later-000001';
  stream.write('saved sk-test-later-000001 now');
  assert.equal(stream.calls[0].chunk, 'saved *** now');
  handle.uninstall();
});

test('a mask error withholds the chunk', () => {
  const stream = recordingStream();
  const env = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error('broken env');
      },
    },
  );
  const handle = installOutputMask({ streams: [stream], env, refreshMs: 0 });
  stream.write('a secret line');
  assert.equal(
    stream.calls[0].chunk,
    '[desktop-server] one line withheld (mask error)\n',
  );
  handle.uninstall();
});

test('a Buffer written with an encoding argument is written as UTF-8 text', () => {
  const stream = recordingStream();
  const env = { X_API_KEY: 'sk-test-1234567890' };
  const { uninstall } = installOutputMask({ streams: [stream], env });
  stream.write(Buffer.from('café sk-test-1234567890\n'), 'latin1');
  stream.write(Buffer.from('plain\n'), 'buffer');
  uninstall();
  assert.deepEqual(stream.calls, [
    { chunk: 'café ***\n', rest: ['utf8'] },
    { chunk: 'plain\n', rest: ['utf8'] },
  ]);

  const received = [];
  const real = new Writable({
    write(chunk, encoding, callback) {
      received.push(chunk);
      callback();
    },
  });
  const second = installOutputMask({ streams: [real], env });
  assert.doesNotThrow(() => real.write(Buffer.from('ok\n'), 'buffer'));
  real.write(Buffer.from('café\n'), 'latin1');
  second.uninstall();
  assert.equal(Buffer.concat(received).toString('utf8'), 'ok\ncafé\n');
});

test('maskErrorInPlace masks an error without changing what it is', () => {
  const mask = (text) => maskValues(text, ['sk-test-1234567890']);
  const error = new Error('GET /v1/sk-test-1234567890/data');
  error.url = 'https://h/sk-test-1234567890';
  error.code = 'E_FAKE';
  maskErrorInPlace(error, mask);
  assert.equal(error.message, 'GET /v1/***/data');
  assert.equal(error.url, 'https://h/***');
  assert.equal(error.code, 'E_FAKE');
  assert.equal(error.stack.includes('sk-test-1234567890'), false);
  assert.ok(error instanceof Error);

  const frozen = Object.freeze({ message: 'sk-test-1234567890' });
  assert.doesNotThrow(() => maskErrorInPlace(frozen, mask));
  for (const value of [null, undefined, 'text', 42]) {
    assert.doesNotThrow(() => maskErrorInPlace(value, mask));
  }
  assert.doesNotThrow(() =>
    maskErrorInPlace(new Error('x'), () => {
      throw new Error('mask failure');
    }),
  );
});

test('maskErrorInPlace walks the cause, inner errors and nested objects', () => {
  const key = fakeKey();
  const mask = (text) => maskValues(text, [key]);

  const caused = new Error('voice failed', {
    cause: new Error(`upstream said: bad credential ${key}`),
  });
  maskErrorInPlace(caused, mask);
  assert.equal(caused.cause.message, 'upstream said: bad credential ***');
  assert.equal(caused.cause.stack.includes(key), false);

  const nested = new Error('voice failed');
  nested.request = { body: `{"text":"hi"} ${key}`, headers: { k: [key] } };
  maskErrorInPlace(nested, mask);
  assert.equal(nested.request.body, '{"text":"hi"} ***');
  assert.deepEqual(nested.request.headers.k, ['***']);

  const aggregate = new AggregateError(
    [new Error(`a ${key}`), new Error('b', { cause: new Error(`c ${key}`) })],
    'all failed',
  );
  maskErrorInPlace(aggregate, mask);
  assert.equal(aggregate.errors[0].message, 'a ***');
  assert.equal(aggregate.errors[1].cause.message, 'c ***');
  assert.ok(aggregate instanceof AggregateError);
});

test('maskErrorInPlace stops at a circle and survives a getter that throws', () => {
  const key = fakeKey();
  const mask = (text) => maskValues(text, [key]);

  const circle = new Error(`loop ${key}`);
  const holder = { error: circle, text: key };
  holder.self = holder;
  circle.cause = circle;
  circle.holder = holder;
  maskErrorInPlace(circle, mask);
  assert.equal(circle.message, 'loop ***');
  assert.equal(holder.text, '***');

  const odd = new Error('voice failed');
  Object.defineProperty(odd, 'broken', {
    enumerable: true,
    get() {
      throw new Error('getter failure');
    },
  });
  odd.detail = `for ${key}`;
  odd.inner = { text: key };
  assert.doesNotThrow(() => maskErrorInPlace(odd, mask));
  assert.equal(odd.detail, 'for ***');
  assert.equal(odd.inner.text, '***');
});

test('withheldErrorText is null when Node may print the error itself', () => {
  const key = fakeKey();
  const mask = (text) => maskValues(text, [key]);

  const error = new Error('voice failed', { cause: new Error(`c ${key}`) });
  maskErrorInPlace(error, mask);
  assert.equal(withheldErrorText(error, mask), null);
  assert.equal(withheldErrorText('plain words', mask), null);

  // What cannot be masked in place: the masked text is printed instead.
  assert.equal(
    withheldErrorText(`voice failed for ${key}`, mask),
    'voice failed for ***',
  );
  const frozen = Object.freeze({ message: `frozen ${key}` });
  maskErrorInPlace(frozen, mask);
  const text = withheldErrorText(frozen, mask);
  assert.match(text, /frozen \*\*\*/);
  assert.equal(text.includes(key), false);
});

/** A stand-in for `process`, enough for maskUncaughtErrors. */
function fakeProcess() {
  const proc = new EventEmitter();
  proc.written = [];
  proc.exits = [];
  proc.stderr = {
    write(chunk, callback) {
      proc.written.push(String(chunk));
      if (typeof callback === 'function') callback();
      return true;
    },
  };
  proc.stdout = {
    write(chunk, callback) {
      if (typeof callback === 'function') callback();
      return true;
    },
  };
  proc.exit = (code) => proc.exits.push(code);
  return proc;
}

test('maskUncaughtErrors lets Node print a masked error, and prints a thrown value itself', () => {
  const key = fakeKey();
  const mask = (text) => maskValues(text, [key]);
  const proc = fakeProcess();
  const stop = maskUncaughtErrors({ mask, proc });

  const error = new Error('voice failed', { cause: new Error(`c ${key}`) });
  proc.emit('uncaughtExceptionMonitor', error, 'uncaughtException');
  assert.equal(error.cause.message, 'c ***');
  assert.equal(proc.listenerCount('uncaughtException'), 0, 'Node prints it');

  proc.emit(
    'uncaughtExceptionMonitor',
    `voice failed for ${key}`,
    'uncaughtException',
  );
  assert.equal(proc.listenerCount('uncaughtException'), 1);
  proc.emit('uncaughtException', `voice failed for ${key}`);
  assert.deepEqual(proc.written, ['Uncaught voice failed for ***\n']);
  assert.deepEqual(proc.exits, [1]);
  assert.equal(proc.exitCode, 1);

  stop();
  assert.equal(proc.listenerCount('uncaughtExceptionMonitor'), 0);
});

test('maskUncaughtErrors leaves an error that a handler owns to that handler', () => {
  const key = fakeKey();
  const proc = fakeProcess();
  maskUncaughtErrors({ mask: (text) => maskValues(text, [key]), proc });
  proc.on('uncaughtException', () => {});
  proc.emit('uncaughtExceptionMonitor', `x ${key}`, 'uncaughtException');
  assert.equal(proc.listenerCount('uncaughtException'), 1);
  assert.deepEqual(proc.exits, []);
});

// Nine shapes of uncaught error, run the way serverChild.mjs runs:
// the exact mask and the uncaught watch installed, then an uncaught error.
// The child's stderr goes through the main side as supervisor.js reads it
// (line splitter, stripAnsi, the name mask), which is what server.log holds.
const CRASH_CHILD = `const { installOutputMask, maskUncaughtErrors } = await import(process.argv[2]);
const outputMask = installOutputMask();
maskUncaughtErrors({ mask: (text) => outputMask.mask(text) });
const KEY = process.env.ELEVENLABS_API_KEY;
const how = process.argv[3];
setTimeout(() => {
  if (how === 'plain') throw new Error('voice failed for ' + KEY);
  if (how === 'cause') throw new Error('voice failed', { cause: new Error('upstream said: bad credential ' + KEY) });
  if (how === 'nested') { const e = new Error('voice failed'); e.request = { body: '{"text":"hi"} ' + KEY }; throw e; }
  if (how === 'string') throw 'voice failed for ' + KEY;
  if (how === 'reject') Promise.reject('voice failed for ' + KEY);
  if (how === 'aggregate') throw new AggregateError([new Error('a ' + KEY)], 'all failed');
  if (how === 'circle') { const e = new Error('loop ' + KEY); e.cause = e; e.self = { e, again: KEY }; e.self.self = e.self; throw e; }
  if (how === 'getter') { const e = new Error('voice failed'); Object.defineProperty(e, 'broken', { enumerable: true, get() { throw new Error('getter'); } }); e.detail = 'for ' + KEY; throw e; }
  if (how === 'deep') { const e = new Error('voice failed'); e.a = { b: { c: { d: { e: { f: 'at ' + KEY } } } } }; throw e; }
}, 10);
`;

test('a key in an uncaught error of any shape never reaches server.log', async (t) => {
  const dir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'gev-desktop-test-'),
  );
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const child = path.join(dir, 'crash-child.mjs');
  fs.writeFileSync(child, CRASH_CHILD);
  const redact = createRedactor(isSecretName);
  for (const how of [
    'plain',
    'cause',
    'nested',
    'string',
    'aggregate',
    'reject',
    'circle',
    'getter',
    'deep',
  ]) {
    const key = fakeKey();
    const run = spawnSync(process.execPath, [child, OUTPUT_MASK.href, how], {
      env: { PATH: process.env.PATH, ELEVENLABS_API_KEY: key },
      timeout: 10000,
    });
    assert.equal(run.error, undefined, how);
    assert.equal(run.signal, null, `${how} ended by itself`);
    assert.equal(run.status, 1, `${how} ends with a failure code`);
    assert.equal(String(run.stderr).includes(key), false, `${how} child`);
    assert.equal(String(run.stdout).includes(key), false, `${how} stdout`);
    const splitter = createLineSplitter();
    const tail = createTail();
    for (const line of [...splitter.feed(run.stderr), ...splitter.flush()]) {
      tail.push(redact(stripAnsi(line)));
    }
    const lines = tail.lines();
    assert.equal(
      lines.some((line) => line.includes(key)),
      false,
      `${how} server.log`,
    );
    // The failure screen shows the last 12 lines: the masked error is there.
    assert.match(tail.lines(12).join('\n'), /\*\*\*/, `${how} tail`);
  }
});

test('a key saved after the first line was written is masked on the next refresh', async () => {
  // A mask never refreshed after the first write fails this test.
  const key = fakeKey('later');
  const stream = recordingStream();
  const env = {};
  const handle = installOutputMask({ streams: [stream], env, refreshMs: 5 });
  stream.write('server started\n');
  env.OPENAI_API_KEY = key;
  await new Promise((resolve) => setTimeout(resolve, 20));
  stream.write(`request with ${key}\n`);
  handle.uninstall();
  assert.equal(stream.calls[1].chunk, 'request with ***\n');
});

test('a key in a string written as hex or base64 is masked', () => {
  // A mask that does not first decode a string written with an encoding
  // fails this test.
  const key = fakeKey('encoded');
  for (const encoding of ['hex', 'base64']) {
    const stream = recordingStream();
    const env = { OPENAI_API_KEY: key };
    const handle = installOutputMask({ streams: [stream], env, refreshMs: 0 });
    stream.write(Buffer.from(`line ${key}\n`).toString(encoding), encoding);
    handle.uninstall();
    const { chunk, rest } = stream.calls[0];
    const written = Buffer.from(chunk, rest[0] ?? 'utf8').toString('utf8');
    assert.equal(written, 'line ***\n', encoding);
  }
});

test('the shortest value masked by default is 8 characters', () => {
  // A default of 9 fails this test.
  const eight = randomBytes(4).toString('hex');
  const seven = randomBytes(4).toString('hex').slice(0, 7);
  assert.deepEqual(collectSecretValues({ A_TOKEN: eight, B_TOKEN: seven }), [
    eight,
  ]);
  const stream = recordingStream();
  const env = { A_TOKEN: eight, B_TOKEN: seven };
  const handle = installOutputMask({ streams: [stream], env });
  stream.write(`${eight} ${seven}`);
  handle.uninstall();
  assert.equal(stream.calls[0].chunk, `*** ${seven}`);
});
