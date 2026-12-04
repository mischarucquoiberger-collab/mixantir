// A new orb frame owed while the page is hidden (src/jarvis/start.js,
// the remake's waits of 1.5, 5 and 15 s) is not built in a page nobody sees:
// it waits for the page to be shown, then its wait runs again and exactly
// one frame is made. Fake orbs and a fake clock: no frame, no WebGL, no
// sound.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORB_HEALTH_MS, REMAKE_WAITS_MS } from './start.js';
import { JARVIS_TIMES } from './timeline.js';
import { remakeRig } from '../testSupport/jarvisRemakeFakes.mjs';

const TO_DOCKED_MS = JARVIS_TIMES.markMs + 1000 + 100;
const [FIRST_WAIT] = REMAKE_WAITS_MS;

/** The page's visibility, set by the test and told as the browser tells it. */
function forcedVisibility(t) {
  const had = {
    hidden: Object.getOwnPropertyDescriptor(document, 'hidden'),
    visibilityState: Object.getOwnPropertyDescriptor(
      document,
      'visibilityState',
    ),
  };
  let hidden = false;
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  t.after(() => {
    for (const [name, descriptor] of Object.entries(had)) {
      if (descriptor) Object.defineProperty(document, name, descriptor);
      else delete document[name];
    }
  });
  return (next) => {
    hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };
}

test('a frame owed while the page is hidden is made once, after the page is shown again', async (t) => {
  const setHidden = forcedVisibility(t);
  const rig = remakeRig(t);
  await rig.clock.advance(TO_DOCKED_MS);
  rig.dock();
  setHidden(true);
  rig.lose();
  await rig.clock.advance(ORB_HEALTH_MS);
  assert.equal(rig.state().orbLost, true);
  await rig.clock.advance(60000);
  assert.equal(rig.orbs.length, 1, 'no frame in a page nobody sees');
  setHidden(false);
  await rig.clock.advance(FIRST_WAIT - 1);
  assert.equal(rig.orbs.length, 1, 'its wait runs again from the return');
  await rig.clock.advance(1);
  assert.equal(rig.orbs.length, 2, 'one new frame');
  assert.equal(rig.orbs[1].named('show').length, 1);
  // Hidden and shown again, many times: still that one frame.
  for (let i = 0; i < 3; i += 1) {
    setHidden(true);
    setHidden(false);
  }
  await rig.clock.advance(60000);
  assert.equal(rig.orbs.length, 2);
  assert.equal(rig.state().orbRemakes, 1);
});

test('hidden only for a moment inside the wait: the frame is made when it is due', async (t) => {
  const setHidden = forcedVisibility(t);
  const rig = remakeRig(t);
  await rig.clock.advance(TO_DOCKED_MS);
  rig.dock();
  rig.lose();
  await rig.clock.advance(ORB_HEALTH_MS);
  setHidden(true);
  setHidden(false);
  await rig.clock.advance(FIRST_WAIT);
  assert.equal(rig.orbs.length, 2);
  await rig.clock.advance(60000);
  assert.equal(rig.orbs.length, 2);
});
