import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDailyQuestions } from './dailyQuestions.js';

// JARVIS_CHAT_DAILY_REQUESTS=0 means "no ceiling" at the keeper itself, not
// only in resolveDailyRequests(): every call reaches the vendor and is still
// counted, so the day is known. A keeper that took 0 as a ceiling of zero
// would refuse every question as "Today's questions are used up".

for (const where of ['memory', 'folder']) {
  test(`JARVIS_CHAT_DAILY_REQUESTS=0 (${where}): no ceiling, every call reaches the vendor and is counted`, async (t) => {
    let countsDir = null;
    if (where === 'folder') {
      countsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mixantir-zero-'));
      t.after(() => fsp.rm(countsDir, { recursive: true, force: true }));
    }
    const daily = createDailyQuestions({
      countsDir,
      environment: { JARVIS_CHAT_DAILY_REQUESTS: '0' },
      log: () => {},
    });
    let sent = 0;
    const counted = daily.counted(async () => {
      sent += 1;
      return new Response('{}', { status: 200 });
    });
    for (let i = 0; i < 3; i++) {
      const response = await counted('https://vendor.invalid', {});
      assert.equal(response.status, 200, `call ${i + 1} passes`);
      assert.equal(daily.refused(response), false, "never the day's ceiling");
    }
    assert.equal(sent, 3, 'three calls reached the vendor');
    const status = await daily.status();
    assert.equal(status.limit, 0, 'status says 0 (none)');
    assert.equal(status.requests, 3, 'the count still runs');
  });
}
