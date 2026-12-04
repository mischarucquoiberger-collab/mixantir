import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import {
  DEFAULT_CHAT_DAILY_REQUESTS,
  createDailyQuestions,
  resolveDailyRequests,
} from './dailyQuestions.js';
import { usageLine } from './textChat.js';
import { localDay } from '../jarvis/budget.js';
import { neverSent } from '../jarvis/listen.js';
import { savedLedger } from '../jarvis/voice.fixture.mjs';
import { createOpenAiChatHandler } from '../openai/chat.js';
import { createGeminiChatHandler } from '../gemini/chat.js';

// The day's ceiling of questions (S3) and the line of numbers after each
// answer (S4). Every vendor here is a fake fetch; the ledgers live in a fresh
// folder under the system's temporary folder.

const QUESTION = 'zebra question words';
const ANSWER = 'pelican answer words';
const providers = {
  openai: {
    create: createOpenAiChatHandler,
    input: { messages: [{ role: 'user', content: QUESTION }] },
    reply: () => ({
      choices: [
        {
          message: { role: 'assistant', content: ANSWER },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 1200,
        completion_tokens: 40,
        total_tokens: 1240,
        prompt_tokens_details: { cached_tokens: 1024 },
      },
    }),
  },
  gemini: {
    create: createGeminiChatHandler,
    input: { contents: [{ role: 'user', parts: [{ text: QUESTION }] }] },
    reply: () => ({
      candidates: [
        {
          content: { role: 'model', parts: [{ text: ANSWER }] },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 900,
        candidatesTokenCount: 30,
        totalTokenCount: 935,
        thoughtsTokenCount: 5,
        cachedContentTokenCount: 512,
      },
    }),
  },
};

async function folder(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mixantir-questions-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

function fakeClock(start = new Date(2026, 11, 1, 12).getTime()) {
  let at = start;
  const now = () => at;
  now.advance = (ms) => {
    at += ms;
  };
  return now;
}

/** A chat route on 127.0.0.1 with a fake vendor; `ask()` posts one question. */
async function route(t, name, options = {}) {
  const provider = providers[name];
  const calls = [];
  const lines = [];
  const handler = provider.create({
    tools: [],
    overpassConfigured: () => false,
    resolveApiKey: () => 'fixture-only',
    resolveRateLimit: () => '0',
    resolveProviderRateLimit: () => '0',
    resolveHost: () => '',
    resolveAllowedHosts: () => '',
    environment: {},
    log: (line) => lines.push(line),
    fetchImpl: async (url) => {
      calls.push(url);
      return options.vendorStatus
        ? Response.json({ error: {} }, { status: options.vendorStatus })
        : Response.json(provider.reply());
    },
    ...options.handler,
  });
  const server = http.createServer((req, res) => void handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const ask = async () => {
    const response = await fetch(origin, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(provider.input),
    });
    return {
      status: response.status,
      retryAfter: response.headers.get('retry-after'),
      body: await response.json(),
    };
  };
  return { ask, calls, lines };
}

test('the setting: only decimal digits are a value, exactly "0" is no ceiling, everything else is 500', () => {
  assert.equal(DEFAULT_CHAT_DAILY_REQUESTS, 500);
  for (const raw of [undefined, null, '', '  ', 'many', '-3', 'NaN'])
    assert.equal(resolveDailyRequests(raw), 500, String(raw));
  const readings = [
    [' 500 ', 500],
    ['abc', 500],
    ['-5', 500],
    ['1e9', 500],
    ['0x10', 500],
    ['500.5', 500],
    ['', 500],
    ['0', 0],
    [' 0 ', 0],
    ['0.5', 500],
    ['-0', 500],
    ['00', 500],
    ['1e400', 500],
    ['Infinity', 500],
    ['0b11', 500],
    [' 12.9 ', 500],
    ['+12', 500],
    ['12', 12],
    ['007', 7],
    ['9'.repeat(400), 500],
  ];
  for (const [raw, value] of readings)
    assert.equal(resolveDailyRequests(raw), value, JSON.stringify(raw));
});

test('the 501st question of a day is refused and no vendor is called; the next day answers again', async (t) => {
  const dir = await folder(t);
  const now = fakeClock();
  const daily = createDailyQuestions({
    countsDir: dir,
    now,
    environment: {},
    log: () => {},
  });
  let vendor = 0;
  const counted = daily.counted(async () => {
    vendor += 1;
    return Response.json({});
  });
  for (let i = 0; i < 500; i++)
    assert.equal((await counted('https://vendor.invalid')).status, 200);
  const refused = await counted('https://vendor.invalid');
  assert.equal(refused.status, 429);
  assert.deepEqual(await refused.json(), { error: { code: 'daily_limit' } });
  assert.equal(daily.refused(refused), true, 'the route knows its own refusal');
  assert.equal(daily.refused(Response.json({}, { status: 429 })), false);
  assert.match(refused.headers.get('retry-after'), /^\d+$/);
  assert.equal(vendor, 500, 'the 501st never reached the vendor');
  // The app's own part file in <countsDir>/chat/parts, under its name.
  const saved = await savedLedger(fsp, path.join(dir, 'chat'));
  assert.equal(saved.chars, 500);
  assert.deepEqual(saved.by, { app: 500 });
  assert.equal(saved.parts.length, 1);
  assert.deepEqual((await daily.status()).by, { app: 500 });
  now.advance(24 * 3600 * 1000);
  assert.equal((await counted('https://vendor.invalid')).status, 200);
  assert.equal(vendor, 501);
  assert.equal((await daily.status()).requests, 1);
});

for (const name of Object.keys(providers)) {
  test(`${name} chat: over the day's ceiling it answers as his route does (429 RATE_LIMITED, Retry-After) and sends nothing`, async (t) => {
    const dir = await folder(t);
    const now = fakeClock();
    // His page spent 499 of today's questions in the shared ledger.
    await fsp.mkdir(path.join(dir, 'chat'), { recursive: true });
    await fsp.writeFile(
      path.join(dir, 'chat', 'budget.json'),
      JSON.stringify({
        day: localDay(now()),
        chars: 499,
        by: { 'jarvis:4242-1-1': 499 },
      }),
    );
    const daily = createDailyQuestions({
      countsDir: dir,
      now,
      environment: {},
      log: () => {},
    });
    const chat = await route(t, name, {
      handler: { dailyQuestions: daily, now },
    });
    const first = await chat.ask();
    assert.equal(first.status, 200);
    const second = await chat.ask();
    assert.equal(second.status, 429);
    assert.deepEqual(second.body, {
      error: 'Could not connect. Try again.',
      code: 'RATE_LIMITED',
      limit: 'day',
    });
    // The day's own Retry-After, the seconds to local midnight, uncapped
    // (changed 2026-12-01: it was capped at an hour like a vendor's). The
    // clock stands at noon, so midnight is twelve hours away.
    assert.match(second.retryAfter, /^\d+$/);
    assert.equal(Number(second.retryAfter), 12 * 3600);
    assert.ok(Number(second.retryAfter) > 3600);
    assert.ok(Number(second.retryAfter) <= 86400);
    assert.equal(chat.calls.length, 1);
    assert.deepEqual((await daily.status()).by, { app: 1, jarvis: 499 });
  });

  test(`${name} chat: only the day's ceiling says limit "day"; the per-minute guard and a vendor's own 429 do not`, async (t) => {
    const daily = () =>
      createDailyQuestions({ environment: {}, log: () => {} });
    // A vendor's 429, even one whose body reads like the ceiling's own.
    for (const body of [{ error: {} }, { error: { code: 'daily_limit' } }]) {
      const vendor = await route(t, name, {
        handler: {
          dailyQuestions: daily(),
          fetchImpl: async () =>
            Response.json(body, {
              status: 429,
              headers: { 'Retry-After': '7' },
            }),
        },
      });
      const busy = await vendor.ask();
      assert.equal(busy.status, 429);
      assert.deepEqual(busy.body, {
        error: 'Could not connect. Try again.',
        code: 'RATE_LIMITED',
      });
      assert.equal(busy.retryAfter, '7');
    }
    // A vendor's own delay is still capped at an hour, however long.
    const long = await route(t, name, {
      handler: {
        dailyQuestions: daily(),
        fetchImpl: async () =>
          Response.json(
            { error: {} },
            { status: 429, headers: { 'Retry-After': '99999' } },
          ),
      },
    });
    const capped = await long.ask();
    assert.equal(capped.status, 429);
    assert.equal(capped.retryAfter, '3600');
    // The route's own per-minute guard.
    const guarded = await route(t, name, {
      handler: { dailyQuestions: daily(), resolveRateLimit: () => '1' },
    });
    assert.equal((await guarded.ask()).status, 200);
    const guard = await guarded.ask();
    assert.equal(guard.status, 429);
    assert.equal(guard.retryAfter, '60');
    assert.deepEqual(guard.body, {
      error: 'Could not connect. Try again.',
      code: 'RATE_LIMITED',
    });
  });

  test(`${name} chat: a count that cannot be read just now is an ordinary 503 with Retry-After 1, never the day's ceiling; the next question goes through`, async (t) => {
    const dir = await folder(t);
    const trouble = troubledReads();
    const daily = createDailyQuestions({
      countsDir: dir,
      fs: trouble.fs,
      environment: {},
      log: () => {},
    });
    const chat = await route(t, name, {
      handler: { dailyQuestions: daily },
    });
    trouble.failNext(3);
    const blip = await chat.ask();
    assert.equal(blip.status, 503);
    assert.equal(blip.retryAfter, '1');
    // The body of any failure the page offers to try again: no "limit", no
    // RATE_LIMITED, so the page never says the day's questions are used up.
    assert.deepEqual(blip.body, { error: 'Could not connect. Try again.' });
    assert.equal(chat.calls.length, 0, 'nothing was sent to the vendor');
    assert.equal((await daily.status()).requests, 0, 'nothing was counted');
    const next = await chat.ask();
    assert.equal(next.status, 200);
    assert.equal(chat.calls.length, 1);
    assert.equal((await daily.status()).requests, 1);
  });

  test(`${name} chat: a question the vendor refused is given back`, async (t) => {
    const dir = await folder(t);
    const daily = createDailyQuestions({
      countsDir: dir,
      environment: { JARVIS_CHAT_DAILY_REQUESTS: '1' },
      log: () => {},
    });
    const chat = await route(t, name, {
      vendorStatus: 500,
      handler: { dailyQuestions: daily },
    });
    assert.equal((await chat.ask()).status, 502);
    assert.equal((await chat.ask()).status, 502);
    assert.equal(chat.calls.length, 2, 'the one allowed question came back');
    assert.equal((await daily.status()).requests, 0);
  });

  test(`${name} chat: with Jarvis off there is no ceiling and no ledger file`, async (t) => {
    const dir = await folder(t);
    const environment = {
      JARVIS_ENABLED: '0',
      JARVIS_CHAT_DAILY_REQUESTS: '1',
    };
    const chat = await route(t, name, {
      handler: { countsDir: dir, environment },
    });
    for (let i = 0; i < 3; i++) assert.equal((await chat.ask()).status, 200);
    assert.equal(chat.calls.length, 3);
    assert.deepEqual(await fsp.readdir(dir), [], 'nothing written');
  });

  test(`${name} chat: the usage line is written only while Jarvis is on`, async (t) => {
    const off = await route(t, name, {
      handler: { environment: { JARVIS_ENABLED: '0' } },
    });
    assert.equal((await off.ask()).status, 200);
    assert.equal(off.calls.length, 1);
    assert.deepEqual(off.lines, [], 'with Jarvis off nothing is new');
    const on = await route(t, name, {
      handler: { environment: { JARVIS_ENABLED: '1' } },
    });
    assert.equal((await on.ask()).status, 200);
    assert.equal(on.lines.length, 1, String(on.lines));
    assert.match(on.lines[0], /^\[chat\] usage /);
  });

  test(`${name} chat: one line of numbers per answer, never a word of the conversation`, async (t) => {
    const chat = await route(t, name);
    const answer = await chat.ask();
    assert.equal(answer.status, 200);
    assert.ok(JSON.stringify(answer.body).includes(ANSWER));
    assert.equal(chat.lines.length, 1, String(chat.lines));
    const [line] = chat.lines;
    assert.match(
      line,
      /^\[chat\] usage provider=(openai|gemini) model=[\w.:-]+ input=\d+ cached=\d+ output=\d+ rounds=\d+ ms=\d+$/,
    );
    assert.ok(line.includes(`provider=${name}`), line);
    const expected =
      name === 'openai'
        ? 'input=1200 cached=1024 output=40 rounds=0'
        : 'input=900 cached=512 output=35 rounds=0';
    assert.ok(line.includes(expected), line);
    for (const word of [...QUESTION.split(' '), ...ANSWER.split(' ')])
      assert.ok(!line.includes(word), `${word} in ${line}`);
  });
}

test('the usage line: unknown numbers are "-", a strange model name is never written', () => {
  assert.equal(
    usageLine({
      provider: 'openai',
      model: 'gpt-4.1-mini',
      usage: null,
      rounds: null,
      ms: 12.4,
    }),
    '[chat] usage provider=openai model=gpt-4.1-mini input=- cached=- output=- rounds=- ms=12',
  );
  assert.match(
    usageLine({
      provider: 'gemini',
      model: 'say hello world',
      usage: null,
      rounds: 2,
      ms: 1,
    }),
    / model=- .* rounds=2 /,
  );
});

test('tool rounds come from the shape of the request: assistant turns that called since the last user words', async (t) => {
  const { openAiToolRounds } = await import('../openai/chat.js');
  const { geminiToolRounds } = await import('../gemini/chat.js');
  const call = { role: 'assistant', content: null, tool_calls: [{ id: 'c' }] };
  const result = { role: 'tool', tool_call_id: 'c', content: '{}' };
  assert.equal(openAiToolRounds([{ role: 'user', content: 'x' }]), 0);
  assert.equal(
    openAiToolRounds([
      { role: 'user', content: 'x' },
      call,
      result,
      call,
      result,
    ]),
    2,
  );
  const model = { role: 'model', parts: [{ functionCall: { name: 'f' } }] };
  const back = { role: 'user', parts: [{ functionResponse: { name: 'f' } }] };
  assert.equal(
    geminiToolRounds([{ role: 'user', parts: [{ text: 'x' }] }, model, back]),
    1,
  );
  assert.equal(openAiToolRounds('not a list'), null);
});

test('both providers count in one ledger, <countsDir>/chat, while Jarvis is on', async (t) => {
  const dir = await folder(t);
  const environment = { JARVIS_CHAT_DAILY_REQUESTS: '2' };
  const handler = { countsDir: dir, environment };
  const openai = await route(t, 'openai', { handler });
  const gemini = await route(t, 'gemini', { handler });
  assert.equal((await openai.ask()).status, 200);
  assert.equal((await gemini.ask()).status, 200);
  assert.equal((await openai.ask()).status, 429);
  assert.equal((await gemini.ask()).status, 429);
  assert.equal(openai.calls.length + gemini.calls.length, 2);
  const saved = await savedLedger(fsp, path.join(dir, 'chat'));
  assert.equal(saved.chars, 2);
  assert.equal(saved.parts.length, 1, 'one budget for both routes');
});

/**
 * The real file system, but the next `failNext(n)` listings of a folder fail
 * with EMFILE: a passing blip of the kind budget.js tries three times.
 */
function troubledReads() {
  let failing = 0;
  return {
    failNext(times) {
      failing = times;
    },
    fs: {
      ...fsp,
      async readdir(...args) {
        if (failing > 0) {
          failing -= 1;
          throw Object.assign(new Error('EMFILE'), { code: 'EMFILE' });
        }
        return fsp.readdir(...args);
      },
    },
  };
}

test("counted(): a count that cannot be read just now answers a 503 of its own (count_busy, Retry-After 1) that is not the day's refusal, sends and counts nothing", async (t) => {
  const dir = await folder(t);
  const trouble = troubledReads();
  const lines = [];
  const daily = createDailyQuestions({
    countsDir: dir,
    fs: trouble.fs,
    environment: { JARVIS_CHAT_DAILY_REQUESTS: '1' },
    log: (line) => lines.push(line),
  });
  let vendor = 0;
  const counted = daily.counted(async () => {
    vendor += 1;
    return Response.json({});
  });
  trouble.failNext(3);
  const busy = await counted('https://vendor.invalid');
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get('retry-after'), '1');
  assert.deepEqual(await busy.json(), { error: { code: 'count_busy' } });
  assert.equal(daily.refused(busy), false, "not the day's ceiling");
  assert.equal(vendor, 0);
  assert.equal((await daily.status()).requests, 0);
  assert.equal(lines.length, 1, String(lines));
  assert.ok(lines[0].includes('the chat budget'), lines[0]);
  // The blip passed: the one question of the day goes through, and only
  // then is the day used up, with the day's own refusal.
  assert.equal((await counted('https://vendor.invalid')).status, 200);
  const spent = await counted('https://vendor.invalid');
  assert.equal(spent.status, 429);
  assert.equal(daily.refused(spent), true);
  assert.equal(vendor, 1);
});

for (const code of ['ENOSPC', 'EMFILE'])
  test(`counted(): a count that cannot be saved just now (${code}) answers the same 503 count_busy, sends and counts nothing; the next call goes through`, async (t) => {
    const dir = await folder(t);
    let failing = 0;
    const lines = [];
    const daily = createDailyQuestions({
      countsDir: dir,
      fs: {
        ...fsp,
        async writeFile(...args) {
          if (failing > 0) {
            failing -= 1;
            throw Object.assign(new Error(code), { code });
          }
          return fsp.writeFile(...args);
        },
      },
      environment: { JARVIS_CHAT_DAILY_REQUESTS: '1' },
      log: (line) => lines.push(line),
    });
    let vendor = 0;
    const counted = daily.counted(async () => {
      vendor += 1;
      return Response.json({});
    });
    failing = 1;
    const busy = await counted('https://vendor.invalid');
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.deepEqual(await busy.json(), { error: { code: 'count_busy' } });
    assert.equal(daily.refused(busy), false, "not the day's ceiling");
    assert.equal(vendor, 0, 'nothing sent to the vendor');
    assert.equal((await daily.status()).requests, 0, 'nothing counted');
    assert.equal(lines.length, 1, String(lines));
    assert.ok(lines[0].includes(code), lines[0]);
    // The disk takes writes again: the one question of the day goes
    // through, and only then is the day used up.
    assert.equal((await counted('https://vendor.invalid')).status, 200);
    const spent = await counted('https://vendor.invalid');
    assert.equal(spent.status, 429);
    assert.equal(daily.refused(spent), true);
    assert.equal(vendor, 1);
    assert.equal((await savedLedger(fsp, path.join(dir, 'chat'))).chars, 1);
  });

test('a call whose page left while the count was written is given back and never fetched; a fetch that failed on the way stays counted', async (t) => {
  const dir = await folder(t);
  const daily = createDailyQuestions({
    countsDir: dir,
    environment: { JARVIS_CHAT_DAILY_REQUESTS: '3' },
    log: () => {},
  });
  let sent = 0;
  // A vendor fetch that honours an aborted signal, as the global fetch does.
  const counted = daily.counted(async (url, init) => {
    init?.signal?.throwIfAborted();
    sent += 1;
    return Response.json({});
  });
  // The page disconnects (or the time limit fires) while reserve() is still
  // reading and writing the ledger.
  const controller = new AbortController();
  const call = counted('https://vendor.invalid', { signal: controller.signal });
  controller.abort();
  await assert.rejects(call, { name: 'AbortError' });
  assert.equal(sent, 0, 'nothing was sent');
  assert.equal((await daily.status()).requests, 0, 'the unit came back');
  assert.equal((await savedLedger(fsp, path.join(dir, 'chat'))).chars, 0);
  // A fetch that starts and then throws (a lost connection) may have been
  // billed, so it stays counted.
  const lost = daily.counted(async () => {
    sent += 1;
    throw new TypeError('fetch failed');
  });
  await assert.rejects(lost('https://vendor.invalid', {}), TypeError);
  assert.equal(sent, 1);
  assert.equal((await daily.status()).requests, 1);
  assert.equal((await savedLedger(fsp, path.join(dir, 'chat'))).chars, 1);
});

// A gateway in front of the vendor may answer 502, 504 or a 52x of its own
// after the vendor did the work and billed it (2026-12-01): only a status
// that says for certain nothing was billed gives the unit back.
test('a call the vendor answered 400, 401, 429, 500 or 503 is given back; 502, 504, 520 or 529 stays counted', async (t) => {
  const dir = await folder(t);
  const daily = createDailyQuestions({
    countsDir: dir,
    environment: {},
    log: () => {},
  });
  const expected = [
    [400, 0],
    [401, 0],
    [429, 0],
    [500, 0],
    [503, 0],
    [502, 1],
    [504, 1],
    [520, 1],
    [529, 1],
  ];
  let requests = 0;
  for (const [status, kept] of expected) {
    const counted = daily.counted(async () =>
      Response.json({ error: {} }, { status }),
    );
    assert.equal((await counted('https://vendor.invalid')).status, status);
    requests += kept;
    assert.equal((await daily.status()).requests, requests, String(status));
  }
  assert.equal((await savedLedger(fsp, path.join(dir, 'chat'))).chars, 4);
});

// THE DAY'S REFUSAL WAITS FOR THE END OF THE COUNTED DAY (2026-12-01). The
// counted day can be ahead of the clock (a flight west, a clock that was once
// ahead): Retry-After then runs to the local midnight that ends the counted
// day, so a client that waits as told is served.

/** The process's time zone set to `zone` for one test. */
function inZone(t, zone) {
  const was = process.env.TZ;
  process.env.TZ = zone;
  t.after(() => {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  });
}

test("the day's refusal after a flight west (Tokyo to New York): Retry-After runs to the end of the counted day, and waiting that long is served", async (t) => {
  const dir = await folder(t);
  inZone(t, 'Asia/Tokyo');
  // 08:00 on 2026-12-02 in Tokyo.
  let at = Date.UTC(2026, 11, 1, 23, 0);
  const environment = { JARVIS_CHAT_DAILY_REQUESTS: '3' };
  const start = () =>
    createDailyQuestions({
      countsDir: dir,
      now: () => at,
      environment,
      log: () => {},
    }).counted(async () => Response.json({}));
  let counted = start();
  for (let i = 0; i < 3; i++)
    assert.equal((await counted('https://vendor.invalid')).status, 200);
  const tokyo = await counted('https://vendor.invalid');
  assert.equal(tokyo.status, 429);
  assert.equal(tokyo.headers.get('retry-after'), String(16 * 3600));
  // Home: 20:00 on 2026-12-01 in New York, and the app starts again. The
  // counted day stays 2026-12-02, which ends at midnight in 28 hours.
  inZone(t, 'America/New_York');
  at = Date.UTC(2026, 11, 2, 1, 0);
  counted = start();
  const home = await counted('https://vendor.invalid');
  assert.equal(home.status, 429);
  assert.equal(home.headers.get('retry-after'), String(28 * 3600));
  at += 28 * 3600 * 1000 - 1000;
  assert.equal((await counted('https://vendor.invalid')).status, 429);
  at += 1000;
  assert.equal((await counted('https://vendor.invalid')).status, 200);
});

test("the day's refusal after the clock is corrected back across midnight: Retry-After runs to the end of the counted day, and waiting that long is served", async (t) => {
  const dir = await folder(t);
  inZone(t, 'America/New_York');
  // 00:30 on 2026-12-02.
  let at = new Date(2026, 11, 2, 0, 30).getTime();
  const now = () => at;
  const daily = createDailyQuestions({
    countsDir: dir,
    now,
    environment: { JARVIS_CHAT_DAILY_REQUESTS: '3' },
    log: () => {},
  });
  const chat = await route(t, 'openai', {
    handler: { dailyQuestions: daily, now },
  });
  for (let i = 0; i < 3; i++) assert.equal((await chat.ask()).status, 200);
  const spent = await chat.ask();
  assert.equal(spent.status, 429);
  assert.equal(spent.body.limit, 'day');
  assert.equal(Number(spent.retryAfter), 23.5 * 3600);
  // Corrected to 23:30 on 2026-12-01: the counted day is still 2026-12-02.
  at -= 3600 * 1000;
  const back = await chat.ask();
  assert.equal(back.status, 429);
  assert.equal(back.body.limit, 'day');
  assert.equal(Number(back.retryAfter), 24.5 * 3600);
  at += Number(back.retryAfter) * 1000;
  assert.equal((await chat.ask()).status, 200);
  assert.equal(chat.calls.length, 4);
});

test("the day's refusal on the clock's own day still runs to its midnight, on days of 23 and 25 hours too", async (t) => {
  inZone(t, 'America/New_York');
  const cases = [
    [new Date(2026, 10, 1, 0, 0, 1).getTime(), 89999],
    [new Date(2026, 2, 8, 0, 0, 1).getTime(), 82799],
    [new Date(2026, 11, 1, 23, 59, 59, 900).getTime(), 1],
    [new Date(2026, 11, 1, 12).getTime(), 12 * 3600],
  ];
  for (const [at, seconds] of cases) {
    const daily = createDailyQuestions({
      countsDir: null,
      now: () => at,
      environment: { JARVIS_CHAT_DAILY_REQUESTS: '1' },
      log: () => {},
    });
    const counted = daily.counted(async () => Response.json({}));
    assert.equal((await counted('https://vendor.invalid')).status, 200);
    const refused = await counted('https://vendor.invalid');
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get('retry-after'), String(seconds));
  }
});

// A CALL THAT NEVER LEFT THE MAC IS GIVEN BACK (2026-12-01), as the voice
// gives back its characters: only errors that prove nothing was sent (the
// name not found, the connection refused). A timeout, a reset after sending
// and an abort may have been billed and stay counted.

/** An error shaped as fetch (undici) throws it: a TypeError with a cause. */
const fetchFailed = (cause) =>
  Object.assign(new TypeError('fetch failed'), { cause });
const socketError = (code, message = code) =>
  Object.assign(new Error(message), { code });

test('a call that never left the Mac (ENOTFOUND, EAI_AGAIN, ECONNREFUSED) is given back; a timeout, a reset after sending and an abort stay counted', async (t) => {
  const dir = await folder(t);
  const daily = createDailyQuestions({
    countsDir: dir,
    environment: { JARVIS_CHAT_DAILY_REQUESTS: '50' },
    log: () => {},
  });
  const refused = new AggregateError(
    [socketError('ECONNREFUSED'), socketError('ECONNREFUSED')],
    'connect ECONNREFUSED',
  );
  const cases = [
    ['ENOTFOUND', fetchFailed(socketError('ENOTFOUND')), 0],
    ['EAI_AGAIN', fetchFailed(socketError('EAI_AGAIN')), 0],
    ['ECONNREFUSED', fetchFailed(socketError('ECONNREFUSED')), 0],
    ['ECONNREFUSED, two addresses', fetchFailed(refused), 0],
    ['a reset after sending', fetchFailed(socketError('ECONNRESET')), 1],
    [
      'no answer in time',
      fetchFailed(socketError('UND_ERR_HEADERS_TIMEOUT')),
      1,
    ],
    ['a socket closed', fetchFailed(socketError('UND_ERR_SOCKET')), 1],
    ['no cause', new TypeError('fetch failed'), 1],
    [
      'an abort while waiting',
      new DOMException('This operation was aborted', 'AbortError'),
      1,
    ],
  ];
  let requests = 0;
  for (const [label, error, kept] of cases) {
    // The same reading as the voice's and the listening's.
    assert.equal(neverSent(error), kept === 0, label);
    const counted = daily.counted(async () => {
      throw error;
    });
    await assert.rejects(counted('https://vendor.invalid', {}), (thrown) => {
      assert.equal(thrown, error, 'the same error goes on to the route');
      return true;
    });
    requests += kept;
    assert.equal((await daily.status()).requests, requests, label);
  }
  // A name not found while the call's signal was aborted: what was sent is
  // not known, so it stays counted, as in the voice.
  const controller = new AbortController();
  const late = daily.counted(async () => {
    controller.abort();
    throw fetchFailed(socketError('ENOTFOUND'));
  });
  await assert.rejects(
    late('https://vendor.invalid', { signal: controller.signal }),
    TypeError,
  );
  requests += 1;
  assert.equal((await daily.status()).requests, requests);
  assert.equal(
    (await savedLedger(fsp, path.join(dir, 'chat'))).chars,
    requests,
  );
});

test('a real fetch to a port nobody listens on is refused as fetch refuses it, and the call is given back', async (t) => {
  // A port that was free a moment ago on this machine's own address.
  const probe = http.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const daily = createDailyQuestions({
    countsDir: await folder(t),
    environment: { JARVIS_CHAT_DAILY_REQUESTS: '5' },
    log: () => {},
  });
  const counted = daily.counted((url, init) => fetch(url, init));
  await assert.rejects(
    counted(`http://127.0.0.1:${port}/`, { method: 'POST' }),
    TypeError,
  );
  assert.equal((await daily.status()).requests, 0);
});
