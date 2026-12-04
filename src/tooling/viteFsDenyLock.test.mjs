import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import { build, createServer, preview } from 'vite';
import {
  FS_DENY,
  createBrowserViteConfig,
  createFsDenyLock,
  escapeFsDenyPath,
  fsDenyLockPlugin,
  fsDenyRule,
} from '../../build/vite.js';
import { makeFixtureRoot } from './fixtureRoot.mjs';

// No test here creates or requests a real key file: the servers below run in
// fixture folders that hold none, and the lock answers before Vite looks.

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
  .replace(/\\/g, '/')
  .replace(/\/$/, '');
// The checkout's public folder, which holds the app's own /jarvis/ files.
const PUBLIC_DIR = `${REPO_ROOT}/public`;
const REFUSAL = 'Blocked request. This path is never served.';
const HOST_REFUSAL = 'Blocked request. This host is not allowed.';

/** Text percent-encoded `times` more times over. */
const encodedTimes = (text, times) => {
  let out = text;
  for (let i = 0; i < times; i++) out = encodeURIComponent(out);
  return out;
};

/**
 * Every spelling of a denied path the lock must refuse. `<abs>` stands for an
 * absolute folder: the fixture root on a real server, another one otherwise.
 */
const REFUSED = [
  '/.env',
  '/.env?raw',
  '/.env?import&raw',
  '/.env?import&url&inline',
  '/.env?raw??',
  '/.env?t=1&raw',
  '/.env#x',
  '/.ENV?raw',
  '/%2eenv?raw',
  '/%2Eenv',
  '/.env%00.js',
  '/%252eenv',
  '/src/.env?raw',
  '/src/./.env?raw',
  '/src/x/../.env?raw',
  '/src\\.env?raw',
  '//.env?raw',
  '/@fs<abs>/.env?raw',
  '/@fs<abs>/.gev-cache/jarvis/x.json?raw',
  '/.env.local?raw',
  '/.env.production?import',
  '/.gev-cache/x?raw',
  '/.gev-logs/x?raw',
  '/.git/config?raw',
  '/x.pem?raw',
  '/x.crt?raw',
  '/ENVIRONMENT?raw',
  'http://localhost/.env?raw',
  // More of the same.
  'HTTP://LOCALHOST:4173/.ENV',
  'http:/.env',
  '/.envrc',
  '/.envrc?raw',
  '/JARVIS/.env?raw',
  '/x.pem%00.js',
  '/ENVIRONMENT%00',
  '/.e%6Ev',
  '/src%2f.env',
  '/src%5c.env?raw',
  '/src%5C..%5C.env',
  '/.env%3fraw',
  '/x.pem%23y',
  '/x.PEM',
  '/a/b/x.pem',
  '/.git/',
  '/.GIT/HEAD',
  '/src/.git/config',
  '/.GEV-CACHE/x',
  '/environment',
  '/a/Environment?raw',
  // Encoded three times over.
  `/${encodedTimes('%2eenv', 2)}`,
  // Other spellings a disk reads as the same name.
  '/.gev-log%C5%BF/x',
  '/.git./config',
  '/x.pem.',
  '/.e%E2%80%8Cnv',
  '/.git%EF%BB%BF/config',
  '/.gev-log%E2%80%8Cs/x',
  '/.gev-logs::$INDEX_ALLOCATION/x',
  '/x.pem::$DATA',
  '/x.pem.::$DATA',
  '/.env:x',
  // A path that cannot be decoded.
  '/%',
  '/%zz/x.js',
  '/%E0%A4%A',
  '/%C0%AE%C0%AE/x.js',
  // More decodes than any real address needs.
  `/${encodedTimes('%78', 11)}`,
];

/** Paths of the app that the lock must let through. */
const PASSED = [
  '/',
  '/index.html',
  '/src/main.js',
  '/src/environment.js',
  '/src/envelope.js',
  '/environments/x',
  '/@vite/client',
  '/@id/__x00__virtual',
  '/node_modules/.vite/deps/vue.js?v=abc',
  '/node_modules/vite/dist/client/client.mjs',
  '/api/jarvis/status',
  '/jarvis/host/index.html',
  '/intro/flags.js',
  '/.well-known/x',
  '/src/git/x.js',
  '/assets/a.pem.js',
  // More of the same.
  '/src/main.js?x=%zz',
  '/src/main.js?file=/.env',
  '/src/App.vue?vue&type=style&index=0&lang.css',
  '/.gitignore',
  '/.github/workflows/x.yml',
  '/src/ui/env.js',
  '/environment.js',
  '/assets/a.crt.map',
  '/src/%E2%9C%93.js',
  '/src/a%20b.js',
  '/assets/index-abc.js',
  '/src/dist/x.js',
  '/distance.js',
  '/@fs<abs>/src/main.js',
  // A plain name or an ending is refused only as the file, the last segment.
  '/src/environment/index.js',
  '/node_modules/x/environment/y.js',
  '/Environment/x',
  '/a/b.crt/c.js',
  '/@id/__x00__plugin-vue:export-helper',
  // A folder that merely shares a private folder's name.
  '/src/output/x.js',
  '/src/jarvis/x.js',
];

