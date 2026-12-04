// His talk behind one lazy door (src/jarvis/start.js): the page's plain
// imports never reach his modules, so one of them that throws while it
// loads, or is missing, cannot stop the app. start.js loads the talk with
// import() as soon as Jarvis starts and mounts it at the mark; a load that
// fails, never answers, or a mount that throws all end in the one last
// resort: the old bar whole and its one sentence, once. Fake orbs and a
// fake clock: no frame, no WebGL, no sound.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LAST_RESORT_NOTICE_MS,
  TALK_LOAD_WAIT_MS,
  loadOwnersTalk,
} from './start.js';
import { JARVIS_TIMES } from './timeline.js';
import { HOST_WORDS } from './talk/words.js';
import { mountTalk } from './talk/mount.js';
import { NOTICE_MS, appTalk } from './talk/deps.js';
import { remakeRig } from '../testSupport/jarvisRemakeFakes.mjs';

const T = JARVIS_TIMES;
const TO_DOCKED_MS = T.markMs + 1000 + 100;
const SENTENCE = `«${HOST_WORDS.talkFailed}»`;
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = path.join(SRC, 'jarvis', 'snapshot') + path.sep;

/** The console lines of the test, kept off the test's output. */
function quietWarn(t) {
  const warn = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args);
  t.after(() => (console.warn = warn));
  return warned;
}

/**
 * The specifiers of a file's plain imports and re-exports ("import … from",
 * "import '…'", "export … from"); import() is not one of them.
 */
export function plainImports(source) {
  const code = String(source)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1');
  const found = [];
  const pattern =
    /(?:^|[\s;}])(?:import|export)\s*(?:[^'"();]*?\bfrom\s*)?(['"])([^'"\n]+)\1/g;
  for (const match of code.matchAll(pattern)) found.push(match[2]);
  return found;
}

