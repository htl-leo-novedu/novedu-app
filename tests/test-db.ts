import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PostgresStore } from "@mastra/pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, type QueryResultRow } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import type { Db } from "@/lib/db";
import { buildPoolConfig } from "@/lib/db/pool";

// The in-memory Postgres the store tests run their real SQL against
// (docs/testing.md, "Store tests"). One PGlite per Vitest worker, reached the way
// production reaches Postgres: a node-postgres pool (built by the real
// `buildPoolConfig`) over the wire protocol, served in-process by pglite-socket.
// Drizzle's own PGlite driver is NOT used: it returns `count(*)` as a number where
// node-postgres returns a string, so it would hide a missing conversion.
//
// The pool has ONE connection. PGlite is single-connection anyway, and
// pglite-socket's multiplexer for several clients interleaves their protocol
// messages under load (SQLSTATE 08P01, "portal does not exist"). The cost: two
// truly concurrent transactions never happen here, so locks and race guards run
// without ever contending. Race safety is the `@live-db` e2e tier's job, on real
// Postgres.
//
// No `vi.mock`: `setupTestDb()` installs the pool and its Drizzle handle in the
// globalThis caches that `getPool()` and `getDb()` read, and removes them again
// after the file, so a later non-database test in the same worker still finds no
// database.

type Caches = { noveduPool?: Pool; noveduDb?: Db };
type Instance = { pg: PGlite; server: PGLiteSocketServer; url: string; truncate: string };
const caches = globalThis as unknown as Caches & { noveduTestDb?: Promise<Instance> };

const MIGRATIONS = join(process.cwd(), "drizzle");
const CACHE_DIR = join(process.cwd(), "node_modules", ".cache", "novedu-test-db");

/** The template's identity: the migrations, PGlite and Mastra's storage package. */
async function templateKey(): Promise<string> {
  const hash = createHash("sha256");
  for (const dir of (await readdir(MIGRATIONS)).sort()) {
    const path = join(MIGRATIONS, dir);
    for (const file of (await readdir(path).catch(() => [])).sort()) {
      hash.update(`${dir}/${file}`).update(await readFile(join(path, file)));
    }
  }
  for (const pkg of ["@electric-sql/pglite", "@mastra/pg"]) {
    const json = await readFile(join(process.cwd(), "node_modules", pkg, "package.json"), "utf8");
    hash.update(`${pkg}@${(JSON.parse(json) as { version: string }).version}`);
  }
  return hash.digest("hex").slice(0, 16);
}

async function serve(pg: PGlite): Promise<{ server: PGLiteSocketServer; url: string }> {
  // Room for the next pool's connection while `breakConnection`/`restoreConnection`
  // swap pools and the old socket is still closing.
  const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1", maxConnections: 4 });
  await server.start();
  const { port } = (
    server as unknown as { server: { address(): { port: number } } }
  ).server.address();
  return { server, url: `postgresql://postgres:test@127.0.0.1:${port}/postgres` };
}

function poolFor(url: string): Pool {
  const pool = new Pool({ ...buildPoolConfig(url), max: 1 });
  // `pool.query` destroys its client after ANY failed statement (a unique
  // violation included) and reconnects. Closing the socket right after the
  // ErrorResponse can drop the statement's trailing Sync from pglite-socket's
  // queue, leaving PGlite waiting for a Sync that never comes; under a loaded
  // test run the next connections then fail ("Connection terminated
  // unexpectedly"). A failed statement leaves a node-postgres client usable, so
  // the test pool keeps it and only a broken connection is ever replaced.
  const query = async (...args: unknown[]) => {
    const client = await pool.connect();
    try {
      return await (client.query as (...a: unknown[]) => Promise<unknown>)(...args);
    } finally {
      client.release();
    }
  };
  (pool as unknown as { query: typeof query }).query = query;
  return pool;
}

