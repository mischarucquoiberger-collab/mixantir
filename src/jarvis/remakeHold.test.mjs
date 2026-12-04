// The remake's hold and its row (src/jarvis/start.js): a new frame
// not ready, or lost again within 60 s of being ready, is a failure; three
// failures in a row and he stays lost. The suite beside this one pins the
// waits (1.5, 5, 15 s); this file pins the hold itself at 60 s, its
// boundary, and a factory that makes no frame at all. Fake orbs and a fake
// clock: no frame, no WebGL, no sound.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORB_HEALTH_MS, REMAKE_HOLD_MS, REMAKE_WAITS_MS } from './start.js';
import { JARVIS_TIMES } from './timeline.js';
import { remakeRig } from '../testSupport/jarvisRemakeFakes.mjs';

const TO_DOCKED_MS = JARVIS_TIMES.markMs + 1000 + 100;
const [FIRST_WAIT, SECOND_WAIT, THIRD_WAIT] = REMAKE_WAITS_MS;
/** The hold, written out: a test that used the constant would follow it. */
const HOLD = 60000;

async function docked(rig) {
  await rig.clock.advance(TO_DOCKED_MS);
  rig.dock();
  assert.equal(rig.orbs.length, 1);
}

/** The current frame stops drawing; the clock stops at its disposal. */
async function loseNow(rig) {
  const orb = rig.orbs.at(-1);
  rig.lose(orb);
  for (let ms = 0; ms <= ORB_HEALTH_MS; ms += 1) {
    if (orb.named('dispose').length) return;
    await rig.clock.advance(1);
  }
  assert.fail('the health check did not see the loss');
}

/** A first loss, the first new frame up; the clock stands at its ready time. */
async function remadeUp(rig) {
  await docked(rig);
  await loseNow(rig);
  await rig.clock.advance(FIRST_WAIT);
  assert.equal(rig.orbs.length, 2);
  assert.equal(rig.orbs[1].named('show').length, 1, 'the new frame is up');
}

/** The wait after the next loss: 1.5 s (the row starts again) or 5 s (a failure). */
async function nextWait(rig) {
  await rig.clock.advance(FIRST_WAIT);
  if (rig.orbs.length === 3) return FIRST_WAIT;
  await rig.clock.advance(SECOND_WAIT - FIRST_WAIT);
  return rig.orbs.length === 3 ? SECOND_WAIT : null;
}

test('the hold is 60 s', () => {
  assert.equal(REMAKE_HOLD_MS, HOLD);
});

test('a new frame lost again 59.5 s after it was ready is a failure: the next wait is 5 s', async (t) => {
  const rig = remakeRig(t);
  await remadeUp(rig);
  await rig.clock.advance(HOLD - 2 * ORB_HEALTH_MS);
  await loseNow(rig);
  assert.equal(await nextWait(rig), SECOND_WAIT);
});

test('a new frame lost exactly 60 s after it was ready held: the row starts again at 1.5 s', async (t) => {
  const rig = remakeRig(t);
  await remadeUp(rig);
  await rig.clock.advance(HOLD - ORB_HEALTH_MS);
  await loseNow(rig);
  assert.equal(await nextWait(rig), FIRST_WAIT);
});

test('a factory that makes no new frame counts as a failure: three tries, then he stays lost', async (t) => {
  // The first frame is made; every later one fails to be made.
  const rig = remakeRig(t, { orbFactoryFails: 1 });
  await docked(rig);
  await loseNow(rig);
  assert.equal(rig.log.factoryCalls, 1);
  await rig.clock.advance(FIRST_WAIT);
  assert.equal(rig.log.factoryCalls, 2, 'the first try after 1.5 s');
  await rig.clock.advance(SECOND_WAIT);
  assert.equal(rig.log.factoryCalls, 3, 'the second after 5 s more');
  await rig.clock.advance(THIRD_WAIT);
  assert.equal(rig.log.factoryCalls, 4, 'the third after 15 s more');
  await rig.clock.advance(HOLD * 2);
  assert.equal(rig.log.factoryCalls, 4, 'three tries in all, then none');
  assert.equal(document.body.dataset.jarvisOrb, 'lost');
  assert.equal(rig.state().orbRemakes, 3);
});