/** A relative specifier as a file of src/, or null (a package, a URL). */
function resolveIn(from, specifier) {
  if (!specifier.startsWith('.')) return null;
  const bare = specifier.replace(/[?#].*$/, '');
  const base = path.resolve(path.dirname(from), bare);
  for (const name of [base, `${base}.js`, `${base}.mjs`, `${base}.vue`])
    if (existsSync(name) && statSync(name).isFile()) return name;
  const index = path.join(base, 'index.js');
  return existsSync(index) ? index : null;
}

/** Every chain of plain imports from `entry` that reaches his snapshot. */
function chainsToSnapshot(entry) {
  const seen = new Set([entry]);
  const queue = [[entry]];
  const chains = [];
  while (queue.length) {
    const chain = queue.shift();
    const file = chain.at(-1);
    if (!/\.(m?js|vue)$/.test(file)) continue;
    for (const specifier of plainImports(readFileSync(file, 'utf8'))) {
      const next = resolveIn(file, specifier);
      if (!next || !next.startsWith(SRC + path.sep) || seen.has(next)) continue;
      seen.add(next);
      if (next.startsWith(SNAPSHOT)) chains.push([...chain, next]);
      else queue.push([...chain, next]);
    }
  }
  return chains.map((c) => c.map((f) => path.relative(SRC, f)).join(' > '));
}

test('the reader of plain imports takes import and export from, and leaves import() and import.meta', () => {
  assert.deepEqual(
    plainImports(
      [
        "import a from './a.js';",
        "import {\n  b,\n  c,\n} from './b.js';",
        "import './c.js';",
        "export { d } from './d.js';",
        "export * from './e.js';",
        "const f = import('./f.js');",
        'const g = import.meta.env.DEV;',
        "// import h from './h.js';",
        "/* import i from './i.js'; */",
        "export const j = 'k';",
      ].join('\n'),
    ),
    ['./a.js', './b.js', './c.js', './d.js', './e.js'],
  );
});

test('the reader sees the chain that this file guards against (a plain import of his talk)', () => {
  const mount = path.join(SRC, 'jarvis', 'talk', 'mount.js');
  assert.ok(
    chainsToSnapshot(mount).some((c) => c.includes('jarvis/snapshot/shell/')),
    'mount.js imports his modules plainly: the walk must see it',
  );
});

test("no plain import from src/main.js reaches his snapshot: his modules load behind start.js's one lazy door", () => {
  const chains = chainsToSnapshot(path.join(SRC, 'main.js'));
  assert.deepEqual(chains, [], chains.join('\n'));
});

test("the page's loader brings his mount and the app's deps for it", async () => {
  const loaded = await loadOwnersTalk();
  assert.equal(loaded.mountTalk, mountTalk);
  assert.equal(loaded.talk, appTalk);
});

test('the last resort says its sentence as long as the talk would have', () => {
  assert.equal(LAST_RESORT_NOTICE_MS, NOTICE_MS);
});

test('a healthy load: asked at once, the old bar gone from the start, the talk mounted at the mark as when it was handed over', async (t) => {
  const rig = remakeRig(t, { load: 'ok' });
  const { store, clock, log, mounts, fieldless } = rig;
  assert.equal(log.loads, 1, 'the load starts with Jarvis');
  assert.equal(store.talk, 'pending', 'the bar is gone from the start');
  assert.deepEqual(fieldless, [true]);
  await clock.advance(T.markMs - 1);
  assert.equal(mounts.length, 0, 'not before the mark');
  await clock.advance(1);
  assert.equal(mounts.length, 1, 'mounted at the mark');
  assert.equal(store.talk, 'mounted');
  assert.equal(store.phase, 'intro', 'then the entrance runs');
  await clock.advance(1100);
  assert.equal(store.phase, 'docked');
  assert.deepEqual(rig.notices, []);
  assert.equal(log.loads, 1, 'loaded once');
});

for (const [name, options] of [
  [
    'a load that fails (a module of his threw or is missing)',
    { load: 'rejects' },
  ],
  ['a loaded talk whose mount throws', { load: 'ok', mountThrows: true }],
]) {
  test(`${name}: the last resort, once, and nothing of his talk left`, async (t) => {
    const warned = quietWarn(t);
    const rig = remakeRig(t, options);
    const { store, clock, notices, fieldless, speakers } = rig;
    await clock.advance(T.markMs + 100);
    assert.equal(store.talk, 'failed');
    assert.equal(warned.length, 1, 'one console line, at once');
    assert.deepEqual(notices, [], 'nothing said over the entrance');
    assert.deepEqual(
      fieldless.slice(-2),
      ['detach', false],
      'the old bar whole again',
    );
    await clock.advance(1000);
    assert.equal(store.phase, 'docked');
    assert.deepEqual(notices, [SENTENCE], 'said once, at the dock');
    assert.equal(rig.state().talk, null, 'no talk is held');
    assert.equal(speakers.length, 1, 'his voice still answers the old bar');
    assert.equal(rig.orbs[0].named('show').length, 0, 'no orb over the bar');
    await clock.advance(60000);
    assert.deepEqual(notices, [SENTENCE]);
    assert.equal(warned.length, 1);
    assert.equal(rig.log.loads, 1);
  });
}

test('a load that never answers is given up at the mark: the last resort, and nothing mounts later', async (t) => {
  const warned = quietWarn(t);
  const rig = remakeRig(t, { load: 'never' });
  const { store, clock, notices, mounts } = rig;
  await clock.advance(T.markMs);
  assert.equal(store.talk, 'pending', 'waiting for it');
  assert.equal(store.phase, 'waiting', 'the entrance waits with it');
  await clock.advance(TALK_LOAD_WAIT_MS);
  assert.equal(store.talk, 'failed');
  assert.equal(warned.length, 1);
  await clock.advance(1100);
  assert.equal(store.phase, 'docked');
  assert.deepEqual(notices, [SENTENCE]);
  assert.equal(mounts.length, 0);
});

test('a load that fails in the phone layout says nothing there, and once on the desktop', async (t) => {
  quietWarn(t);
  const rig = remakeRig(t, { load: 'rejects', phone: true });
  const { store, clock, notices, media, fieldless } = rig;
  assert.equal(store.talk, 'none', 'the phone layout keeps the old bar');
  assert.deepEqual(fieldless, []);
  await clock.advance(TO_DOCKED_MS + 1000);
  assert.equal(store.phase, 'docked');
  assert.deepEqual(notices, []);
  media.set(false);
  await clock.advance(50);
  assert.equal(store.talk, 'failed');
  assert.deepEqual(notices, [SENTENCE]);
  assert.equal(fieldless.at(-1), false, 'the old bar is whole');
  media.set(true);
  media.set(false);
  await clock.advance(60000);
  assert.deepEqual(notices, [SENTENCE]);
});

test('dispose before the load answers: nothing is mounted afterwards', async (t) => {
  const rig = remakeRig(t, { load: 'ok' });
  rig.handle.dispose();
  await rig.clock.advance(TO_DOCKED_MS);
  assert.equal(rig.mounts.length, 0);
  assert.equal(rig.fieldless.at(-1), false, 'the bar is given back');
});
