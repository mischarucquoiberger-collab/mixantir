// The rule for secret-like names (D27). No imports: the server child imports
// this file, and the main process loads it by its real path (D2, T03).

const EXACT = new Set(['key', 'sig', 'auth']);
const HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
]);
const ENDINGS = [
  'apikey',
  'token',
  'secret',
  'certificate',
  'password',
  'passwd',
  'accesscode',
  'signature',
  'client_id',
  'clientid',
];
// Endings that count only as a whole part of the name: no letter stands
// before them (MAP_KEY and MYCAM_PASS are secret; monkey, SHOW_COMPASS and
// MONKEYS are not).
const WHOLE_ENDINGS = ['key', 'keys', 'pass', 'credential', 'credentials'];

/**
 * Whether a variable, parameter or header name looks like it carries a
 * secret, ignoring case.
 * @param {string} name
 * @returns {boolean}
 */
export function isSecretName(name) {
  if (typeof name !== 'string' || name === '') return false;
  const lower = name.toLowerCase();
  if (EXACT.has(lower) || HEADERS.has(lower)) return true;
  for (const ending of WHOLE_ENDINGS) {
    if (!lower.endsWith(ending)) continue;
    const before = lower.charAt(lower.length - ending.length - 1);
    if (before === '' || !/[a-z]/.test(before)) return true;
  }
  return ENDINGS.some((ending) => lower.endsWith(ending));
}
