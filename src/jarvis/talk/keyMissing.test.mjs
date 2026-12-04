// Without the chat's key the question is answered on the page: a missing
// key switches itself off cleanly with a short note, and shows no errors.
// When the status the page already has
// says the brain is not ready because its key is not set, and the chat
// would go to OpenAI, the turn answers API_KEY_MISSING, the code the
// server would have sent, so his sentence is the one of today, and nothing
// is sent. An unknown status, a ready brain, any other note, or the Gemini
// chat: everything as before.
import '../../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { WORDS, failureSentence } from '../snapshot/shell/words.js';
import { chatKeyMissing, createChatTurn } from './brain.js';
import { mountTalk } from './mount.js';
import { createStoreFace } from './face.js';
import { useJarvisStore } from '../../ui/stores/jarvis.js';
import {
  fakeChatControls,
  fakeTalkWindow,
} from '../../testSupport/jarvisTalkFakes.mjs';

const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const KEYLESS = Object.freeze({
  enabled: true,
  voice: { engine: 'none', note: 'key not set' },
  brain: { ready: false, note: 'key not set' },
  listen: { ready: false, note: 'key not set' },
});

test('the status says the chat has no key only by its own words', () => {
  assert.equal(chatKeyMissing(KEYLESS), true);
  assert.equal(chatKeyMissing(KEYLESS, 'openai'), true);
  assert.equal(chatKeyMissing(KEYLESS, null), true, 'OpenAI is the default');
  assert.equal(chatKeyMissing(KEYLESS, 'gemini'), false, 'another key');
  assert.equal(chatKeyMissing(null), false, 'no status yet');
  assert.equal(chatKeyMissing({ enabled: true }), false, 'no brain field');
  assert.equal(
    chatKeyMissing({ brain: { ready: true, note: '' } }),
    false,
    'ready',
  );
  for (const note of [
    'chat locked to ChatGPT sign-in',
    'Jarvis is off',
    'status unavailable',
    '',
  ])
    assert.equal(chatKeyMissing({ brain: { ready: false, note } }), false);
});

test('a turn with the key known to be missing answers API_KEY_MISSING and tells the chat nothing', async () => {
  const win = fakeTalkWindow();
  const controls = fakeChatControls(win, { answer: 'never asked' });
  const turn = createChatTurn({
    window: win,
    controls: () => controls,
    keyMissing: () => true,
  });
  assert.deepEqual(await turn.ask('hello'), {
    ok: false,
    code: 'API_KEY_MISSING',
  });
  assert.deepEqual(controls.told, [], 'nothing was sent');
  assert.equal(win.timers.size, 0, 'no timer left');
  assert.equal(turn.busy(), false);
  assert.equal(failureSentence('API_KEY_MISSING'), WORDS.needsKey);
});

test('a key that is there (or not known to be missing) asks the chat as before', async () => {
  const win = fakeTalkWindow();
  for (const keyMissing of [() => false, undefined]) {
    const controls = fakeChatControls(win, { answer: 'Paris.' });
    const result = await createChatTurn({
      window: win,
      controls: () => controls,
      ...(keyMissing ? { keyMissing } : {}),
    }).ask('hello');
    assert.deepEqual(result, { ok: true, text: 'Paris.' });
    assert.deepEqual(controls.told[0], ['chat-ask', 'hello']);
  }
});

function mounted(t, { status, provider = 'openai' }) {
  document.body.replaceChildren();
  setActivePinia(createPinia());
  const store = useJarvisStore();
  store.setPhase('docked');
  const root = document.createElement('section');
  const slot = document.createElement('button');
  document.body.append(root, slot);
  const fetched = [];
  const controls = fakeChatControls(window, { code: 'API_KEY_MISSING' });
  const talk = mountTalk({
    window,
    root,
    slot,
    face: createStoreFace(store),
    store,
    orb: () => null,
    voice: {
      speaking: () => false,
      state: () => ({}),
      stop() {},
      play: async () => ({ ok: false }),
    },
    fetch: async (url) => {
      fetched.push(String(url));
      return { ok: true, status: 200, json: async () => ({}) };
    },
    settings: () => ({ jarvis: true }),
    ambience: () => null,
    duck: 0.3,
    status: () => status,
    omnibar: {
      attachLine() {},
      detachLine() {},
      resolveLine: async () => ({ ran: false }),
    },
    controls: () => controls,
    voiceView: () => ({ root: { provider } }),
    t: (text) => text,
    onLocale: () => () => {},
    entranceRunning: () => false,
    skipEntrance() {},
  });
  t.after(() => talk.dispose());
  const ask = async (text) => {
    window.dispatchEvent(
      new CustomEvent('mixantir:jarvis-ask', { detail: { text } }),
    );
    await settle(30);
  };
  const sentence = () =>
    root.querySelector('.turn-error .status')?.textContent ?? null;
  return { talk, controls, fetched, ask, sentence };
}

test('the mount: no key in the status, "hello" is his needsKey sentence and nothing is sent', async (t) => {
  const m = mounted(t, { status: KEYLESS });
  await m.ask('hello');
  assert.equal(m.talk.state().turn, 'error');
  assert.equal(m.sentence(), WORDS.needsKey);
  assert.deepEqual(m.controls.told, [], 'the chat was not asked');
  assert.deepEqual(m.fetched, [], 'not even the reach probe');
});

test('the mount: the Gemini chat, or a ready brain, still asks the chat', async (t) => {
  for (const [status, provider] of [
    [KEYLESS, 'gemini'],
    [{ ...KEYLESS, brain: { ready: true, note: '' } }, 'openai'],
  ]) {
    const m = mounted(t, { status, provider });
    await m.ask('hello');
    assert.deepEqual(
      m.controls.told.map((x) => x[0]),
      ['chat-ask'],
      'the chat was asked',
    );
    m.talk.dispose();
  }
});
