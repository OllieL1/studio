/**
 * The launch guard (scripts/usb/walCheck.mjs), against real SQLite logs built
 * in a scratch folder. The incident it guards against (27 Nov 2026) is
 * reproduced by cutting a hole in the middle of a log: everything after the
 * hole is intact and committed, but SQLite stops reading at the hole.
 */
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error - plain .mjs, run from the stick without a build step
import { copyAtLaunch, scanWal, KEEP, KEEP_SUFFIX } from "../scripts/usb/walCheck.mjs";

const scratch = mkdtempSync(join(tmpdir(), "studio-walcheck-test-"));
const FRAME = 4096 + 24;

/**
 * A database in WAL mode with `commits` small transactions sitting in its
 * log, never checkpointed. Returns the log's bytes, copied while the
 * connection is still open (closing would checkpoint and delete it).
 */
function buildWal(commits: number): Buffer {
  const dir = mkdtempSync(join(scratch, "db-"));
  const file = join(dir, "studio.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA page_size = 4096; PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  db.exec("CREATE TABLE Sample (id INTEGER PRIMARY KEY, body TEXT)");
  const insert = db.prepare("INSERT INTO Sample (body) VALUES (?)");
  for (let i = 0; i < commits; i++) insert.run(`sample ${i} `.repeat(50));
  const wal = readFileSync(`${file}-wal`);
  db.close();
  return wal;
}

/** What SQLite itself makes of a log: rows it can see, beside the db it came from. */
function rowsSqliteSees(wal: Buffer, base: string): number {
  const dir = mkdtempSync(join(scratch, "open-"));
  copyFileSync(base, join(dir, "studio.db"));
  writeFileSync(join(dir, "studio.db-wal"), wal);
  const db = new DatabaseSync(join(dir, "studio.db"));
  const n = (db.prepare("SELECT count(*) AS n FROM Sample").get() as { n: number }).n;
  db.close();
  return n;
}

const tests: [string, () => void][] = [];
const test = (n: string, f: () => void) => tests.push([n, f]);

test("a healthy log has nothing stranded", () => {
  const r = scanWal(buildWal(30));
  assert.ok(r.frames > 30);
  assert.equal(r.readable, r.frames);
  assert.equal(r.stranded, 0);
  assert.equal(r.breakAt, null);
});

test("no log, or not a log, is not an alarm", () => {
  assert.equal(scanWal(Buffer.alloc(0)).stranded, 0);
  assert.equal(scanWal(Buffer.from("not a wal file at all, just text padding it out")).stranded, 0);
});

test("a hole mid-log strands the committed changes after it", () => {
  const wal = buildWal(30);
  const holed = Buffer.from(wal);
  // Frames that never reached the stick: leftover bytes where they should be.
  holed.fill(0xab, 32 + 10 * FRAME, 32 + 14 * FRAME);
  const r = scanWal(holed);
  assert.equal(r.breakAt, 10);
  assert.ok(r.readable <= 10);
  assert.ok(r.stranded > 0, JSON.stringify(r));
});

test("SQLite really does skip what the scan calls stranded", () => {
  // The scan is only worth trusting if it agrees with SQLite.
  const dir = mkdtempSync(join(scratch, "agree-"));
  const file = join(dir, "studio.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA page_size = 4096; PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  db.exec("CREATE TABLE Sample (id INTEGER PRIMARY KEY, body TEXT)");
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); // the table itself lives in studio.db
  const base = join(dir, "base.db");
  copyFileSync(file, base);
  const insert = db.prepare("INSERT INTO Sample (body) VALUES (?)");
  for (let i = 0; i < 30; i++) insert.run(`sample ${i}`);
  const wal = readFileSync(`${file}-wal`);
  db.close();

  assert.equal(rowsSqliteSees(wal, base), 30);
  const holed = Buffer.from(wal);
  holed.fill(0xab, 32 + 10 * FRAME, 32 + 11 * FRAME);
  assert.ok(rowsSqliteSees(holed, base) < 30, "SQLite drops rows after the hole");
  assert.ok(scanWal(holed).stranded > 0, "and the scan says so");
});

test("a write torn by a crash isn't an alarm", () => {
  const wal = buildWal(30);
  // The last frame half-written...
  assert.equal(scanWal(wal.subarray(0, wal.length - 2000)).stranded, 0);
  // ...or written with garbage in it.
  const torn = Buffer.from(wal);
  torn.fill(0xab, torn.length - 2000);
  assert.equal(scanWal(torn).stranded, 0);
});

test("frames left from before a checkpoint aren't an alarm", () => {
  // After a checkpoint SQLite rewrites the log from the start with a new
  // salt. The old frames beyond the new ones are leftovers, not data.
  const dir = mkdtempSync(join(scratch, "restart-"));
  const file = join(dir, "studio.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA page_size = 4096; PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  db.exec("CREATE TABLE Sample (id INTEGER PRIMARY KEY, body TEXT)");
  const insert = db.prepare("INSERT INTO Sample (body) VALUES (?)");
  for (let i = 0; i < 40; i++) insert.run(`old ${i} `.repeat(50));
  db.exec("PRAGMA wal_checkpoint(PASSIVE)");
  for (let i = 0; i < 3; i++) insert.run(`new ${i}`);
  const wal = readFileSync(`${file}-wal`);
  db.close();
  const r = scanWal(wal);
  assert.ok(r.frames > r.readable, "old frames are still in the file");
  assert.equal(r.stranded, 0);
});

test("the launch copy takes the raw files and keeps the last few", () => {
  const data = join(scratch, "data");
  mkdirSync(data);
  for (const f of ["studio.db", "studio.db-wal", "studio.db-shm"]) writeFileSync(join(data, f), `${f} bytes`);
  const start = Date.UTC(2026, 10, 28, 10, 0, 0);
  let first = "";
  for (let i = 0; i < KEEP + 3; i++) {
    const dir = copyAtLaunch(data, { now: new Date(start + i * 60_000) });
    if (i === 0) first = dir;
    assert.equal(readFileSync(join(dir, "studio.db-wal"), "utf8"), "studio.db-wal bytes");
  }
  const copies = readdirSync(join(data, "launch-copies"));
  assert.equal(copies.length, KEEP);
  assert.equal(existsSync(first), false, "the oldest went first");
});

test("a copy holding stranded data is never rotated away", () => {
  const data = join(scratch, "data-stranded");
  mkdirSync(data);
  writeFileSync(join(data, "studio.db"), "db");
  const start = Date.UTC(2026, 10, 28, 10, 0, 0);
  const kept = copyAtLaunch(data, { now: new Date(start), stranded: true });
  assert.ok(kept.endsWith(KEEP_SUFFIX));
  for (let i = 1; i <= KEEP + 5; i++) copyAtLaunch(data, { now: new Date(start + i * 60_000) });
  assert.ok(existsSync(kept));
  assert.equal(readdirSync(join(data, "launch-copies")).length, KEEP + 1);
});

let passed = 0, failed = 0;
for (const [name, fn] of tests) {
  try { fn(); passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n    \x1b[31m${(e as Error).message}\x1b[0m`); }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