const withRoot = (target, root) => target.replace('<abs>', root);

test('the deny list is one constant, and the lock knows every entry of it', () => {
  const config = createBrowserViteConfig();
  assert.deepEqual(config.server.fs.deny, [...FS_DENY]);
  assert.ok(Object.isFrozen(FS_DENY));
  // One path per entry; an entry added without one fails here.
  const examples = {
    '.env': '/.env',
    '.env.*': '/.env.local',
    '.env*': '/.envrc',
    '*.{crt,pem}': '/x.pem',
    '**/.git/**': '/.git/config',
    '**/ENVIRONMENT': '/ENVIRONMENT',
    '**/.gev-logs/**': '/.gev-logs/x',
    '**/.gev-cache/**': '/.gev-cache/x',
    [`${escapeFsDenyPath(REPO_ROOT)}/dist/**`]: '/dist/index.html',
    [`${escapeFsDenyPath(REPO_ROOT)}/output/**`]: '/output/x',
    [`${escapeFsDenyPath(REPO_ROOT)}/JARVIS/**`]: '/JARVIS/x',
    [`${escapeFsDenyPath(REPO_ROOT)}/VIDS/**`]: '/VIDS/x',
  };
  for (const entry of FS_DENY) {
    assert.ok(fsDenyRule(entry), `the lock knows ${entry}`);
    assert.ok(Object.hasOwn(examples, entry), `an example for ${entry}`);
    // Each entry alone refuses its example.
    assert.equal(
      createFsDenyLock([entry])(examples[entry], REPO_ROOT),
      true,
      entry,
    );
  }
  // An entry the lock does not know stops the server from starting.
  assert.equal(fsDenyRule('**/*.key'), null);
  assert.equal(fsDenyRule('src/**/secret.js'), null);
  assert.equal(fsDenyRule('relative/dist/**'), null);
  assert.throws(
    () => createFsDenyLock([...FS_DENY, '**/*.key']),
    /does not know the deny entry "\*\*\/\*\.key"/,
  );
  // Every name that begins with .env, and Vite's own two entries.
  for (const entry of ['.env', '.env.*', '.env*'])
    assert.ok(FS_DENY.includes(entry), entry);
});

test('the lock refuses every spelling of a denied path, whatever hangs on it', () => {
  const refuses = createFsDenyLock();
  for (const root of [REPO_ROOT, '/tmp/elsewhere']) {
    for (const target of REFUSED) {
      const url = withRoot(target, '/Users/someone/project');
      assert.equal(
        refuses(url, root, PUBLIC_DIR),
        true,
        `${url} (root ${root})`,
      );
    }
    // /@fs/ addresses inside the root (REFUSED holds ones outside it).
    assert.equal(refuses(`/@fs${root}/.env?raw`, root), true);
    assert.equal(refuses(`/@fs${root}/src/.envrc`, root), true);
  }
});

test('the lock lets the paths of the app through', () => {
  const refuses = createFsDenyLock();
  for (const root of [REPO_ROOT, '/tmp/elsewhere']) {
    for (const target of PASSED) {
      const url = withRoot(target, root);
      assert.equal(
        refuses(url, root, PUBLIC_DIR),
        false,
        `${url} (root ${root})`,
      );
    }
    assert.equal(refuses(undefined, root), false);
    // An absolute-form target's authority is a host, not a folder.
    assert.equal(refuses('http://environment/src/main.js', root), false);
    assert.equal(refuses('http://x.pem:4173/', root), false);
  }
  // A project that lives in a folder of a denied name: its own /@fs/
  // addresses load, while the same name below it or outside it is refused.
  const nested = '/Users/someone/environment/.envs/project';
  assert.equal(refuses(`/@fs${nested}/src/main.js`, nested), false);
  assert.equal(refuses(`/@fs${nested}/.env`, nested), true);
  assert.equal(
    refuses('/@fs/Users/someone/environment/.envs/x.js', nested),
    true,
  );
  // A plain name is a file's: a folder of that name outside it loads.
  assert.equal(refuses('/@fs/Users/someone/environment/x.js', nested), false);
  assert.equal(refuses('/@fs/Users/someone/environment', nested), true);
});

