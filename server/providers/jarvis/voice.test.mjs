import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KEY_COOLDOWN_MS,
  MAX_SPEAK_CHARS,
  VoiceFailure,
  createJarvisVoice,
} from './voice.js';

// The voice's exact limits, with a fake engine, cache and budget: the longest
// text it speaks (700 characters), how long a key the vendor refused rests
// (60 s), and that a new key is tried at once.

const DAY = '2026-12-01';

/** A voice over one fake engine whose answers `synthesize` decides. */
function voiceWith(synthesize) {
  const clock = { at: Date.UTC(2026, 11, 1, 12) };
  const engine = {
    name: 'elevenlabs',
    asked: 0,
    usedKey: 'first-fixture',
    configured: () => true,
    key: () => engine.usedKey,
    voices: () => ['fixture-voice'],
    model: () => 'fixture-model',
    settings: () => ({}),
    async synthesize(text) {
      engine.asked += 1;
      return synthesize(text);
    },
  };
  const reserved = [];
  const voice = createJarvisVoice({
    engines: [engine],
    cache: {
      get: async () => null,
      has: async () => false,
      put: async () => {},
    },
    budget: {
      takeRequest: () => true,
      releaseRequest: () => {},
      reserve: async (chars) => {
        reserved.push(chars);
        return DAY;
      },
      refund: async () => true,
      closed: () => false,
    },
    now: () => clock.at,
  });
  return { voice, engine, clock, reserved };
}

const made = () => ({
  audio: Buffer.from('ID3fixture'),
  mime: 'audio/mpeg',
  voice: 'fixture-voice',
  model: 'fixture-model',
});

test('700 characters are spoken and counted; 701 are refused with "text too long" before anything is counted', async () => {
  assert.equal(MAX_SPEAK_CHARS, 700);
  const { voice, engine, reserved } = voiceWith(made);
  const spoken = await voice.speak('x'.repeat(700));
  assert.equal(spoken.ok, true);
  assert.deepEqual(reserved, [700]);
  assert.deepEqual(await voice.speak('y'.repeat(701)), {
    ok: false,
    code: 'TEXT',
    note: 'text too long',
  });
  assert.equal(engine.asked, 1, 'the vendor was asked once');
  assert.deepEqual(reserved, [700], 'nothing more was counted');
});

test('a key the vendor refused rests for exactly 60 seconds', async () => {
  assert.equal(KEY_COOLDOWN_MS, 60_000);
  let refuse = true;
  const { voice, engine, clock } = voiceWith(() => {
    if (refuse) throw new VoiceFailure('key', 401);
    return made();
  });
  const first = await voice.speak('First words.');
  assert.deepEqual(first, {
    ok: false,
    code: 'UPSTREAM',
    note: 'key rejected',
  });
  assert.equal(engine.asked, 1);
  refuse = false;
  clock.at += 59_999;
  assert.equal((await voice.speak('Second words.')).ok, false);
  assert.equal(engine.asked, 1, 'not asked while the key rests');
  clock.at += 1;
  assert.equal((await voice.speak('Third words.')).ok, true);
  assert.equal(engine.asked, 2, 'asked again after 60 s');
});

test('a new key ends the rest at once', async () => {
  let refuse = true;
  const { voice, engine, clock } = voiceWith(() => {
    if (refuse) throw new VoiceFailure('key', 401);
    return made();
  });
  assert.equal((await voice.speak('First words.')).ok, false);
  assert.equal(engine.asked, 1);
  refuse = false;
  engine.usedKey = 'second-fixture';
  clock.at += 1;
  assert.equal((await voice.speak('Second words.')).ok, true);
  assert.equal(engine.asked, 2, 'the new key was tried at once');
});