/**
 * A database that has seen every boot step the server runs (the Drizzle
 * migrations, then Mastra's schema and tables, as `initMastraStorage()` does),
 * dumped once and cached on disk: loading it takes ~0.25 s, building it ~2 s.
 */
async function templateDump(): Promise<Blob> {
  const file = join(CACHE_DIR, `${await templateKey()}.tar`);
  try {
    return new Blob([await readFile(file)]);
  } catch {
    // Not built yet (or a parallel worker is building it): build our own.
  }
  const pg = await PGlite.create();
  const { server, url } = await serve(pg);
  const pool = poolFor(url);
  try {
    await migrate(drizzle({ client: pool }), {
      migrationsFolder: MIGRATIONS,
      migrationsTable: "novedu_drizzle_migrations",
      migrationsSchema: "public",
    });
    await pool.query('CREATE SCHEMA IF NOT EXISTS "mastra"');
    await new PostgresStore({ id: "test-db", pool, schemaName: "mastra" }).init();
  } finally {
    await pool.end();
    await server.stop();
  }
  const dump = await pg.dumpDataDir("none");
  await pg.close();
  await mkdir(CACHE_DIR, { recursive: true });
  // Write-then-rename, so a parallel worker never reads half a file.
  const partial = `${file}.${process.pid}.partial`;
  await writeFile(partial, new Uint8Array(await dump.arrayBuffer()));
  await rename(partial, file);
  return dump;
}

async function startInstance(): Promise<Instance> {
  const pg = await PGlite.create({ loadDataDir: await templateDump() });
  const { server, url } = await serve(pg);
  // Every table but Drizzle's bookkeeping, emptied before each test in one statement.
  const { rows } = await pg.query<{ name: string }>(`
    SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
    WHERE schemaname IN ('public', 'mastra') AND tablename <> 'novedu_drizzle_migrations'`);
  const truncate = `TRUNCATE ${rows.map((r) => r.name).join(", ")} CASCADE`;
  return { pg, server, url, truncate };
}

/** What a store test gets from `setupTestDb()`. */
export type TestDb = {
  /** Raw SQL against the test database, for seeding and reading back. */
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<R[]>;
  /**
   * Makes every database call fail as an unreachable server would (a connection
   * error, no SQLSTATE) until the end of the current test.
   */
  breakConnection(): void;
  /** Undoes `breakConnection()` within the test (the end of a test always does). */
  restoreConnection(): Promise<void>;
};

/**
 * Gives this test file the in-memory database: installed before the first test,
 * emptied before each one, removed after the last. Call it once at the top level
 * of the file.
 */
export function setupTestDb(): TestDb {
  let pool: Pool | undefined;
  let url = "";

  const install = (p: Pool) => {
    caches.noveduPool = p;
    caches.noveduDb = drizzle({ client: p });
  };

  beforeAll(async () => {
    caches.noveduTestDb ??= startInstance();
    const instance = await caches.noveduTestDb;
    url = instance.url;
    pool = poolFor(url);
    install(pool);
  }, 30_000);

  beforeEach(async () => {
    const instance = await caches.noveduTestDb;
    if (!pool || !instance) throw new Error("setupTestDb: the database did not start");
    await pool.query(instance.truncate);
  });

  // Undo a breakConnection(): the broken pool is dropped, the real one is back.
  const restore = async () => {
    if (pool && caches.noveduPool !== pool) {
      const broken = caches.noveduPool;
      install(pool);
      await broken?.end();
    }
  };

  afterEach(restore);

  afterAll(async () => {
    caches.noveduPool = undefined;
    caches.noveduDb = undefined;
    await pool?.end();
  });

  return {
    async query(text, values) {
      if (!pool) throw new Error("setupTestDb: query() before the database started");
      return (await pool.query(text, values)).rows;
    },
    breakConnection() {
      // Port 1 on loopback refuses at once: the same failure as a server that is gone.
      install(new Pool({ host: "127.0.0.1", port: 1, user: "x", password: "x", max: 1 }));
    },
    restoreConnection: restore,
  };
}
