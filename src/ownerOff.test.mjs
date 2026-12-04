// Three things this app keeps off the screen (src/ownerOff.js): the POWER UP
// chip, the scene Authoring panel and the welcome card's links to the
// original project. Each switch, and each way to what it hides, is pinned
// here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AUTHOR_LINKS_ENABLED,
  AUTHORING_ENABLED,
  KEY_CHIP_ENABLED,
  keyChipEnabled,
  setKeyChipEnabledForTests,
} from './ownerOff.js';
import { isPanelText } from './ui/omnibarIntent.js';
import { COMMANDS, createOmnibar, matchCommands } from './ui/omnibarRows.js';

const source = (path) =>
  readFileSync(new URL(`./${path}`, import.meta.url), 'utf8');

test('the three switches are off, and the test seam of the chip goes back to its switch', () => {
  assert.equal(KEY_CHIP_ENABLED, false);
  assert.equal(AUTHORING_ENABLED, false);
  assert.equal(AUTHOR_LINKS_ENABLED, false);
  assert.equal(keyChipEnabled(), false);
  setKeyChipEnabledForTests(true);
  assert.equal(keyChipEnabled(), true);
  setKeyChipEnabledForTests(null);
  assert.equal(keyChipEnabled(), false);
});

test('the chip asks the switch before it shows', () => {
  assert.match(
    source('keySetup.js'),
    /hidden: !keyChipEnabled\(\) \|\| status\.setCount >= status\.total/,
  );
});

test('with the chip switched off, the key dialog still opens from the command list', () => {
  // Its row is there whether the chip is on or off, wherever the dialog can
  // open (src/keySetup.js; the bar passes `providerSettings`).
  for (const chip of [false, true]) {
    setKeyChipEnabledForTests(chip);
    try {
      const omnibar = createOmnibar({ providerSettings: true });
      const { rows, defaultIndex } = omnibar.rows('Provider Settings');
      assert.equal(rows[defaultIndex].command, 'provider-settings');
      assert.deepEqual(rows[defaultIndex].steps, [
        { kind: 'provider-settings' },
      ]);
    } finally {
      setKeyChipEnabledForTests(null);
    }
  }
});

test('switched off, no command row opens Authoring and the other panel rows stay', () => {
  const ids = COMMANDS.map((command) => command.id);
  assert.equal(ids.includes('open-authoring'), false);
  assert.ok(ids.includes('open-utilities'));
  assert.equal(
    matchCommands('authoring').some((row) => row.id === 'open-authoring'),
    false,
  );
});

test('switched off, a typed "open authoring" is not read as a panel; "open utilities" still is', () => {
  assert.equal(isPanelText('open authoring'), false);
  assert.equal(isPanelText('open scenes panel'), false);
  assert.equal(isPanelText('open utilities'), true);
});

test('the Authoring panel is hidden by the switch, so the rail draws no button for it', () => {
  const view = source('ui/views/LayerPanelsView.vue');
  assert.match(view, /<RailPanel id="scene-panel" :hidden="!authoringOn"/);
  assert.match(view, /const authoringOn = AUTHORING_ENABLED;/);
  assert.match(source('ui/panelNavigation.js'), /available: !panel\.hidden/);
});

test('the welcome card draws the links to the original project only while their switch is on', () => {
  assert.equal(AUTHOR_LINKS_ENABLED, false);
  const view = source('ui/views/WelcomeView.vue');
  assert.match(
    view,
    /<section v-if="authorLinksOn" class="first-run-section" aria-labelledby="first-run-more-heading">/,
  );
  assert.match(view, /const authorLinksOn = AUTHOR_LINKS_ENABLED;/);
});
