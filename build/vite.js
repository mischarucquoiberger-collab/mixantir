import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cesium from 'vite-plugin-cesium';
import vue from '@vitejs/plugin-vue';
import { VUE_PLUGIN_OPTIONS } from './vueOptions.js';
import { DEFAULT_ALLOWED_HOSTS, hostCheckPlugin } from './allowedHosts.js';
import { embedFramingPlugin } from './embed-framing.js';
import { panelBuildPlugin } from './panel.js';

/**
 * The repository root (this file lives at `<root>/build/vite.js`), as a
 * forward-slash path for glob matching. Vite's `fs.deny` patterns are
 * matched against the full absolute file path, and a bare `**\/dist/**`
 * matches a `dist` directory at *any* depth — including dependencies that
 * ship their own, such as `node_modules/vite/dist/client/client.mjs` (the
 * dev client itself). Anchoring to this repository's root denies only the
 * project's own build output.
 */
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
  .replace(/\\/g, '/')
  .replace(/\/$/, '');

export function escapeFsDenyPath(path) {
  return path.replace(/[()[\]{}*?!+@|]/g, '\\$&');
}

const REPO_ROOT_GLOB = escapeFsDenyPath(REPO_ROOT);

/**
 * Every file and folder the dev server never serves, as Vite's `fs.deny`
 * globs: Vite's own four defaults first (setting the list replaces them),
 * then this project's. fsDenyLockPlugin refuses the same names itself, made
 * from this one list.
 */
export const FS_DENY = Object.freeze([
  '.env',
  '.env.*',
  '*.{crt,pem}',
  '**/.git/**',
  // Every other name that begins with .env, such as direnv's .envrc, which
  // holds keys as often as .env does.
  '.env*',
  '**/ENVIRONMENT',
  '**/.gev-logs/**',
  '**/.gev-cache/**',
  // Root-anchored: a bare '**/dist/**' would also deny every
  // dependency's own dist/ (e.g. node_modules/vite/dist/client),
  // breaking /@vite/client and other dev-client assets.
  `${REPO_ROOT_GLOB}/dist/**`,
  // Private folders that can lie beside the app in a checkout: local
  // working papers (output/, which .gitignore names), a separate project
  // (JARVIS/) and films (VIDS/). Anchored like dist, so a nested folder of
  // the same name still loads. The app's own /jarvis/ files come from
  // public/jarvis/, which Vite serves without this list; the lock lets
  // through exactly the addresses public/ holds (createFsDenyLock).
  `${REPO_ROOT_GLOB}/output/**`,
  `${REPO_ROOT_GLOB}/JARVIS/**`,
  `${REPO_ROOT_GLOB}/VIDS/**`,
]);

/**
 * Browser-safe form of the optional Photon endpoint build input. Only https
 * is accepted: the page's connect-src allows no plain-http origin, so an
 * http endpoint would only fail later, silently, in the browser.
 */
