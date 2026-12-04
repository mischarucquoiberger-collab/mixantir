// Exact-value masking of everything the server child prints (D27). The child
// reads its own environment at write time, after the project has loaded
// `.env` and after any key saved in Provider Settings, so the main process
// never receives a key value.
import { StringDecoder } from 'node:string_decoder';
import { inspect } from 'node:util';
import { isSecretName } from './secretNames.mjs';

const WITHHELD = '[desktop-server] one line withheld (mask error)\n';

/**
 * The trimmed values of every secret-like variable that are at least
 * `minLength` characters long, longest first, without duplicates.
 * @param {Record<string, string|undefined>} env
 * @param {{ minLength?: number }} [options]
 * @returns {string[]}
 */
export function collectSecretValues(env, { minLength = 8 } = {}) {
  const values = new Set();
  for (const name of Object.keys(env ?? {})) {
    if (!isSecretName(name)) continue;
    const raw = env[name];
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (value.length >= minLength) values.add(value);
  }
  return [...values].sort(
    (a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0),
  );
}

/**
 * Replaces every occurrence of each value with `***`.
 * @param {string} text
 * @param {string[]} values longest first
 * @returns {string}
 */
export function maskValues(text, values) {
  let out = String(text);
  for (const value of values) {
    if (value) out = out.split(value).join('***');
  }
  return out;
}

// How far maskErrorInPlace walks: four levels below the error, and at most
// this many objects and fields in all, so a huge or endless structure costs
// little. What it does not reach is caught by withheldErrorText.
const WALK_DEPTH = 4;
const WALK_OBJECTS = 200;
const WALK_FIELDS = 5000;
// After a thrown value is printed, the process ends even if the output never
// drains.
const EXIT_LIMIT_MS = 1000;

