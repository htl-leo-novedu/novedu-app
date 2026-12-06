import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api-postgres";
import { expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as appSchema from "@/lib/db/schema";
import { REPO_ROOT } from "@/tests/import-graph";

// A schema change without `npm run db:generate` would ship with no migration and
// fail only where a query touches the new column. drizzle-kit diffs the two
// schema files (the same pair `drizzle.config.ts` lists) against the newest
// committed snapshot, with no database, exactly like `db:generate` does.

const MIGRATIONS = join(REPO_ROOT, "drizzle");

it("guard: the schema matches the latest migration (run `npm run db:generate`)", async () => {
  const latest = readdirSync(MIGRATIONS)
    .filter((dir) => /^\d{14}_/.test(dir))
    .sort()
    .at(-1);
  if (!latest) throw new Error("no migration folder under drizzle/");
  const snapshot = JSON.parse(readFileSync(join(MIGRATIONS, latest, "snapshot.json"), "utf8"));

  const statements = await generateMigration(
    snapshot,
    await generateDrizzleJson({ ...appSchema, ...authSchema }),
  );

  expect(statements).toEqual([]);
});
