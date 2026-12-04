// A mount that throws halfway (src/jarvis/talk/mount.js) undoes what it did
// before the throw reaches start.js, whose last resort then gives the old
// bar back: no window listener of his presenter or gestures is left to take
// a key meant for the old bar, no subscription of the face is left, and his
// line is taken off the omnibar again. His real modules are mounted here.
import '../../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { mountTalk } from './mount.js';
import { createStoreFace } from './face.js';
import { useJarvisStore } from '../../ui/stores/jarvis.js';

/** The window's and the document's listeners added and not removed. */
function countListeners(t) {
  const live = new Map();
  const restore = [];
  for (const target of [window, document]) {
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    const key = (type, fn, options) =>
      `${target === window ? 'w' : 'd'}|${type}|${
        typeof options === 'boolean' ? options : Boolean(options?.capture)
      }`;
    target.addEventListener = function (type, fn, options) {
      const k = key(type, fn, options);
      if (!live.has(k)) live.set(k, new Set());
      live.get(k).add(fn);
      return add.call(this, type, fn, options);
    };
    target.removeEventListener = function (type, fn, options) {
      live.get(key(type, fn, options))?.delete(fn);
      return remove.call(this, type, fn, options);
    };
    restore.push(() => {
      target.addEventListener = add;
      target.removeEventListener = remove;
    });
  }
  t.after(() => restore.forEach((fn) => fn()));
  return () =>
    [...live].flatMap(([k, fns]) => (fns.size ? [`${k} x${fns.size}`] : []));
}

function mountThatThrows(t, where) {
  document.body.replaceChildren();
  setActivePinia(createPinia());
  const store = useJarvisStore();
  store.setPhase('docked');
  const face = createStoreFace(store);
  let subscribed = 0;
  const countedFace = new Proxy(face, {
    get(target, name) {
      if (name !== 'subscribe') return Reflect.get(target, name);
      return (fn) => {
        subscribed += 1;
        const off = target.subscribe(fn);
        return () => {
          subscribed -= 1;
          off();
        };
      };
    },
  });
  const root = document.createElement('section');
  root.id = 'jarvis-talk';
  const slot = document.createElement('button');
  // The old bar's field, as the last resort gives it back.
  const bar = document.createElement('input');
  bar.id = 'gev-omnibar-input';
  document.body.append(root, slot, bar);
  const line = [];
  const thrown = new Error(`thrown at ${where}`);
  assert.throws(
    () =>
      mountTalk({
        window,
        root,
        slot,
        face: countedFace,
        store,
        orb: () => null,
        voice: {
          speaking: () => false,
          state: () => ({}),
          stop() {},
          play: async () => ({ ok: false }),
        },
        fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
        settings: () => ({ jarvis: true }),
        ambience: () => null,
        duck: 0.3,
        status: () => ({
          enabled: true,
          voice: { engine: 'none' },
          listen: { ready: false, note: 'key not set' },
        }),
        omnibar: {
          attachLine() {
            line.push('attach');
            if (where === 'attachLine') throw thrown;
          },
          detachLine: () => line.push('detach'),
          resolveLine: async () => ({ ran: false }),
        },
        controls: () => null,
        t: (text) => text,
        // Called after his conversation and gestures are mounted.
        onLocale: () => {
          if (where === 'onLocale') throw thrown;
          return () => {};
        },
        entranceRunning: () => false,
        skipEntrance() {},
      }),
    thrown,
  );
  return { root, slot, bar, line, subscribed: () => subscribed };
}

/** A key on the page as a person types it; true when someone took it. */
function press(target, init) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

for (const where of ['onLocale', 'attachLine']) {
  test(`a mount that throws at ${where}: nothing of the talk is left listening`, (t) => {
    const left = countListeners(t);
    const m = mountThatThrows(t, where);
    assert.deepEqual(left(), [], 'no window or document listener left');
    assert.equal(m.subscribed(), 0, 'no subscription of the face left');
    assert.equal(m.line.at(-1), 'detach', 'his line is off the omnibar');
    assert.equal(m.root.children.length, 0, 'his conversation is gone');
    // The keys of the old bar are the old bar's: nothing takes them.
    document.body.focus();
    assert.equal(press(document.body, { key: '/' }), false, '"/"');
    assert.equal(
      press(document.body, { key: 'k', metaKey: true }),
      false,
      'Cmd+K',
    );
    m.bar.focus();
    assert.equal(press(m.bar, { key: 'a' }), false, 'a letter');
    assert.equal(press(m.bar, { key: ' ' }), false, 'the space bar');
  });
}
