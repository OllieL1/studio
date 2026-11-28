import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { db } from "./db";
import { uploadsDir } from "./uploads";

/**
 * Local backup of the live data, in case the USB stick is lost.
 *
 * After each logged session, a snapshot of the whole database is written to
 * Documents/Studio Backups/ on whichever computer Studio is running on,
 * replacing the previous one. Each machine therefore holds a copy as of the
 * last session studied on it.
 *
 * Three rules keep it safe:
 * - The snapshot comes from SQLite's `VACUUM INTO`, which produces a complete,
 *   consistent copy even while the app is using the database. Copying the
 *   file directly could catch it half-written.
 * - It's written to a temporary file and only then renamed over the old
 *   backup, so a failed or interrupted backup never destroys the last good one.
 * - It won't replace a backup that has more sessions than the database being
 *   backed up. That covers a replacement stick set up from old data: logging
 *   one session on it must not wipe out the only full copy.
 *
 * Only the live app backs up (the USB launcher sets STUDIO_LIVE). The
 * development server runs on a copy of the data and must never overwrite a
 * real backup with it.
 */

export const BACKUP_FILE = "studio-backup.db";
const META_FILE = "studio-backup.json";
/** Present while the last backup attempt failed; removed by the next success. */
const FAILURE_FILE = "studio-backup-failed.json";

export type BackupFailure = { at: string; error: string };

/** `files` counts attachments mirrored beside the database copy. */
export type BackupMeta = { at: string; sessions: number; bytes: number; files?: number };

export type BackupResult =
  | { ok: true; path: string; sessions: number }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; skipped: false; error: string; keptPath?: string };

export function backupDir(): string {
  return process.env.STUDIO_BACKUP_DIR ?? join(homedir(), "Documents", "Studio Backups");
}

/**
 * The last backup's failure, if it hasn't succeeded since. Shown as a banner
 * on every page: on 27 Nov 2026 two backups failed in a row without a word,
 * and they were the first sign the database had gone wrong.
 */
export function readBackupFailure(): BackupFailure | null {
  try {
    return JSON.parse(readFileSync(join(backupDir(), FAILURE_FILE), "utf8")) as BackupFailure;
  } catch {
    return null;
  }
}

function recordFailure(dir: string, error: string) {
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, FAILURE_FILE), JSON.stringify({ at: new Date().toISOString(), error } satisfies BackupFailure, null, 2));
  } catch {
    /* the folder itself is unwritable - nothing more we can do */
  }
}

export function readBackupMeta(): (BackupMeta & { path: string }) | null {
  const dir = backupDir();
  try {
    const meta = JSON.parse(readFileSync(join(dir, META_FILE), "utf8")) as BackupMeta;
    const path = join(dir, BACKUP_FILE);
    return existsSync(path) ? { ...meta, path } : null;
  } catch {
    return null;
  }
}

export async function backupNow(): Promise<BackupResult> {
  if (!process.env.STUDIO_LIVE) {
    return { ok: false, skipped: true, reason: "Backups only run from the live app on the USB stick." };
  }

  const dir = backupDir();
  const final = join(dir, BACKUP_FILE);
  const tmp = join(dir, "studio-backup.tmp.db");

  try {
    mkdirSync(dir, { recursive: true });
    rmSync(tmp, { force: true }); // VACUUM INTO refuses to overwrite

    // SQLite wants forward slashes and doubled quotes in the path literal.
    const literal = tmp.replace(/\\/g, "/").replace(/'/g, "''");
    await db.$executeRawUnsafe(`VACUUM INTO '${literal}'`);

    const sessions = await db.session.count();
    const previous = readBackupMeta();

    if (previous && previous.sessions > sessions) {
      // Keep the fuller backup; park this one beside it rather than lose it.
      const kept = join(dir, `studio-backup-${stamp()}-fewer-sessions.db`);
      renameSync(tmp, kept);
      const error = `This data has ${sessions} sessions but the existing backup has ${previous.sessions}, so the backup was kept.`;
      recordFailure(dir, error);
      return { ok: false, skipped: false, error, keptPath: kept };
    }

    renameSync(tmp, final); // atomic replace on Mac and Windows
    const files = copyUploads(dir);
    const meta: BackupMeta = { at: new Date().toISOString(), sessions, bytes: statSync(final).size, files };
    writeFileSync(join(dir, META_FILE), JSON.stringify(meta, null, 2));
    rmSync(join(dir, FAILURE_FILE), { force: true });
    return { ok: true, path: final, sessions };
  } catch (e) {
    // Cleanup can fail for the same reason the backup did; never let it mask
    // the real error or escape to the caller.
    try { rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
    const error = e instanceof Error ? e.message : String(e);
    recordFailure(dir, error);
    return { ok: false, skipped: false, error };
  }
}

/**
 * Mirror attached files into the backup.
 *
 * They live beside the database rather than inside it, so the VACUUM above
 * doesn't cover them. Copying is by name and size - the names are uuids, so a
 * file that's already there is the same file.
 */
function copyUploads(dir: string): number {
  const from = uploadsDir();
  if (!existsSync(from)) return 0;
  const to = join(dir, "uploads");
  mkdirSync(to, { recursive: true });

  let copied = 0;
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    try {
      if (!statSync(src).isFile()) continue;
      if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue;
      copyFileSync(src, dst);
      copied++;
    } catch {
      // One unreadable file shouldn't fail the whole backup.
    }
  }
  return readdirSync(to).length;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}
