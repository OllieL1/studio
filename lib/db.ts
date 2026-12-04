import { PrismaClient } from "@prisma/client";
import { sharedReconnect, withRecovery } from "./dbRecovery";

/**
 * One connection, and SQLite tuned for a stick.
 *
 * The database lives on USB flash, where a write is slow. A single pooled
 * connection means queries queue in order rather than racing each other for
 * the file (that contention was a P1008 socket timeout on 28 Sep 2026), and
 * `busy_timeout` makes anything that does still collide wait instead of
 * failing.
 *
 * Not WAL, which this used until 4 Dec 2026. When the laptop sleeps, the stick
 * drops out and loses whatever Windows hadn't written to it yet. WAL with
 * `synchronous = NORMAL` leaves finished saves in that state, and its index
 * lives in memory shared by every connection in the process. So after a sleep
 * the index pointed at log frames that no longer existed, and reconnecting
 * picked up the same index: every read failed (SQLITE_IOERR_SHORT_READ, 522)
 * until Studio was restarted.
 *
 * A rollback journal has no shared index, so a new connection starts clean,
 * and FULL puts each save on the stick before it counts as done. PERSIST keeps
 * the journal file between saves instead of deleting it: about 15 ms a save on
 * the stick, against 34 ms for DELETE.
 *
 * If the stick drops out, that one connection is left holding a dead file
 * handle. The client below reopens it on a disk I/O error (lib/dbRecovery.ts).
 */
function connectionUrl(): string | undefined {
  const base = process.env.DATABASE_URL;
  if (!base?.startsWith("file:")) return base;
  const [path, query] = base.split("?");
  const params = new URLSearchParams(query);
  params.set("connection_limit", "1");
  params.set("socket_timeout", "30");
  return `${path}?${params}`;
}

/**
 * All of these are per-connection, so they are set again on every new one.
 * `journal_mode` also folds in and removes the log of a database still in WAL.
 */
async function tune(client: PrismaClient): Promise<void> {
  // Sent together, not one after another: waiting for each would let the
  // first real queries run in between, before the settings apply.
  await Promise.all(
    ["busy_timeout = 10000", "journal_mode = PERSIST", "synchronous = FULL"].map((pragma) =>
      client.$queryRawUnsafe(`PRAGMA ${pragma}`).catch(() => {}),
    ),
  );
}

/** How long a replaced client is left to finish its in-flight queries. */
const RETIRE_AFTER_MS = 30_000;

function newBase(): PrismaClient {
  const base = new PrismaClient({
    datasourceUrl: connectionUrl(),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
  // Queued ahead of everything else on the new connection.
  void tune(base);
  return base;
}

/**
 * Reconnecting builds a whole new client and swaps it in. Calling
 * `$disconnect` on the shared one instead races the requests still using it
 * ("Engine is not yet connected"), and if the disconnect itself fails on the
 * stick the client can stay broken for good. The old client is disconnected
 * later, once its queries have had time to finish, and any error is ignored.
 */
function createDb() {
  let base = newBase();

  const reconnect = sharedReconnect(async () => {
    console.warn("[db] connection lost: opening a new database connection");
    const old = base;
    base = newBase();
    setTimeout(() => void old.$disconnect().catch(() => {}), RETIRE_AFTER_MS).unref?.();
  });

  const extend = (client: PrismaClient) =>
    client.$extends({
      query: {
        async $allOperations({ model, operation, args, query }) {
          // The retry goes to whichever client is current after the reconnect.
          const retry = () => {
            if (!model) return query(args);
            const delegate = (base as unknown as Record<string, Record<string, (a: unknown) => Promise<unknown>>>)[
              model[0].toLowerCase() + model.slice(1)
            ];
            return delegate[operation](args) as ReturnType<typeof query>;
          };
          return withRecovery(operation, () => query(args), reconnect, retry);
        },
      },
    });

  type Extended = ReturnType<typeof extend>;
  const extended = new WeakMap<PrismaClient, Extended>();
  const current = (): Extended => {
    let client = extended.get(base);
    if (!client) extended.set(base, (client = extend(base)));
    return client;
  };

  // Every property is looked up on the current client, so callers holding
  // `db` pick up a new connection without re-importing anything.
  return new Proxy({} as Extended, {
    get(_, prop) {
      const client = current();
      const value = Reflect.get(client, prop, client);
      return typeof value === "function" ? value.bind(client) : value;
    },
  });
}

export type Db = ReturnType<typeof createDb>;

/**
 * One client for the whole process. The build puts a copy of this file in
 * several bundles, and each would otherwise open its own connection: on 4 Dec
 * 2026 they locked each other out of leaving WAL mode. It also covers hot
 * reloads in dev.
 */
const globalForPrisma = globalThis as unknown as { prisma?: Db };

export const db = (globalForPrisma.prisma ??= createDb());
