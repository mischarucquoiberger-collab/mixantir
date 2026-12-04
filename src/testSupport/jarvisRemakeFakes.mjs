// Fakes for the orb's remake after a lost drawing context (src/jarvis/
// start.js): a start on the page with a quiet entrance of our own, the
// shell's media query, the talk's root and slot, a talk mount that records
// what it is given (handed over directly, or loaded as the page loads his
// talk), a speaker that records what it is given, and orb frames made one
// after another, each answering ready() as the test plans. Nothing here
// starts a real timer or a frame.
import { createPinia, setActivePinia } from 'pinia';
import { ARRIVED_MARK, startJarvis } from '../jarvis/start.js';
import { MOBILE_SHELL_MEDIA_QUERY } from '../ui/mobileShell.js';
import { useJarvisStore } from '../ui/stores/jarvis.js';
import { fakeClock, fakeOrb, fakeVoice } from './jarvisFakes.mjs';

/**
 * Takes the window's mark of an earlier arrival away (start.js
 * ARRIVED_MARK), so each start in a test file is a new window's.
 */
export function forgetArrival() {
  try {
    window.sessionStorage.removeItem(ARRIVED_MARK);
  } catch {
    // A test that refuses storage has no mark to take away.
  }
}

/** A status with no voice key: no greeting clip is asked for. */
export const QUIET_KEY_STATUS = Object.freeze({
  enabled: true,
  voice: { engine: 'none', note: 'key not set' },
  listen: { ready: false, note: 'key not set' },
});

/** The shell's media query, set by the test (as startShell.test.mjs). */
export function fakeShellMedia(matches) {
  const fns = new Set();
  return {
    matches,
    addEventListener: (type, fn) => type === 'change' && fns.add(fn),
    removeEventListener: (type, fn) => fns.delete(fn),
    set(next) {
      this.matches = next;
      for (const fn of [...fns]) fn({ matches: next });
    },
  };
}

/**
 * An entrance that plays until it is skipped or `lengthMs` has passed on
 * the clock, then docks the store as the real one ends. It counts what it
 * is asked, so a test can tell that no second entrance or greeting ran.
 */
export function quietEntrance(clock, log, lengthMs = 1000) {
  return ({ store, orb }) => {
    let state = 'idle';
    let end = null;
    let timer = 0;
    const finish = (how) => {
      if (state !== 'running') return;
      state = how;
      clock.clearTimeout(timer);
      store.setPhase('docked');
      end?.();
    };
    const entrance = {
      run() {
        log.runs += 1;
        // Skipped before it ran (a hidden page, a line in use, a reload
        // after his arrival): his live orb, docked at once, as the real one
        // does.
        if (state === 'skipped') {
          orb?.skip?.();
          store.setPhase('docked');
          return Promise.resolve('skipped');
        }
        state = 'running';
        store.setPhase('intro');
        return new Promise((resolve) => {
          end = resolve;
          timer = clock.setTimeout(() => finish('done'), lengthMs);
        });
      },
      skip() {
        log.skips += 1;
        if (state === 'running') finish('skipped');
        else if (state === 'idle') state = 'skipped';
      },
      state: () => state,
      dispose() {},
    };
    log.made += 1;
    return entrance;
  };
}

/**
 * A running start for the remake tests.
 * @param {object} t The test context (the start is disposed after it).
 * @param {object} [options]
 * @param {Array<object|Promise>} [options.readies] Each frame's ready()
 *   answer in turn; frames past the list answer { ok: true }.
 * @param {boolean} [options.phone] The phone layout at the start.
 * @param {boolean} [options.mountThrows] Mounting the talk throws (the
 *   last resort).
 * @param {boolean} [options.withTalk] Mount a (fake) talk at all.
 * @param {'root'|'slot'|null} [options.missing] The talk's root or slot is
 *   not on the page at the mark (the other way into the last resort).
 * @param {number} [options.entranceMs] How long the quiet entrance plays.
 * @param {'ok'|'rejects'|'never'|null} [options.load] The talk is loaded
 *   as the page loads it (startJarvis's loadTalk) instead of handed over:
 *   the load answers it, fails, or never answers. null hands it over.
 * @param {number|false} [options.orbFactoryFails] From this frame on (0
 *   the first) the orb factory makes nothing: it throws, as a factory
 *   whose module failed would.
 * @param {object} [options.status] The server's status (no voice key by
 *   default, so no greeting clip is asked for).
 * @param {boolean} [options.arrived] A load in a window where his arrival
 *   has ended before (its mark is set before the start).
 */
