/**
 * How the database is saved (lib/db.ts), and copying it off the stick
 * (scripts/usb/stick.mjs). The failure guarded against is 4 Dec 2026's: the
 * laptop slept, and Studio couldn't read its database until it was restarted.
 */
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error - plain .mjs, run without a build step
import { foldedCopy } from "../scripts/usb/stick.mjs";

const scratch = mkdtempSync(join(tmpdir(), "studio-journal-test-"));
const file = join(scratch, "studio.db");

const tests: [string, () => Promise<void>][] = [];
const test = (n: string, f: () => Promise<void>) => tests.push([n, f]);

const count = (path: string) => {
  const db = new DatabaseSync(path);
  const { n } = db.prepare("SELECT count(*) AS n FROM Sample").get() as { n: number };
  db.close();
  return n;
};

test("a database left in WAL mode keeps its log's changes and moves off it", async () => {
  // Copied while open, the way closing Studio's window leaves it.
  const live = join(scratch, "live.db");
  const old = new DatabaseSync(live);
  old.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE Sample (id INTEGER PRIMARY KEY, body TEXT)");
  old.exec("INSERT INTO Sample (body) VALUES ('one'), ('two')");
  for (const ext of ["", "-wal"]) copyFileSync(live + ext, file + ext);
  old.close();

  process.env.DATABASE_URL = `file:${file}`;
  (process.env as Record<string, string>).NODE_ENV = "production";
  const { db } = await import("../lib/db");
  const rows = await db.$queryRawUnsafe<{ n: bigint }[]>("SELECT count(*) AS n FROM Sample");
  assert.equal(Number(rows[0].n), 2);
  assert.deepEqual(await db.$queryRawUnsafe("PRAGMA journal_mode"), [{ journal_mode: "persist" }]);
  const [sync] = await db.$queryRawUnsafe<{ synchronous: bigint }[]>("PRAGMA synchronous");
  assert.equal(Number(sync.synchronous), 2, "FULL");
  assert.equal(existsSync(`${file}-wal`), false);
  // Every bundle in the production build has to share this one client.
  assert.equal((globalThis as unknown as { prisma?: unknown }).prisma, db);
  await db.$disconnect();
});

test("a copy undoes a save that was cut off part-way", async () => {
  const live = join(scratch, "cut.db");
  const db = new DatabaseSync(live);
  db.exec("PRAGMA journal_mode = PERSIST; CREATE TABLE Sample (id INTEGER PRIMARY KEY, body TEXT)");
  db.exec("INSERT INTO Sample (body) VALUES ('kept')");
  // A tiny cache makes SQLite write to the file before the save is finished.
  db.exec("PRAGMA cache_size = 1; BEGIN");
  const insert = db.prepare("INSERT INTO Sample (body) VALUES (?)");
  for (let i = 0; i < 500; i++) insert.run("half-written ".repeat(50));
  const cut = join(scratch, "cut-off.db");
  for (const ext of ["", "-journal"]) copyFileSync(live + ext, cut + ext);
  db.exec("ROLLBACK");
  db.close();

  const dest = join(scratch, "folded.db");
  assert.equal(await foldedCopy(cut, dest), true);
  assert.equal(existsSync(`${dest}-journal`), false);
  assert.equal(count(dest), 1);
});

test("the journal left by a finished save is nothing to fold", async () => {
  const src = join(scratch, "done.db");
  const db = new DatabaseSync(src);
  db.exec("PRAGMA journal_mode = PERSIST; CREATE TABLE Sample (id INTEGER PRIMARY KEY); INSERT INTO Sample VALUES (1)");
  db.close();
  assert.equal(existsSync(`${src}-journal`), true);
  const dest = join(scratch, "done-copy.db");
  assert.equal(await foldedCopy(src, dest), false);
  assert.equal(count(dest), 1);
});

(async () => {
  try {
    for (const [name, fn] of tests) {
      try {
        await fn();
        console.log(`  ✓ ${name}`);
      } catch (e) {
        console.error(`  ✗ ${name}`);
        throw e;
      }
    }
    console.log(`dbJournal: ${tests.length} passed`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
