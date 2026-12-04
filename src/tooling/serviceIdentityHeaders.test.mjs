// Outside services are told who is asking: a User-Agent with a contact
// address, a Referer, or a client-name header such as ET-Client-Name or
// Digitraffic-User. This app is built on God's Eye View, and every such header
// once named that project and its repository, so whoever runs this app was
// counted, rate-limited or complained about under another project's name.
// Every header is now built from src/data/serviceIdentity.js. This test reads
// the runtime source and fails when one of the old names comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** Folders holding code that runs in the app, its server or its build scripts. */
const ROOTS = Object.freeze(['server', 'src', 'scripts', 'build']);

/** Folders inside those that are not runtime code of this project. */
const SKIPPED = Object.freeze([
  // Test helpers and tooling tests (the import-direction check treats both as tests).
  'src/tooling',
  'src/testSupport',
  // Another project's files, copied in byte for byte and never edited here.
  'src/jarvis/snapshot',
]);

/** How the original project named itself to outside services. */
const OLD_NAMES = Object.freeze([
  {
    name: "the original project's address",
    pattern: /github\.com\/bilawalsidhu\/gods-eye-view/,
  },
  {
    name: 'a gods-eye-view-<name> product token',
    pattern: /\bgods-eye-view-[A-Za-z0-9]/,
  },
  {
    name: 'a versioned gods-eye-view product token',
    pattern: /\bgods-eye-view\/(?:\d|dev\b)/,
  },
  {
    name: 'the bare client name gods-eye-view',
    pattern: /(['"`])gods-eye-view\1/,
  },
  {
    name: 'a GodsEyeView product token or client name',
    pattern: /\bgodseyeview[/-]/i,
  },
  {
    name: 'the spelled-out name used as a User-Agent',
    pattern: /\bGod'?s Eye View (?:\(|[a-z ]+\(https?:)/,
  },
]);

/**
 * Lines that may keep an old name, each with the reason. A line is allowed
 * only in its own file and only while it still holds `match`.
 */
const ALLOWED = Object.freeze([
  {
    file: 'server/mcp/server.js',
    match: "name: 'gods-eye-view'",
    why: "The MCP server's id. AI clients keep it in their saved MCP settings, so a new id would break every existing setup; it is never sent to a data provider.",
  },
  {
    file: 'src/app/globePanelRuntime.js',
    match: "name: 'gods-eye-view'",
    why: "The MCP panel's app id in its handshake with the AI client that shows it; it is the MCP server's id and is never sent to a data provider.",
  },
  {
    file: 'src/firstRunCopy.js',
    match: "source: 'https://github.com/bilawalsidhu/gods-eye-view'",
    why: "The welcome card's credit link to God's Eye View, the MIT project this app is built on: a link a person may follow, not a header.",
  },
  {
    file: 'src/cyberSonar.js',
    match: 'https://github.com/bilawalsidhu/gods-eye-view/pull/214',
    why: 'A comment naming the pull request of the original project this code came from; it is never sent.',
  },
]);

const isCode = (name) =>
  /\.(?:[cm]?js|vue)$/.test(name) && !/\.test\.[cm]?js$/.test(name);

/** Runtime source files under ROOTS, as repository paths. */
function runtimeFiles() {
  const files = [];
  const visit = (rel) => {
    for (const entry of readdirSync(path.join(REPO, rel), {
      withFileTypes: true,
    })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (
          entry.name.startsWith('.') ||
          entry.name === 'node_modules' ||
          // Recorded inputs for tests.
          entry.name === 'fixtures' ||
          SKIPPED.includes(child)
        )
          continue;
        visit(child);
      } else if (entry.isFile() && isCode(entry.name)) files.push(child);
    }
  };
  for (const root of ROOTS) visit(root);
  return files.sort();
}

test('no runtime request names the original project or its address', () => {
  const files = runtimeFiles();
  assert.ok(files.includes('server/providers/common/userAgent.js'));
  assert.ok(files.includes('src/data/transitProxy.js'));
  assert.ok(files.includes('scripts/build-rail-paths.mjs'));
  const offences = [];
  const used = new Set();
  for (const file of files) {
    const lines = readFileSync(path.join(REPO, file), 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const { name, pattern } of OLD_NAMES) {
        if (!pattern.test(line)) continue;
        const allowed = ALLOWED.find(
          (entry) => entry.file === file && line.includes(entry.match),
        );
        if (allowed) used.add(allowed);
        else offences.push(`${file}:${index + 1}: ${name}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(offences, []);
  assert.deepEqual(
    ALLOWED.filter((entry) => !used.has(entry)).map((entry) => entry.file),
    [],
    'an allowed line that no longer holds an old name is removed from ALLOWED',
  );
});

test('each pattern catches the old value it stands for, and not a package import', () => {
  const old = 'gods-eye-' + 'view';
  const samples = [
    `https://github.com/bilawalsidhu/${old}`,
    `${old}-cctv-proxy/1.0`,
    `${old}/0.1 (+contact)`,
    `'${old}'`,
    'GodsEyeView/0.1',
    "God's Eye View shipwrecks layer (https://example.org)",
  ];
  samples.forEach((sample, index) =>
    assert.equal(OLD_NAMES[index].pattern.test(sample), true, sample),
  );
  for (const fine of [
    `import x from '${old}/server/providers/live';`,
    "localStorage.getItem('godsEyeView.sceneProject.v2')",
    'mixantir-cctv-proxy/1.0',
    "a running God's Eye View server (`npm run dev`)",
  ])
    for (const { pattern } of OLD_NAMES)
      assert.equal(pattern.test(fine), false, `${pattern} on ${fine}`);
});
