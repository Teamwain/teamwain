// Small JSON state files of the Dispatcher (T2l3, new in the port; upstream used existsSync / writeFileSync on a path built from the ledger path).
// Same rules as the ledger (dispatch-ledger.mjs): every open goes through ONE descriptor with O_NOFOLLOW (a symlink planted at the path is an error, never followed),
// the write is atomic (tmp + fsync + rename). The path comes from the caller (`metricsFile` in ledger-path.mjs), never from a constant.
import { closeSync, constants as fsConst, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

const NOFOLLOW = fsConst.O_NOFOLLOW ?? 0;

/** Parsed JSON of the file; `null` = no such file or not valid JSON. A symlink at the path throws (never followed). */
export function readJsonSafe(file) {
  let fd;
  try { fd = openSync(file, fsConst.O_RDONLY | NOFOLLOW); } catch (err) { if (err?.code === 'ENOENT') return null; throw err; }
  try { return JSON.parse(readFileSync(fd, 'utf8')); } catch (err) { if (err instanceof SyntaxError) return null; throw err; } finally { closeSync(fd); }
}

/** Atomic write (tmp + fsync + rename, mode 0640, O_NOFOLLOW on the tmp file). */
export function writeJsonAtomic(file, obj) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, fsConst.O_WRONLY | fsConst.O_CREAT | fsConst.O_TRUNC | NOFOLLOW, 0o640);
  try {
    writeSync(fd, JSON.stringify(obj));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}