/** Whether the walk goes into `value`: an error, an array or a plain object. */
function walkable(value) {
  if (value === null || typeof value !== 'object') return false;
  if (value instanceof Error || Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Masks an error in place, so that what Node prints for an uncaught error or
 * an unhandled rejection carries no current secret value: its message, stack
 * and other string fields, and the same in its cause, its inner errors
 * (`errors` of an AggregateError) and the plain objects and arrays it holds,
 * down to four levels. Each object is visited once, so a circle ends. A
 * field that cannot be read or changed is left as it is. It never throws.
 * @param {unknown} error
 * @param {(text: string) => string} mask
 */
export function maskErrorInPlace(error, mask) {
  if (error === null || typeof error !== 'object') return;
  const seen = new Set();
  let fields = 0;
  const visit = (value, depth) => {
    if (seen.has(value) || seen.size >= WALK_OBJECTS) return;
    seen.add(value);
    let names;
    try {
      // An error's cause and errors are own fields that are not enumerable.
      names =
        value instanceof Error
          ? new Set(['stack', 'message', ...Object.getOwnPropertyNames(value)])
          : Object.keys(value);
    } catch {
      return;
    }
    for (const name of names) {
      if (fields >= WALK_FIELDS) return;
      fields += 1;
      try {
        const field = value[name];
        if (typeof field === 'string') {
          const masked = mask(field);
          if (masked !== field) value[name] = masked;
        } else if (depth < WALK_DEPTH && walkable(field)) {
          visit(field, depth + 1);
        }
      } catch {
        // a getter that throws, a read-only or odd field: leave it
      }
    }
  };
  try {
    visit(error, 0);
  } catch {
    // never let the mask change how the error ends the process
  }
}

/**
 * The text Node would print for an uncaught `error`, masked, when it still
 * holds a current secret value after maskErrorInPlace (a thrown string or
 * number, a frozen object, a value deeper than the walk); null when the text
 * holds none and Node may print the error itself. Node prints an object as
 * `inspect` does with these options, and any other value as text.
 * @param {unknown} error
 * @param {(text: string) => string} mask
 * @returns {string|null}
 */
export function withheldErrorText(error, mask) {
  let shown;
  try {
    shown =
      error !== null &&
      (typeof error === 'object' || typeof error === 'function')
        ? inspect(error, {
            colors: false,
            customInspect: false,
            depth: Math.max(inspect.defaultOptions.depth ?? 2, 5),
          })
        : String(error);
  } catch {
    return '(an uncaught error that cannot be shown)';
  }
  let masked;
  try {
    masked = mask(shown);
  } catch {
    return '(an uncaught error withheld: mask error)';
  }
  return masked === shown ? null : masked;
}

/**
 * Masks every uncaught error and unhandled rejection before Node prints it
 * (D27). The error is masked in place; Node then prints it and ends the
 * process with code 1, as without the watch. When what Node would print
 * still holds a value, a one-time handler takes Node's place: it prints
 * `Uncaught <the masked text>` through the masked stderr, sets the exit code
 * to 1 and ends the process once the output has left it (or after a second).
 * An error that another handler or a capture callback owns is left to it.
 * @param {{ mask: (text: string) => string, proc?: NodeJS.Process }} options
 * @returns {() => void} removes the watch
 */
export function maskUncaughtErrors({ mask, proc = process }) {
  const monitor = (error) => {
    maskErrorInPlace(error, mask);
    try {
      if (proc.listenerCount('uncaughtException') > 0) return;
      if (proc.hasUncaughtExceptionCaptureCallback?.()) return;
      const text = withheldErrorText(error, mask);
      if (text === null) return;
      // Node emits 'uncaughtException' right after this monitor; with a
      // handler there it prints nothing itself and does not exit.
      proc.once('uncaughtException', () => {
        proc.exitCode = 1;
        setTimeout(() => proc.exit(1), EXIT_LIMIT_MS);
        let pending = 2;
        const done = () => {
          pending -= 1;
          if (pending === 0) proc.exit(1);
        };
        try {
          proc.stderr.write(`Uncaught ${text}\n`, done);
        } catch {
          done();
        }
        try {
          proc.stdout.write('', done);
        } catch {
          done();
        }
      });
    } catch {
      // Node prints the error itself, masked in place as far as it could be
    }
  };
  proc.on('uncaughtExceptionMonitor', monitor);
  return () => proc.off('uncaughtExceptionMonitor', monitor);
}

/**
 * Wraps `write` on each stream so that no current secret value leaves the
 * process. The list of values is rebuilt when it is older than `refreshMs`.
 * @param {{ streams?: Array<{ write: Function }>, env?: object, refreshMs?: number }} [options]
 * @returns {{ mask(text: string): string, uninstall(): void }}
 */
export function installOutputMask({
  streams = [process.stdout, process.stderr],
  env = process.env,
  refreshMs = 1000,
} = {}) {
  let values = null;
  let builtAt = 0;
  const current = () => {
    const now = Date.now();
    if (values === null || now - builtAt >= refreshMs) {
      values = collectSecretValues(env);
      builtAt = now;
    }
    return values;
  };
  const mask = (text) => maskValues(text, current());

  const restores = [];
  for (const stream of streams) {
    if (!stream || typeof stream.write !== 'function') continue;
    const hadOwn = Object.hasOwn(stream, 'write');
    const ownWrite = hadOwn ? stream.write : undefined;
    const original = stream.write;
    const decoder = new StringDecoder('utf8');
    const wrapper = function maskedWrite(chunk, ...rest) {
      let text;
      try {
        if (typeof chunk === 'string') {
          const encoding = typeof rest[0] === 'string' ? rest[0] : null;
          if (
            encoding &&
            !/^utf-?8$/i.test(encoding) &&
            Buffer.isEncoding(encoding)
          ) {
            text = Buffer.from(chunk, encoding).toString('utf8');
            rest[0] = 'utf8';
          } else {
            text = chunk;
          }
        } else {
          if (chunk instanceof Uint8Array) {
            text = decoder.write(
              Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength),
            );
          } else {
            text = String(chunk);
          }
          // The bytes were decoded as UTF-8; an encoding argument given for
          // them (Node ignores it for a Buffer) must not re-encode the text.
          if (typeof rest[0] === 'string') rest[0] = 'utf8';
        }
        text = mask(text);
      } catch {
        return original.call(
          stream,
          WITHHELD,
          ...rest.filter((arg) => typeof arg === 'function'),
        );
      }
      return original.call(stream, text, ...rest);
    };
    stream.write = wrapper;
    restores.push(() => {
      if (stream.write !== wrapper) return;
      if (hadOwn) stream.write = ownWrite;
      else delete stream.write;
    });
  }

  return {
    mask,
    uninstall() {
      while (restores.length > 0) restores.pop()();
    },
  };
}
