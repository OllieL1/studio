import Link from "next/link";
import type { Route } from "next";
import { readBackupFailure } from "@/lib/backup";
import { fmtHM } from "@/lib/dates";

/**
 * Across the top of every page while the last backup to this computer has
 * failed, until one succeeds. Not dismissable: a failing backup can mean the
 * database itself has gone wrong (27 Nov 2026), and restarting Studio is
 * what lets the launcher check it.
 */
export function BackupFailedBanner() {
  if (!process.env.STUDIO_LIVE) return null;
  const failure = readBackupFailure();
  if (!failure) return null;
  const at = new Date(failure.at);

  return (
    <div className="mx-auto w-full max-w-[1180px] px-5 pt-4 sm:px-8" role="alert">
      <div className="rounded-lg border border-[#e6c6cf] bg-danger-soft px-4 py-3 text-[13px] text-danger-ink">
        <p className="font-medium">
          The backup to this computer failed at {fmtHM(at)} on {at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}.
        </p>
        <p className="mt-1">
          Your work is on the stick but isn&apos;t backed up. Close Studio&apos;s window and start it again: the launcher
          checks the database before it opens. Then{" "}
          <Link href={"/settings/backup" as Route} className="underline underline-offset-2">
            back up now
          </Link>
          .
        </p>
        <p className="mt-1 break-words font-mono text-[11px] opacity-80">{failure.error}</p>
      </div>
    </div>
  );
}