test("only this checkout's dist is refused: the built page and every dependency's dist still load", () => {
  const refuses = createFsDenyLock();
  for (const target of [
    '/dist',
    '/dist/index.html',
    '/DIST/assets/x.js?raw',
    '/src/../dist/x',
    '/%64ist/x',
    // Other spellings a disk reads as the same name.
    '/di%EF%AC%86/x',
    '/di%C5%BFt/x',
    `/@fs${REPO_ROOT}/dist/x`,
    `/@fs${REPO_ROOT.toUpperCase()}/DIST/x`,
    `/@id${REPO_ROOT}/dist/x`,
    `${REPO_ROOT}/dist/x`,
    'http://localhost/dist/x',
    'http://localhost:4173/src/..%2fdist/x',
  ])
    assert.equal(refuses(target, REPO_ROOT), true, target);
  for (const target of [
    '/',
    '/index.html',
    '/assets/index-abc.js',
    '/cesium/Cesium.js',
    '/node_modules/vite/dist/client/client.mjs',
    `/@fs${REPO_ROOT}/node_modules/vite/dist/client/client.mjs`,
    `/@fs${REPO_ROOT}/src/main.js`,
    '/src/dist/x.js',
    '/dist-x/y',
  ])
    assert.equal(refuses(target, REPO_ROOT), false, target);
  // Another project's dist is not this checkout's.
  assert.equal(refuses('/dist/index.html', '/tmp/elsewhere'), false);
});

test('a name that begins with a dot is refused as any segment, a plain name or an ending only as the last', () => {
  const refuses = createFsDenyLock();
  for (const target of [
    '/.env/x.js',
    '/src/.env.d/x.js',
    '/.envrc/x',
    '/.git/x',
    '/a/.gev-cache/b',
    '/ENVIRONMENT',
    '/a/Environment?raw',
    '/a/b/x.pem',
    '/a/b/x.CRT?raw',
    '/a/b.crt/',
  ])
    assert.equal(refuses(target, REPO_ROOT), true, target);
  for (const target of [
    '/src/environment/index.js',
    '/node_modules/x/environment/y.js',
    '/ENVIRONMENT/x',
    '/a/b.pem/c.js',
  ])
    assert.equal(refuses(target, REPO_ROOT), false, target);
});

test("the private folders beside the app are refused, while public/jarvis's own files load", () => {
  const refuses = createFsDenyLock();
  const publicDir = PUBLIC_DIR;
  for (const target of [
    '/output',
    '/output/x',
    '/OUTPUT/x?raw',
    '/Output/probe-dummy.txt',
    '/%6Futput/x',
    '/output./x',
    '/output::$INDEX_ALLOCATION/x',
    '/out%E2%80%8Dput/x',
    '/VIDS/x',
    '/vids/x?raw',
    '/VID%C5%BF/x',
    '/JARVIS/README.md',
    '/jarvis/README.md',
    '/Jarvis/lib/app.mjs?raw',
    '/JARVIS/js/main.js',
    '/Jarvis/js/main.js',
    '/jarvi%C5%BF/js/main.js',
    '/jar%E2%80%8Cvis/js/main.js',
    '/jarvis./js/main.js',
    '/jarvis::$INDEX_ALLOCATION/js/main.js',
    '/jarvis/js',
    '/jarvis/js/',
    '/jarvis/js/../../JARVIS/README.md',
    '/jarvis/js/main.js%3Fx',
    `/@fs${REPO_ROOT}/jarvis/js/main.js`,
    `/@fs${REPO_ROOT}/output/x`,
    `${REPO_ROOT}/VIDS/x`,
  ])
    assert.equal(refuses(target, REPO_ROOT, publicDir), true, target);
  for (const target of [
    '/jarvis/js/main.js',
    '/jarvis/js/main.js?v=1',
    '/jarvis/host/index.html',
    '/jarvis/css/talk.css',
    '/jarvis/host/../css/talk.css',
    '/src/output/x.js',
    '/src/jarvis/start.js',
    '/node_modules/x/vids/y.js',
    '/outputs/x',
    '/jarvis-x/y',
  ])
    assert.equal(refuses(target, REPO_ROOT, publicDir), false, target);
  // Without a public folder nothing under /jarvis is the app's own.
  assert.equal(refuses('/jarvis/js/main.js', REPO_ROOT), true);
  assert.equal(refuses('/jarvis/js/main.js', REPO_ROOT, ''), true);
  // Another project's folders of those names are not this checkout's.
  assert.equal(refuses('/output/x', '/tmp/elsewhere', publicDir), false);
});