function photonEndpointSetting(value) {
  if (value === undefined) return undefined;
  const text = String(value ?? '').trim();
  if (!text || ['off', 'none', 'disabled'].includes(text.toLowerCase()))
    return null;
  try {
    const url = new URL(text);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Content-Security-Policy for every document the dev/preview server serves.
 * No inline script is permitted, and the only foreign script origins are the
 * three that the Bhote Koshi event's embedded media needs (YouTube, Facebook
 * and X), which frame-src matches for their players and posts. 'unsafe-eval' is
 * required: Knockout (bundled inside @cesium/widgets) resolves the global
 * object with `(0, eval)("this")` at module load, and without it the Cesium
 * widget never initializes (verified in headless Chrome). It also covers
 * Cesium's WASM decoders. `blob:` is required in the built app: Cesium's
 * bundled workers bootstrap through `importScripts(blob:...)`, which a worker
 * checks against script-src (the dev server loads them by URL instead).
 * Widen any other directive only for a real violation.
 */
export const BROWSER_CSP = [
  "default-src 'self'",
  // The Bhote Koshi event's embedded media: the YouTube player API, the
  // Facebook video SDK and X's post widget (src/data/bhoteKoshiEmbeddedMedia.js);
  // and the Maps JavaScript API that Street Level's Google Street View runs on.
  "script-src 'self' 'unsafe-eval' blob: https://www.youtube.com https://connect.facebook.net https://platform.twitter.com https://maps.googleapis.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' blob: data: https: wss: ws:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  // The same media's players and posts, which load in frames.
  "frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com https://www.facebook.com https://platform.twitter.com",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Response headers shared by the dev and preview servers. */
export const BROWSER_HEADERS = Object.freeze({
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': BROWSER_CSP,
  // Responses are only ever used as the type the server declares.
  'X-Content-Type-Options': 'nosniff',
});

/**
 * Content-Security-Policy for every `/api` response. API routes return data,
 * never a document, so a response opened directly in a tab gets no origin and
 * can load nothing.
 */
export const API_CSP = "default-src 'none'; sandbox";

/** Response headers every `/api` response carries. */
export const API_HEADERS = Object.freeze({
  'Content-Security-Policy': API_CSP,
  'X-Content-Type-Options': 'nosniff',
});

/**
 * Whether a request reaches an `/api` mount, by the router's own rule: the
 * prefix compared without case and followed by the end, `/` or `.`. The router
 * reads an absolute-form target's path without resolving dot segments, so the
 * path is taken here the same way (scheme and authority dropped, backslashes as
 * slashes), alongside the raw and the fully parsed path; any match counts.
 */
function isApiPath(url) {
  return reachesMount(url, '/api');
}

/**
 * Whether a request reaches a middleware mounted at `mount` (letters, digits,
 * `-` and `_` after its slash), read the way isApiPath describes.
 */
function reachesMount(url, mount) {
  const raw = String(url || '/');
  const target = raw
    .trim()
    .split(/[?#]/, 1)[0]
    .replace(/\\/g, '/')
    .replace(/^[a-z][a-z0-9+.-]*:(?:\/\/[^/]*)?/i, '');
  let parsed = '';
  try {
    parsed = new URL(raw, 'http://localhost').pathname;
  } catch {
    /* the unparsed paths still decide */
  }
  const mounted = new RegExp(`^${mount}(?:$|[/.])`, 'i');
  return [raw.split(/[?#]/, 1)[0], target, parsed].some((path) =>
    mounted.test(path),
  );
}

/**
 * Vite plugin that sets API_HEADERS on every API response before any other
 * middleware runs, so success, error, partial, refused and unknown-route
 * answers all carry them. Vite's `server.headers` and `preview.headers` only
 * reach the documents and assets Vite serves itself. A route may still add
 * headers; a route's own Content-Security-Policy is sent as an additional
 * policy, which can only restrict further, never replace this one.
 */
export function apiResponseHeadersPlugin() {
  const install = (server) => {
    server.middlewares.use((req, res, next) => {
      if (!isApiPath(req.url)) return next();
      for (const [name, value] of Object.entries(API_HEADERS))
        res.setHeader(name, value);
      const setHeader = res.setHeader.bind(res);
      res.setHeader = (name, value) =>
        String(name).toLowerCase() === 'content-security-policy' &&
        String(value) !== API_CSP
          ? setHeader(name, `${API_CSP}, ${value}`)
          : setHeader(name, value);
      next();
    });
  };
  return {
    name: 'api-response-headers',
    enforce: 'pre',
    configureServer: install,
    configurePreviewServer: install,
  };
}

// Code points that some disks leave out of a name (the list git's protectHFS
// uses).
const HFS_IGNORED = /[\u200C-\u200F\u202A-\u202E\u206A-\u206F\uFEFF]/g;

/**
 * A path segment as a case-insensitive disk compares names: the code points
 * of HFS_IGNORED dropped, NFC, then folded to lower, upper and lower case
 * again.
 */
function foldName(name) {
  return name
    .replace(HFS_IGNORED, '')
    .normalize('NFC')
    .toLowerCase()
    .toUpperCase()
    .toLowerCase();
}

/** A name without its trailing dots and spaces. */
function trimName(name) {
  return name.replace(/[. ]+$/, '');
}

/**
 * The names a disk can read a folded segment as: the segment, without its
 * trailing dots and spaces, and cut at its first colon, each also trimmed.
 */
function nameForms(segment) {
  const cut = segment.split(':', 1)[0];
  return new Set([segment, trimName(segment), cut, trimName(cut)]);
}

/** The segments of a slash path as written, with `.` and `..` resolved. */
function rawSegments(path) {
  const segments = [];
  for (const part of path.split('/')) {
    if (part === '..') segments.pop();
    else if (part && part !== '.') segments.push(part);
  }
  return segments;
}

/** The folded segments of a slash path, with `.` and `..` resolved. */
function pathSegments(path) {
  return rawSegments(path).map(foldName);
}

/**
 * Whether a folder holds a file at these segments, every name spelled exactly
 * as on the disk (a case-insensitive disk would also open other spellings).
 */
function holdsFile(folder, segments) {
  if (!folder || !segments.length) return false;
  let current = folder;
  for (const [index, name] of segments.entries()) {
    let entry;
    try {
      entry = readdirSync(current, { withFileTypes: true }).find(
        (dirent) => dirent.name === name,
      );
    } catch {
      return false;
    }
    if (!entry) return false;
    if (index === segments.length - 1) return entry.isFile();
    if (!entry.isDirectory()) return false;
    current = path.join(current, name);
  }
  return false;
}

/** Whether a path's segments begin with the given ones. */
function startsWith(segments, prefix, same = (a, b) => a === b) {
  return (
    prefix.length <= segments.length &&
    prefix.every((name, index) => same(segments[index], name))
  );
}

// A literal name holds no slash, backslash or glob character.
const DENY_NAME = String.raw`[^/\\()[\]{}*?!+@|]+`;
// `name`, `**/name` or `**/name/**`: that file or folder anywhere.
const DENY_NAME_RULE = new RegExp(
  String.raw`^(?:(${DENY_NAME})|\*\*/(${DENY_NAME})(?:/\*\*)?)$`,
);
// `prefix*`: every name that begins with the prefix.
const DENY_PREFIX_RULE = new RegExp(String.raw`^(${DENY_NAME})\*$`);
// `*.{a,b}`: every name that ends in one of the extensions.
const DENY_SUFFIX_RULE = /^\*\.\{([a-z0-9]+(?:,[a-z0-9]+)+)\}$/i;
// `/an/absolute/folder/**` (glob characters escaped as escapeFsDenyPath
// does): that one folder.
const DENY_FOLDER_RULE =
  /^((?:[a-z]:)?\/(?:\\[()[\]{}*?!+@|]|[^\\()[\]{}*?!+@|])+)\/\*\*$/i;

/**
 * The rule fsDenyLockPlugin applies for one `fs.deny` entry: `{ name, last }`,
 * a test for one folded path segment and whether it holds only for the last
 * segment, or `{ folder }`, the folded segments of an absolute folder. null
 * for an entry of any other shape. A name that begins with a dot, or that the
 * entry names as a folder (`**\/name/**`), is private as a file and as a
 * folder, so it holds for any segment. A plain name (`**\/ENVIRONMENT`) or an
 * ending (`*.{crt,pem}`) names a file, as Vite reads it, so it holds only for
 * the last segment: a dependency's folder named environment still loads.
 * @param {string} pattern
 */
export function fsDenyRule(pattern) {
  const text = String(pattern);
  let match = DENY_NAME_RULE.exec(text);
  if (match) {
    const name = foldName(match[1] ?? match[2]);
    return {
      name: (segment) => segment === name,
      last: !name.startsWith('.') && !text.endsWith('/**'),
    };
  }
  if ((match = DENY_PREFIX_RULE.exec(text))) {
    const prefix = foldName(match[1]);
    return {
      name: (segment) => segment.startsWith(prefix),
      last: !prefix.startsWith('.'),
    };
  }
  if ((match = DENY_SUFFIX_RULE.exec(text))) {
    const endings = match[1]
      .split(',')
      .map((extension) => foldName(`.${extension}`));
    return {
      name: (segment) => endings.some((ending) => segment.endsWith(ending)),
      last: true,
    };
  }
  if ((match = DENY_FOLDER_RULE.exec(text)))
    return {
      folder: pathSegments(match[1].replace(/\\([()[\]{}*?!+@|])/g, '$1')),
    };
  return null;
}

/**
 * The paths a request target can be read as, its query and fragment cut off.
 * An absolute-form target's path follows its authority; a target that only
 * begins like a scheme (`C:/` or `http:/`) is read both with and without it.
 */
function requestTargetPaths(url) {
  const target = String(url || '/').split(/[?#]/, 1)[0];
  const scheme = /^[a-z][a-z0-9+.-]*:([/\\]{2}[^/\\]*)?/i.exec(target);
  if (!scheme) return [target];
  const path = target.slice(scheme[0].length);
  return scheme[1] ? [path] : [target, path];
}

/**
 * A path percent-decoded until it no longer changes, backslashes read as
 * slashes after every round. null when it cannot be decoded, needs more
 * rounds than any real address does, or holds a NUL, which names no file.
 */
function decodedRequestPath(path) {
  let current = path;
  for (let round = 0; round <= 8; round++) {
    let next;
    try {
      next = decodeURIComponent(current).replace(/\\/g, '/');
    } catch {
      return null;
    }
    if (next === current) return next.includes('\0') ? null : next;
    current = next;
  }
  return null;
}

/**
 * Compile a deny list into `(url, root, publicDir) => boolean`, true for a
 * request target whose path names a file or folder of the list. Each segment
 * is compared in every form nameForms gives. A name rule matches any segment
 * of the path, or only the last one (fsDenyRule says which). A folder rule
 * matches the path read as an absolute path, after `/@fs/` or `/@id/`, and
 * read from the server's root, except when the public folder holds a file at
 * exactly that path: Vite serves such an address from the public folder, so
 * `/jarvis/js/main.js` (public/jarvis/) loads while `/JARVIS/README.md` and
 * `/jarvis/README.md`, which a case-insensitive disk opens in the private
 * JARVIS/ folder, are refused. An `/@fs/` address inside the root is read
 * from the root, so the folders the project itself lives in are never taken
 * for names the request chose. Throws for an entry fsDenyRule does not know,
 * so a list the lock cannot keep never serves.
 * @param {readonly string[]} [deny]
 */
export function createFsDenyLock(deny = FS_DENY) {
  const names = [];
  const folders = [];
  for (const pattern of deny) {
    const rule = fsDenyRule(pattern);
    if (!rule)
      throw new Error(
        `fs-deny-lock does not know the deny entry ${JSON.stringify(pattern)}`,
      );
    if (rule.name) names.push(rule);
    else folders.push(rule.folder);
  }
  const named = (segment, last) =>
    [...nameForms(segment)].some((form) =>
      names.some((rule) => (last || !rule.last) && rule.name(form)),
    );
  const sameFolder = (segment, name) => nameForms(segment).has(name);
  const inFolder = (candidate) =>
    folders.some((folder) => startsWith(candidate, folder, sameFolder));
  const deniedPath = (path, root, publicDir) => {
    const raw = rawSegments(path);
    const segments = raw.map(foldName);
    const fs = segments[0] === '@fs' ? segments.slice(1) : null;
    const chosen =
      fs && startsWith(fs, root) ? fs.slice(root.length) : segments;
    if (chosen.some((segment, i) => named(segment, i === chosen.length - 1)))
      return true;
    if (inFolder(segments)) return true;
    if ((fs || segments[0] === '@id') && inFolder(segments.slice(1)))
      return true;
    return inFolder([...root, ...segments]) && !holdsFile(publicDir, raw);
  };
  return (url, root, publicDir) => {
    const rootSegments = pathSegments(String(root ?? '').replace(/\\/g, '/'));
    for (const target of requestTargetPaths(url)) {
      const decoded = decodedRequestPath(target);
      if (decoded === null) return true;
      // A decoded ? or # is read both as part of a name and as its end.
      for (const path of new Set([decoded, decoded.split(/[?#]/, 1)[0]]))
        if (deniedPath(path, rootSegments, publicDir)) return true;
    }
    return false;
  };
}

/**
 * Whether a request may come from a page on another origin: it carries a
 * `Sec-Fetch-Site` other than `same-origin` or `none` (an `<img>` on a
 * foreign page sends `cross-site` and no Origin), or an `Origin` other than
 * the request's own (`null` included). A request with neither, such as one
 * from a local tool, is not.
 */
function foreignRequest(req) {
  const headers = req.headers ?? {};
  const site = String(headers['sec-fetch-site'] ?? '')
    .trim()
    .toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none') return true;
  if (headers.origin === undefined) return false;
  const scheme = req.socket?.encrypted ? 'https:' : 'http:';
  const own = `${scheme}//${String(headers.host ?? '').toLowerCase()}`;
  return String(headers.origin).trim().toLowerCase() !== own;
}

/**
 * Vite plugin that refuses, ahead of Vite and of every route, each request
 * whose path names a file or folder of the deny list (FS_DENY), whatever
 * query or fragment hangs on it and however the path is spelled: percent-
 * encoded once or more, in another case, with backslashes or dot segments,
 * through `/@fs/` or as an absolute-form target, or in any other spelling a
 * disk reads as the same name. A path that cannot be decoded is refused
 * too. It exists because Vite 6.4.4 returned a denied
 * file such as `.env` once a query was appended (GHSA-8g5g-mxqh-grgj), one
 * of several spellings that have walked around Vite's deny list, so the keys
 * no longer depend on that list alone. The preview server gets it as well:
 * it serves the built page from `dist/` at `/` and `/assets/`, which never
 * name this checkout's `dist/` folder, so only a request that does is
 * refused there. It also lets only the app's own page, a typed address or a
 * local tool use the `/__open-in-editor` route.
 */
export function fsDenyLockPlugin(deny = FS_DENY) {
  const refuses = createFsDenyLock(deny);
  const install = (server) => {
    const { root, publicDir } = server.config;
    server.middlewares.use((req, res, next) => {
      if (reachesMount(req.url, '/__open-in-editor') && foreignRequest(req)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end("Blocked request. This route answers only the app's own page.");
        return;
      }
      if (!refuses(req.url, root, publicDir)) return next();
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Blocked request. This path is never served.');
    });
  };
  return {
    name: 'fs-deny-lock',
    enforce: 'pre',
    configureServer: install,
    configurePreviewServer: install,
  };
}

/**
 * vite-plugin-cesium as it is, except that the built page loads the 3D
 * engine's script (5.7 MB, which the plugin puts at the top of <head>) with
 * `defer`, right after the opening's flags.js: in front, it held the parser
 * and with it the first picture until it had arrived. Deferred, it still
 * runs before the app's module (deferred scripts and modules run in
 * document order once the page is parsed). A page without flags.js, and
 * the dev server (no script tag), are left as they are. SPEC 11.10 point 61.
 * @param {object} plugin the plugin vite-plugin-cesium returns
 */
export function deferCesiumScript(plugin) {
  const original = plugin?.transformIndexHtml;
  if (typeof original !== 'function') return plugin;
  const flags = /<script src="[^"]*\/intro\/flags\.js"><\/script>/;
  return {
    ...plugin,
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        const tags = original.call(this, html, context) ?? [];
        const script = tags.find(
          (tag) =>
            tag.tag === 'script' &&
            /\/cesium\/Cesium\.js$/.test(tag.attrs?.src ?? ''),
        );
        if (!script || !flags.test(html)) return tags;
        return {
          html: html.replace(
            flags,
            (tag) =>
              `${tag}\n  <script defer src="${script.attrs.src}"></script>`,
          ),
          tags: tags.filter((tag) => tag !== script),
        };
      },
    },
  };
}

/** Build browser assets with explicit inputs; never load environment or providers. */
export function createBrowserViteConfig({
  plugins = [],
  publicDir,
  googleApiKey,
  cesiumToken,
  photonUrl,
  mapillaryToken,
  host = 'localhost',
  port = 4173,
  allowedHosts = DEFAULT_ALLOWED_HOSTS,
  command,
} = {}) {
  const photonSetting = photonEndpointSetting(photonUrl);
  return {
    plugins: [
      // First, so every API response, including a Host refusal, carries them.
      apiResponseHeadersPlugin(),
      // Next, so no provider route answers a Host the server does not allow.
      hostCheckPlugin(),
      // Then, so no request whose path names a denied file reaches Vite or a
      // route, whatever its query or spelling.
      fsDenyLockPlugin(),
      deferCesiumScript(cesium()),
      // Application views are Vue single-file components.
      vue(VUE_PLUGIN_OPTIONS),
      ...plugins,
      embedFramingPlugin(),
      panelBuildPlugin(),
    ],
    ...(publicDir === undefined ? {} : { publicDir }),
    // A production build must not clean the dependency cache a running dev
    // server is still serving optimized module URLs from.
    ...(command === 'build' ? { cacheDir: 'node_modules/.vite-build' } : {}),
    optimizeDeps: {
      // First reached through the SDR worker or a dynamic import. Pre-bundle
      // them at startup so first use cannot invalidate already-transformed
      // URLs with Vite's "Outdated Optimize Dep" 504 response.
      include: [
        '@jtarrio/signals/demod/demodulator.js',
        '@jtarrio/signals/demod/modes.js',
        '@jtarrio/webrtlsdr/rtlsdr.js',
        'egm96-universal',
        // Loaded on demand when the first street-level image opens.
        'mapillary-js',
      ],
    },
    server: {
      host: host || 'localhost',
      port: parseInt(port, 10) || 4173,
      // A wildcard bind only chooses interfaces; it never disables Vite's
      // Host-header check. LAN hostnames are added explicitly (see
      // build/allowedHosts.js); IP addresses are always accepted.
      allowedHosts: [...allowedHosts],
      // The same list fsDenyLockPlugin refuses ahead of Vite.
      fs: { deny: [...FS_DENY] },
      // Vite's default answers a page on any localhost port with
      // Access-Control-Allow-Origin, which lets it read every module the
      // server serves; the app's page and the Mac app are same-origin.
      cors: false,
      // These headers protect the document containing Provider Settings and
      // give the whole page a real Content-Security-Policy (BROWSER_CSP).
      // Embed-mode documents are framable instead: embed-framing.js rewrites
      // only the frame-ancestors directive and keeps the rest of the policy.
      headers: BROWSER_HEADERS,
    },
    // The preview server serves the same documents, so it carries the same
    // framing + CSP hardening (one constant, no drift).
    preview: { headers: BROWSER_HEADERS, cors: false },
    define: {
      // vue-i18n holds the locale and catalogs; Core formats the messages
      // (src/ui/i18n.js), so the build drops vue-i18n's message compiler.
      __VUE_I18N_FULL_INSTALL__: 'false',
      __VUE_I18N_LEGACY_API__: 'false',
      __INTLIFY_PROD_DEVTOOLS__: 'false',
      __INTLIFY_DROP_MESSAGE_COMPILER__: 'true',
      'import.meta.env.GOOGLE_MAPS_API_KEY': JSON.stringify(googleApiKey),
      'import.meta.env.CESIUM_ION_TOKEN': JSON.stringify(cesiumToken),
      // Only expose a validated URL or the explicit disabled sentinel.
      ...(photonSetting === undefined
        ? {}
        : {
            'import.meta.env.PHOTON_URL': JSON.stringify(photonSetting),
          }),
      // Mapillary client tokens are public by design (see SECURITY.md).
      'import.meta.env.MAPILLARY_CLIENT_TOKEN': JSON.stringify(
        mapillaryToken ?? '',
      ),
    },
    build: {
      chunkSizeWarningLimit: 1500,
      // The places pack's tiles stay files, read only when a lookup touches
      // them; inlined, the small ones would all load with the first lookup.
      assetsInlineLimit: (file) =>
        file.includes('/wikidata_places/') ? false : undefined,
    },
  };
}
