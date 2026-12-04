// Saving one of the app's own small files (intro-settings.json,
// window-state.json, config.json, usb-grants.json, diagnostics.txt) so that
// it is either replaced whole or left as it was. The text goes into a new
// file beside the target, which is flushed to the disk and then renamed over
// the target: a full disk, a file size limit or a crash in the middle never
// leaves an empty or half-written file behind.
import { randomBytes } from 'node:crypto';
import nodeFs from 'node:fs';
import path from 'node:path';

/** The file a link in place of `file` points to, or `file` itself. */
function placeOf(fs, file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) return fs.realpathSync(file);
  } catch {
    // missing, or a link to nothing: the place itself is written
  }
  return file;
}

/**
 * Writes `text` to `file` through a temp file in the same folder: made new
 * (the exclusive flag, a random suffix), written, flushed to the disk, then
 * renamed over the target. A link in place of the file is written through,
 * as a plain write would. On any error the temp file is removed, the file
 * keeps its old content, one line `write-error <name> <code>` is logged and
 * the answer is false. It never throws.
 * @param {string} file
 * @param {string} text
 * @param {{ fs?: typeof nodeFs, log?: (line: string) => void, suffix?: () => string }} [options]
 * @returns {boolean}
 */
export function writeTextFile(
  file,
  text,
  {
    fs = nodeFs,
    log = () => {},
    suffix = () => randomBytes(6).toString('hex'),
  } = {},
) {
  let temp = null;
  let fd = null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const target = placeOf(fs, file);
    const name = path.join(
      path.dirname(target),
      `.${path.basename(target)}.${suffix()}.tmp`,
    );
    // Only a temp file this call made is ever removed: a name that is taken
    // fails here, before `temp` is set.
    fd = fs.openSync(name, 'wx');
    temp = name;
    const bytes = Buffer.from(String(text), 'utf8');
    let written = 0;
    while (written < bytes.length) {
      const count = fs.writeSync(fd, bytes, written, bytes.length - written);
      if (!(count > 0)) {
        throw Object.assign(new Error('nothing was written'), { code: 'EIO' });
      }
      written += count;
    }
    fs.fsyncSync(fd);
    const open = fd;
    fd = null;
    fs.closeSync(open);
    fs.renameSync(temp, target);
    temp = null;
    return true;
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed or gone
      }
    }
    if (temp !== null) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // best effort; the old file is whole either way
      }
    }
    log(`write-error ${path.basename(file)} ${error?.code ?? error}`);
    return false;
  }
}
