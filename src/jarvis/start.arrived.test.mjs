// His arrival belongs to a start of the app, not to a load of the page. A
// load in the same window after his first arrival ended (a reload after a
// crash, the dev server's reload, Cmd+R) finds the window's mark and brings
// him back docked at once: no entrance, no greeting asked, spoken or written.
// A new window has no mark and plays the arrival as before; storage that
// is refused plays it as before too. Fake orbs and a fake clock: no frame,
// no WebGL, no sound.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARRIVED_MARK, arrivedBefore, rememberArrival } from './start.js';
import { GREETING, JARVIS_TIMES } from './timeline.js';
import { remakeRig } from '../testSupport/jarvisRemakeFakes.mjs';

const T = JARVIS_TIMES;
/** A status with a voice: a fresh start asks for the greeting's clip. */
const VOICED = Object.freeze({
  enabled: true,
  voice: { engine: 'elevenlabs', note: '' },
  brain: { ready: true, note: '' },
  greeting: { text: GREETING, ready: true },
  listen: { ready: false, note: 'key not set' },
});
const ENTRANCE_PHASES = ['intro', 'greeting', 'settling'];

function clean(t) {
  window.sessionStorage.clear();
  t.after(() => window.sessionStorage.clear());
}

/** Every phase the store went through, in order. */
function phasesOf(store) {
  const seen = [store.phase];
  store.$subscribe(
    () => {
      if (seen.at(-1) !== store.phase) seen.push(store.phase);
    },
    { flush: 'sync', detached: true },
  );
  return seen;
}

/** A window whose sessionStorage refuses every use (a private mode). */
function refusedStorage(t, how) {
  const had = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
  const store = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    get() {
      if (how === 'getter') throw new Error('SecurityError');
      return store;
    },
  });
  t.after(() => Object.defineProperty(window, 'sessionStorage', had));
}

test('the mark is read and written in this window only, and storage that throws is no mark', (t) => {
  clean(t);
  assert.equal(ARRIVED_MARK, 'mixantir:jarvis-arrived:v1');
  assert.equal(arrivedBefore(window), false);
  rememberArrival(window);
  assert.equal(window.sessionStorage.getItem(ARRIVED_MARK), '1');
  assert.equal(arrivedBefore(window), true);
  assert.equal(arrivedBefore(null), false);
  assert.doesNotThrow(() => rememberArrival(null));
});

for (const how of ['methods', 'getter']) {
  test(`storage refused (${how}): read as no mark, written as nothing, never a throw`, (t) => {
    refusedStorage(t, how);
    assert.equal(arrivedBefore(window), false);
    assert.doesNotThrow(() => rememberArrival(window));
  });
}

test('a first start plays the arrival and leaves the mark once he is docked, not before', async (t) => {
  clean(t);
  const rig = remakeRig(t, { status: VOICED });
  const phases = phasesOf(rig.store);
  await rig.clock.advance(T.markMs + 500);
  assert.equal(rig.store.phase, 'intro');
  assert.equal(arrivedBefore(window), false, 'not during the arrival');
  await rig.clock.advance(600);
  assert.equal(rig.store.phase, 'docked');
  assert.equal(arrivedBefore(window), true);
  assert.ok(phases.includes('intro'), 'the entrance played');
  assert.ok(
    rig.requests.includes('/api/jarvis/greeting'),
    "the greeting's clip was asked",
  );
  assert.equal(rig.mounts[0].options.greetingShown(), false);
});

test('an arrival skipped by a press also leaves the mark', async (t) => {
  clean(t);
  const rig = remakeRig(t, { entranceMs: 8000 });
  await rig.clock.advance(T.markMs + 100);
  rig.handle.entrance.skip();
  await rig.clock.advance(1100);
  assert.equal(rig.store.phase, 'docked');
  assert.equal(arrivedBefore(window), true);
});

test('a load that finds the mark: docked at once when shown, no entrance, no greeting asked or written, the talk mounted', async (t) => {
  clean(t);
  const rig = remakeRig(t, { status: VOICED, arrived: true });
  const phases = phasesOf(rig.store);
  await rig.clock.advance(0);
  assert.equal(rig.store.phase, 'docked', 'docked when the app is shown');
  assert.deepEqual(
    phases.filter((p) => ENTRANCE_PHASES.includes(p)),
    [],
    'no entrance phase',
  );
  assert.equal(rig.store.veil, false, 'no veil');
  assert.equal(document.body.classList.contains('jarvis-mode'), false);
  await rig.clock.advance(T.markMs + 2000);
  assert.deepEqual(
    rig.requests.filter((u) => u !== '/api/jarvis/status'),
    [],
    "no greeting's clip asked",
  );
  assert.equal(rig.store.talk, 'mounted');
  assert.equal(
    rig.mounts[0].options.greetingShown(),
    true,
    'his talk writes no greeting',
  );
  const orb = rig.orbs[0];
  assert.ok(orb.named('skip').length >= 1, 'skipped to his live orb');
  rig.dock();
  assert.equal(orb.named('show').length, 1, 'and up in his dock');
  assert.equal(rig.speakers.length, 0, 'his presenter is the one voice');
});

test('storage refused: the arrival plays as before', async (t) => {
  refusedStorage(t, 'methods');
  const rig = remakeRig(t, { status: VOICED });
  await rig.clock.advance(T.markMs + 100);
  assert.equal(rig.store.phase, 'intro');
  await rig.clock.advance(1000);
  assert.equal(rig.store.phase, 'docked');
});

test('a page disposed before the dock leaves no mark', async (t) => {
  clean(t);
  const rig = remakeRig(t, { entranceMs: 8000 });
  await rig.clock.advance(T.markMs + 100);
  rig.handle.dispose();
  await rig.clock.advance(10000);
  assert.equal(arrivedBefore(window), false);
});
