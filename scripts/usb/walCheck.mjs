/**
 * Guards the stick's database at launch, before the server opens it.
 *
 * On 27 Nov 2026 the laptop went into Modern Standby with Studio running.
 * About 66 frames of the write-ahead log (studio.db-wal) never reached the
 * stick, but the app carried on and appended everything afterwards - two
 * sessions and two ticked-off tasks - beyond the hole. Everything looked
 * fine until the next launch: SQLite reads the log only up to the first
 * frame whose checksum doesn't chain, so it silently went back to 12:52
 * and started writing new frames over the stranded ones. A raw copy of the
 * files caught them about five minutes before they were overwritten.
 *
 * Two things here stop that happening quietly again:
 *
 * - `copyAtLaunch` copies studio.db and the files beside it byte for byte into
 *   data/launch-copies/ before anything opens them. It has to be the raw
 *   files: VACUUM INTO (lib/backup.ts) only sees what SQLite can read, which
 *   is exactly what leaves the stranded frames out.
 * - `scanWal` finds committed frames past the point SQLite will read. If
 *   there are any, the launcher refuses to start, so nothing writes over them.
 *
 * Since 4 Dec 2026 Studio no longer writes a log like this (lib/db.ts), so this
 * only matters for one left by an older version.
 *
 * Plain Node with no dependencies: it runs from the stick on both machines.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const HEADER = 32;
const FRAME_HEADER = 24;

/**
 * SQLite's WAL checksum: pairs of 32-bit words, read big-endian when the
 * header's magic is 0x377f0683 and little-endian when it's 0x377f0682.
 */
function checksum(buf, start, end, bigEndian, [s1, s2]) {
  for (let i = start; i < end; i += 8) {
    const a = bigEndian ? buf.readUInt32BE(i) : buf.readUInt32LE(i);
    const b = bigEndian ? buf.readUInt32BE(i + 4) : buf.readUInt32LE(i + 4);
    s1 = (s1 + a + s2) >>> 0;
    s2 = (s2 + b + s1) >>> 0;
  }
  return [s1, s2];
}

/**
 * Reads a WAL file the way SQLite's recovery does, then keeps going.
 *
 * `readable` is how many frames SQLite will use: up to the last commit
 * before the first frame that doesn't chain. `stranded` counts committed
 * transactions after that point that are still intact. A stranded commit
 * has the log's current salt and checksums that chain from the frame before
 * it, so it's real data that was written after a hole.
 *
 * An ordinary crash doesn't trigger it. That leaves at most a half-written
 * last transaction: no commit frame, or one that doesn't chain.
 */
export function scanWal(buf) {
  const empty = { frames: 0, readable: 0, stranded: 0, strandedFrames: 0, breakAt: null };
  if (buf.length < HEADER) return empty;
  const magic = buf.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return empty;
  const bigEndian = magic === 0x377f0683;
  const pageSize = buf.readUInt32BE(8);
  const salt = [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  const frameSize = FRAME_HEADER + pageSize;
  const frames = Math.floor((buf.length - HEADER) / frameSize);

  let sum = checksum(buf, 0, 24, bigEndian, [0, 0]);
  if (sum[0] !== buf.readUInt32BE(24) || sum[1] !== buf.readUInt32BE(28)) return { ...empty, frames };

  // Each frame's stored checksum seeds the next. Checking every frame
  // against its predecessor's *stored* value finds the chains that hold
  // even after a break.
  const off = (i) => HEADER + i * frameSize;
  const salted = (i) => buf.readUInt32BE(off(i) + 8) === salt[0] && buf.readUInt32BE(off(i) + 12) === salt[1];
  const stored = (i) => (i < 0 ? [buf.readUInt32BE(24), buf.readUInt32BE(28)] : [buf.readUInt32BE(off(i) + 16), buf.readUInt32BE(off(i) + 20)]);
  const chains = (i) => {
    let s = checksum(buf, off(i), off(i) + 8, bigEndian, stored(i - 1));
    s = checksum(buf, off(i) + FRAME_HEADER, off(i) + frameSize, bigEndian, s);
    const [k1, k2] = stored(i);
    return s[0] === k1 && s[1] === k2;
  };
  const commits = (i) => buf.readUInt32BE(off(i) + 4) !== 0;

  let readable = 0;
  let breakAt = null;
  for (let i = 0; i < frames; i++) {
    if (!salted(i) || !chains(i)) { breakAt = i; break; }
    if (commits(i)) readable = i + 1;
  }
  if (breakAt === null) return { frames, readable, stranded: 0, strandedFrames: 0, breakAt };

  // Past the break, a frame is intact if it chains from the one before, or
  // if the one after chains from it. The second covers the first frame after
  // the hole, which was seeded from a frame that never landed. A torn last
  // write passes neither test: nothing intact follows it.
  const intact = (i) => salted(i) && (chains(i) || (i + 1 < frames && salted(i + 1) && chains(i + 1)));
  let stranded = 0;
  let strandedFrames = 0;
  let pending = 0;
  for (let i = breakAt; i < frames; i++) {
    if (!intact(i)) { pending = 0; continue; }
    pending++;
    if (commits(i)) { stranded++; strandedFrames += pending; pending = 0; }
  }
  return { frames, readable, stranded, strandedFrames, breakAt };
}

/** How many launch copies to keep. Each one is the database plus its log: a few MB. */
export const KEEP = 10;
export const COPIES = "launch-copies";
/** Copies that hold stranded data. Never rotated away. */
export const KEEP_SUFFIX = "-stranded";

function stamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

/**
 * Copies studio.db and its -wal/-shm into data/launch-copies/<time>/ and
 * drops the oldest beyond KEEP. Copies marked as holding stranded data are
 * kept regardless. Returns the new folder.
 */
export function copyAtLaunch(dataDir, { keep = KEEP, now = new Date(), stranded = false } = {}) {
  const root = join(dataDir, COPIES);
  const dir = join(root, stamp(now) + (stranded ? KEEP_SUFFIX : ""));
  mkdirSync(dir, { recursive: true });
  for (const name of ["studio.db", "studio.db-wal", "studio.db-shm", "studio.db-journal"]) {
    const src = join(dataDir, name);
    if (existsSync(src)) copyFileSync(src, join(dir, name));
  }
  const rotating = readdirSync(root)
    .filter((n) => !n.endsWith(KEEP_SUFFIX) && statSync(join(root, n)).isDirectory())
    .sort();
  for (const old of rotating.slice(0, Math.max(0, rotating.length - keep))) {
    rmSync(join(root, old), { recursive: true, force: true });
  }
  return dir;
}