test('the editor route answers only the own page, a typed address or a tool, and the lock never opens it', () => {
  const plugin = fsDenyLockPlugin();
  let middleware;
  plugin.configureServer({
    config: { root: REPO_ROOT, publicDir: '' },
    middlewares: { use: (fn) => (middleware = fn) },
  });
  /** What the middleware does with one request: 'next' or the status. */
  const answer = (url, headers = {}) => {
    let reached = false;
    let status = null;
    middleware(
      { url, headers: { host: 'localhost:4173', ...headers }, socket: {} },
      { writeHead: (code) => (status = code), end: () => {} },
      () => (reached = true),
    );
    assert.ok(reached !== (status !== null), url);
    return reached ? 'next' : status;
  };
  const editor = '/__open-in-editor?file=src/main.js';
  for (const [url, headers] of [
    // A request marked cross-site, with no Origin.
    [editor, { 'sec-fetch-site': 'cross-site' }],
    [editor, { 'sec-fetch-site': 'same-site' }],
    [editor, { 'sec-fetch-site': 'CROSS-SITE' }],
    [editor, { origin: 'http://localhost:3000' }],
    [editor, { origin: 'null' }],
    [
      editor,
      { origin: 'http://localhost:4173', 'sec-fetch-site': 'cross-site' },
    ],
    // connect reaches the route without case and before a / or a dot.
    ['/__OPEN-IN-EDITOR?file=x', { 'sec-fetch-site': 'cross-site' }],
    ['/__open-in-editor/x?file=x', { 'sec-fetch-site': 'cross-site' }],
    ['/__open-in-editor.x?file=x', { 'sec-fetch-site': 'cross-site' }],
    [
      'http://localhost:4173/__open-in-editor?file=x',
      { 'sec-fetch-site': 'cross-site' },
    ],
  ])
    assert.equal(
      answer(url, headers),
      403,
      `${url} ${JSON.stringify(headers)}`,
    );
  for (const [url, headers] of [
    // The app's own page (Vite's error overlay), a typed address, a tool.
    [
      editor,
      { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:4173' },
    ],
    [editor, { 'sec-fetch-site': 'same-origin' }],
    [editor, { 'sec-fetch-site': 'none' }],
    [editor, {}],
    // Other addresses are not the editor route's.
    ['/src/main.js', { 'sec-fetch-site': 'cross-site' }],
    ['/__open-in-editorx?file=x', { 'sec-fetch-site': 'cross-site' }],
  ])
    assert.equal(
      answer(url, headers),
      'next',
      `${url} ${JSON.stringify(headers)}`,
    );
});

test('the lock runs right after the Host check, on the dev and preview servers', () => {
  const plugins = createBrowserViteConfig().plugins;
  assert.deepEqual(
    plugins.slice(0, 3).map((plugin) => [plugin.name, plugin.enforce]),
    [
      ['api-response-headers', 'pre'],
      ['host-check', 'pre'],
      ['fs-deny-lock', 'pre'],
    ],
  );
  assert.equal(typeof plugins[2].configureServer, 'function');
  assert.equal(typeof plugins[2].configurePreviewServer, 'function');
});

/** A raw request: the target goes out exactly as written. */
function rawRequest(port, target, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: target,
        headers: { host: `localhost:${port}`, ...headers },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        // The headers ride along unenumerated, so a deepEqual of the answer
        // still compares only its status and body.
        res.on('end', () =>
          resolve(
            Object.defineProperty({ status: res.statusCode, body }, 'headers', {
              value: res.headers,
            }),
          ),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** The Host check and the lock from the app's config, and nothing else. */
const lockPlugins = (config) =>
  config.plugins.filter((plugin) =>
    ['host-check', 'fs-deny-lock'].includes(plugin?.name),
  );

test('on real dev and preview servers the lock answers 403 ahead of Vite, and the page still loads', async (t) => {
  const root = await makeFixtureRoot('gev-fs-deny-lock-');
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'));
  await writeFile(
    path.join(root, 'index.html'),
    '<!doctype html><title>Fixture</title><script type="module" src="/src/main.js"></script>',
  );
  for (const name of ['main.js', 'environment.js', 'envelope.js'])
    await writeFile(
      path.join(root, 'src', name),
      `export const fixture = ${JSON.stringify(name)};\n`,
    );
  const config = createBrowserViteConfig();
  const base = {
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
    plugins: lockPlugins(config),
  };
  await build(base);
  const assets = await readdir(path.join(root, 'dist', 'assets'));
  const script = `/assets/${assets.find((name) => name.endsWith('.js'))}`;
  for (const isPreview of [false, true]) {
    const server = await (isPreview ? preview : createServer)({
      ...base,
      optimizeDeps: { noDiscovery: true, include: [] },
      server: {
        host: '127.0.0.1',
        port: 0,
        hmr: false,
        watch: null,
        fs: config.server.fs,
      },
      preview: { host: '127.0.0.1', port: 0 },
    });
    if (!isPreview) await server.listen();
    const { port } = server.httpServer.address();
    const mode = isPreview ? 'preview' : 'dev';
    try {
      for (const target of REFUSED) {
        const url = withRoot(target, root);
        const res = await rawRequest(port, url);
        // Node's own parser answers this one before any middleware runs.
        const expected =
          target === 'http:/.env'
            ? { status: 400, body: '' }
            : { status: 403, body: REFUSAL };
        assert.deepEqual(res, expected, `${mode} ${url}`);
      }
      for (const method of ['HEAD', 'OPTIONS', 'POST'])
        assert.equal(
          (await rawRequest(port, '/.env?raw', { method })).status,
          403,
          `${mode} ${method}`,
        );
      // A Host the server does not allow is still refused first.
      assert.deepEqual(
        await rawRequest(port, '/.env?raw', {
          headers: { host: 'elsewhere.example' },
        }),
        { status: 403, body: HOST_REFUSAL },
        mode,
      );
      for (const target of PASSED) {
        const url = withRoot(target, root);
        const res = await rawRequest(port, url);
        assert.notEqual(res.status, 403, `${mode} ${url}`);
        assert.notEqual(res.body, REFUSAL, `${mode} ${url}`);
      }
      const loaded = isPreview
        ? ['/', '/index.html', script]
        : ['/', '/index.html', '/src/main.js', '/src/environment.js'];
      for (const target of [...loaded, ...(isPreview ? [] : ['/@vite/client'])])
        assert.equal(
          (await rawRequest(port, target)).status,
          200,
          `${mode} ${target}`,
        );
    } finally {
      await server.close();
    }
  }
});

test("a dev server at this checkout's root refuses its dist and private folders, serves public/jarvis and Vite's client, and answers no other origin", async (t) => {
  const config = createBrowserViteConfig();
  const server = await createServer({
    root: REPO_ROOT,
    configFile: false,
    envFile: false,
    publicDir: path.join(REPO_ROOT, 'public'),
    logLevel: 'silent',
    plugins: lockPlugins(config),
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: '127.0.0.1',
      port: 0,
      hmr: false,
      watch: null,
      fs: config.server.fs,
      cors: config.server.cors,
    },
  });
  await server.listen();
  t.after(() => server.close());
  const { port } = server.httpServer.address();
  for (const target of [
    '/dist/index.html',
    '/DIST/index.html?raw',
    `/@fs${REPO_ROOT}/dist/index.html?raw`,
    '/output/x.txt',
    '/VIDS/x.txt?raw',
    '/JARVIS/README.md',
    '/jarvis/README.md',
    '/Jarvis/lib/app.mjs?raw',
  ])
    assert.deepEqual(
      await rawRequest(port, target),
      { status: 403, body: REFUSAL },
      target,
    );
  for (const target of [
    '/@vite/client',
    '/node_modules/vite/dist/client/client.mjs',
    '/node_modules/vite/dist/client/env.mjs',
    '/jarvis/js/main.js',
    '/jarvis/host/index.html',
    '/jarvis/css/talk.css',
  ])
    assert.equal((await rawRequest(port, target)).status, 200, target);
  // A page on another localhost port gets no CORS answer, nor a preflight.
  const origin = 'http://localhost:3000';
  for (const [method, headers] of [
    ['GET', { origin }],
    ['OPTIONS', { origin, 'access-control-request-method': 'GET' }],
  ]) {
    const res = await rawRequest(port, '/@vite/client', { method, headers });
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    if (method === 'GET') assert.equal(res.status, 200);
  }
});