export function remakeRig(
  t,
  {
    readies = [],
    phone = false,
    mountThrows = false,
    withTalk = true,
    missing = null,
    entranceMs = 1000,
    load = null,
    orbFactoryFails = false,
    status = QUIET_KEY_STATUS,
    arrived = false,
  } = {},
) {
  document.body.replaceChildren();
  document.body.className = '';
  for (const name of ['data-jarvis', 'data-jarvis-orb'])
    document.body.removeAttribute(name);
  // Each start is a new window's: no mark of an earlier arrival, unless
  // the test asks for a load after one.
  forgetArrival();
  t.after(forgetArrival);
  if (arrived) window.sessionStorage.setItem(ARRIVED_MARK, '1');
  const loading = document.createElement('div');
  loading.id = 'loading-screen';
  loading.className = 'hidden';
  const slot = document.createElement('button');
  slot.id = 'jarvis-dock-button';
  const root = document.createElement('section');
  root.id = 'jarvis-talk';
  document.body.append(loading);
  if (missing !== 'slot') document.body.append(slot);
  if (missing !== 'root') document.body.append(root);
  setActivePinia(createPinia());
  const store = useJarvisStore();
  const clock = fakeClock();
  const media = fakeShellMedia(phone);
  const realMatch = window.matchMedia;
  window.matchMedia = (query) =>
    query === MOBILE_SHELL_MEDIA_QUERY
      ? media
      : { matches: false, addEventListener() {}, removeEventListener() {} };
  const orbs = [];
  const voices = [];
  const mounts = [];
  const notices = [];
  const speakers = [];
  const requests = [];
  const log = { made: 0, runs: 0, skips: 0, loads: 0, factoryCalls: 0 };
  // What the old bar was told, in order: true or false for its field, and
  // 'detach' when his line was taken off it.
  const fieldless = [];
  const omnibar = {
    setFieldless: (on) => fieldless.push(on),
    detachLine: () => fieldless.push('detach'),
  };
  const mountTalk = (options) => {
    if (mountThrows) throw new Error('his module did not load');
    const talk = {
      options,
      dispose() {},
      state: () => ({ open: false }),
      greetingShown: () => false,
      conversation: { stop() {} },
    };
    mounts.push(talk);
    return talk;
  };
  const talkDeps = () => ({
    face: store,
    omnibar,
    controls: () => null,
    t: (text) => `«${text}»`,
    onLocale: () => () => {},
    notice: (text) => notices.push(text),
  });
  // His talk as the page gets it: loaded, and answered as the test plans.
  const loadTalk = () => {
    log.loads += 1;
    if (load === 'rejects')
      return Promise.reject(new Error('his conversation module threw'));
    if (load === 'never') return new Promise(() => {});
    return Promise.resolve({ mountTalk, talk: talkDeps });
  };
  const given = load
    ? {
        loadTalk,
        // The old bar's side without his modules: the same omnibar,
        // translator and notice.
        bar: () => ({
          omnibar,
          t: (text) => `«${text}»`,
          notice: (text) => notices.push(text),
        }),
      }
    : { mountTalk: withTalk ? mountTalk : null, talk: talkDeps };
  const handle = startJarvis({
    window,
    document,
    store,
    createOrb: ({ document: doc }) => {
      log.factoryCalls += 1;
      if (orbFactoryFails !== false && log.factoryCalls > orbFactoryFails)
        throw new Error('no frame could be made');
      const planned = readies[orbs.length];
      const orb = fakeOrb({
        ready: planned === undefined ? { ok: true } : planned,
      });
      orb.element = doc.createElement('div');
      orb.element.className = 'fake-orb';
      orbs.push(orb);
      return orb;
    },
    createVoice: () => {
      const voice = fakeVoice(clock);
      voices.push(voice);
      return voice;
    },
    fetch: async (url) => {
      requests.push(url);
      return {
        ok: url === '/api/jarvis/status',
        status: url === '/api/jarvis/status' ? 200 : 404,
        json: async () => (url === '/api/jarvis/status' ? status : {}),
      };
    },
    settings: () => ({ jarvis: true }),
    clock,
    entranceImpl: quietEntrance(clock, log, entranceMs),
    createSpeaker: (options) => {
      const speaker = { options, attach() {}, dispose() {} };
      speakers.push(speaker);
      return speaker;
    },
    ...given,
  });
  t.after(() => {
    handle.dispose();
    window.matchMedia = realMatch;
  });
  /** The dock as JarvisDock.vue tells it. */
  const dock = (rect = { x: 640, y: 728, size: 80 }) => {
    store.setBarPresent(true);
    store.setDockRect(rect, 0);
  };
  /** The current frame stops drawing (his core's info after a lost context). */
  const lose = (orb = orbs.at(-1)) => {
    orb.info = () => ({ ok: false, reason: 'context-lost' });
  };
  const state = () => window.__mixantirJarvis.state();
  return {
    store,
    clock,
    media,
    orbs,
    voices,
    mounts,
    notices,
    speakers,
    log,
    fieldless,
    requests,
    handle,
    dock,
    lose,
    state,
  };
}
