import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { writeTextFile } from '../src/core/textFile.js';

const OLD = '{"version":1,"openingSound":false,"songContinues":false}\n';
const NEW = '{"version":1,"openingSound":false,"songEffects":false}\n';

async function tempDir(t) {
  const dir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'gev-desktop-test-'),
  );
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A folder holding one settings file with the old content. */
async function settingsFolder(t, name = 'intro-settings.json') {
  const dir = await tempDir(t);
  const file = path.join(dir, name);
  fs.writeFileSync(file, OLD);
  return { dir, file };
}

const fsError = (code) => Object.assign(new Error(`fake ${code}`), { code });

/** The real fs with one method replaced. */
function fsWith(overrides) {
  return { ...fs, ...overrides };
}

function recorder() {
  const lines = [];
  return { lines, log: (line) => lines.push(line) };
}

test('a save replaces the file whole and leaves no temp file', async (t) => {
  const { dir, file } = await settingsFolder(t);
  const { lines, log } = recorder();
  assert.equal(writeTextFile(file, NEW, { log }), true);
  assert.equal(fs.readFileSync(file, 'utf8'), NEW);
  assert.deepEqual(fs.readdirSync(dir), ['intro-settings.json']);
  assert.deepEqual(lines, []);
});

test('two saves in a row keep the second, with no temp file left', async (t) => {
  const { dir, file } = await settingsFolder(t, 'window-state.json');
  assert.equal(writeTextFile(file, 'first\n'), true);
  assert.equal(writeTextFile(file, 'second\n'), true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'second\n');
  assert.deepEqual(fs.readdirSync(dir), ['window-state.json']);
});

test('a first save makes the folder and the file', async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, 'nested', 'config.json');
  assert.equal(writeTextFile(file, NEW), true);
  assert.equal(fs.readFileSync(file, 'utf8'), NEW);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['config.json']);
});

test('a full disk or a file size limit leaves the old file byte for byte', async (t) => {
  for (const code of ['ENOSPC', 'EFBIG']) {
    const { dir, file } = await settingsFolder(t);
    const before = fs.readFileSync(file);
    const { lines, log } = recorder();
    const broken = fsWith({
      writeSync() {
        throw fsError(code);
      },
    });
    assert.equal(writeTextFile(file, NEW, { fs: broken, log }), false, code);
    assert.deepEqual(fs.readFileSync(file), before, code);
    assert.deepEqual(fs.readdirSync(dir), ['intro-settings.json'], code);
    assert.deepEqual(lines, [`write-error intro-settings.json ${code}`]);
  }
});

test('a disk that fills up half way through the text leaves the old file whole', async (t) => {
  const { dir, file } = await settingsFolder(t);
  const before = fs.readFileSync(file);
  let calls = 0;
  const broken = fsWith({
    writeSync(fd, buffer, offset, length) {
      calls += 1;
      if (calls === 1) return fs.writeSync(fd, buffer, offset, 5);
      throw fsError('ENOSPC');
    },
  });
  assert.equal(writeTextFile(file, NEW, { fs: broken }), false);
  assert.equal(calls, 2);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(dir), ['intro-settings.json']);
});

test('a flush or a rename that fails leaves the old file whole and no temp file', async (t) => {
  for (const method of ['fsyncSync', 'renameSync', 'closeSync']) {
    const { dir, file } = await settingsFolder(t);
    const before = fs.readFileSync(file);
    const { lines, log } = recorder();
    const broken = fsWith({
      [method](...args) {
        // A close that fails still closes, as the system does.
        if (method === 'closeSync') fs.closeSync(...args);
        throw fsError('EIO');
      },
    });
    assert.equal(writeTextFile(file, NEW, { fs: broken, log }), false, method);
    assert.deepEqual(fs.readFileSync(file), before, method);
    assert.deepEqual(fs.readdirSync(dir), ['intro-settings.json'], method);
    assert.deepEqual(lines, ['write-error intro-settings.json EIO'], method);
  }
});

test('the temp file is new, in the same folder, and flushed before the rename', async (t) => {
  const { dir, file } = await settingsFolder(t);
  const steps = [];
  const watching = fsWith({
    openSync(name, flags, ...rest) {
      steps.push(['open', path.dirname(name), flags]);
      return fs.openSync(name, flags, ...rest);
    },
    fsyncSync(fd) {
      steps.push(['fsync']);
      return fs.fsyncSync(fd);
    },
    renameSync(from, to) {
      steps.push(['rename', path.dirname(from), to]);
      return fs.renameSync(from, to);
    },
  });
  assert.equal(writeTextFile(file, NEW, { fs: watching }), true);
  assert.deepEqual(steps, [
    ['open', dir, 'wx'],
    ['fsync'],
    ['rename', dir, file],
  ]);
});

test('a temp name that is taken is never removed, and the old file stays', async (t) => {
  const { dir, file } = await settingsFolder(t);
  const taken = path.join(dir, '.intro-settings.json.same.tmp');
  fs.writeFileSync(taken, 'someone else');
  const { lines, log } = recorder();
  assert.equal(writeTextFile(file, NEW, { log, suffix: () => 'same' }), false);
  assert.equal(fs.readFileSync(taken, 'utf8'), 'someone else');
  assert.equal(fs.readFileSync(file, 'utf8'), OLD);
  assert.deepEqual(lines, ['write-error intro-settings.json EEXIST']);
  // The next save draws a new name and succeeds.
  assert.equal(writeTextFile(file, NEW), true);
  assert.equal(fs.readFileSync(file, 'utf8'), NEW);
});

test('a link in place of the file is written through, as before', async (t) => {
  const { dir, file } = await settingsFolder(t, 'real.json');
  const link = path.join(dir, 'config.json');
  fs.symlinkSync(file, link);
  assert.equal(writeTextFile(link, NEW), true);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(file, 'utf8'), NEW);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'real.json']);
});

test('a folder that cannot be made is answered false, without throwing', async (t) => {
  const { file } = await settingsFolder(t);
  const blocked = path.join(file, 'inside.json');
  const { lines, log } = recorder();
  assert.equal(writeTextFile(blocked, NEW, { log }), false);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^write-error inside\.json E[A-Z]+$/);
});
