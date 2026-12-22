import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFile,
  getActiveFile,
  listActiveFilesMentioning,
  listFileOwners,
  listFiles,
  loadWriterVersions,
  softDeleteFiles,
  updateFile,
} from "@/lib/file-store";
import { seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

// The temporal file store on the in-memory database: every write closes or
// inserts versions, and exactly one version per name is active. The lost-race
// paths (the unique-index violation on create, a conditional close hitting no
// row on update) need two connections and live in the @live-db suite.

const db = setupTestDb();

const input = (name: string, overrides: Partial<Parameters<typeof createFile>[0]> = {}) => ({
  name,
  kind: "tutor" as const,
  content: `id: ${name}\n`,
  title: `Title of ${name}`,
  description: null,
  ...overrides,
});

const versions = (name: string) =>
  db.query(
    "SELECT kind, content, created_by, closed_by, valid_until IS NULL AS active FROM novedu_files WHERE name = $1 ORDER BY valid_from",
    [name],
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listActiveFilesMentioning", () => {
  it("finds the other active files whose text holds one of the names", async () => {
    await seedUser("teacher-1", { name: "Ada Lovelace" });
    await createFile(input("shared"), "teacher-1");
    await createFile(input("uses", { content: "url: ./shared" }), "teacher-1");
    await createFile(input("unrelated"), "teacher-1");
    await createFile(input("deleted", { content: "url: ./shared" }), "teacher-1");
    await softDeleteFiles(["deleted"], "teacher-1");
    await expect(listActiveFilesMentioning(["shared", "nothing"])).resolves.toEqual([
      { name: "uses", kind: "tutor", owner: "Ada Lovelace", content: "url: ./shared" },
    ]);
    // A file that is deleted along with the one it uses is not "another" file.
    await expect(listActiveFilesMentioning(["shared", "uses"])).resolves.toEqual([]);
    await expect(listActiveFilesMentioning([])).resolves.toEqual([]);
  });
});

describe("createFile", () => {
  it("stores a first active version and refuses a taken name", async () => {
    await expect(createFile(input("linked-lists"), "teacher-1")).resolves.toEqual({
      ok: true,
      name: "linked-lists",
    });
    await expect(createFile(input("linked-lists"), "teacher-2")).resolves.toEqual({
      ok: false,
      reason: "name-taken",
    });
    expect(await versions("linked-lists")).toEqual([
      {
        kind: "tutor",
        content: "id: linked-lists\n",
        created_by: "teacher-1",
        closed_by: null,
        active: true,
      },
    ]);
  });

  it("lets a deleted file's name be used again", async () => {
    await createFile(input("reused"), "teacher-1");
    await softDeleteFiles(["reused"], "teacher-1");
    await expect(createFile(input("reused", { kind: "quiz" }), "teacher-2")).resolves.toEqual({
      ok: true,
      name: "reused",
    });
    expect((await versions("reused")).map((v) => [v.kind, v.active])).toEqual([
      ["tutor", false],
      ["quiz", true],
    ]);
  });

  it("clamps an over-long title and description to the column widths", async () => {
    await createFile(
      input("long", { title: "T".repeat(600), description: "D".repeat(3000) }),
      "teacher-1",
    );
    const file = await getActiveFile("long");
    expect(file?.title).toHaveLength(512);
    expect(file?.description).toHaveLength(2048);
  });

  it("is reason:error on a database failure", async () => {
    db.breakConnection();
    await expect(createFile(input("x"), "teacher-1")).resolves.toEqual({
      ok: false,
      reason: "error",
    });
  });
});

describe("updateFile", () => {
  it("closes the active version and adds a new one by the writer, keeping the kind", async () => {
    await createFile(input("frag", { kind: "fragment" }), "teacher-1");
    await expect(
      updateFile("frag", { content: "v2", title: "t", description: "d" }, "teacher-2"),
    ).resolves.toEqual({ ok: true });
    expect(await versions("frag")).toEqual([
      expect.objectContaining({ closed_by: "teacher-2", active: false }),
      { kind: "fragment", content: "v2", created_by: "teacher-2", closed_by: null, active: true },
    ]);
    await expect(getActiveFile("frag")).resolves.toMatchObject({
      content: "v2",
      createdBy: "teacher-2",
    });
  });

  it("is not-found for an unknown or deleted name, and error on a failure", async () => {
    const edit = { content: "v2", title: null, description: null };
    await expect(updateFile("ghost", edit, "teacher-1")).resolves.toEqual({
      ok: false,
      reason: "not-found",
    });
    await createFile(input("gone"), "teacher-1");
    await softDeleteFiles(["gone"], "teacher-1");
    await expect(updateFile("gone", edit, "teacher-1")).resolves.toEqual({
      ok: false,
      reason: "not-found",
    });
    db.breakConnection();
    await expect(updateFile("gone", edit, "teacher-1")).resolves.toEqual({
      ok: false,
      reason: "error",
    });
  });
});

describe("softDeleteFiles", () => {
  it("closes every named file, recording who, and counts only the rows it closed", async () => {
    await createFile(input("a"), "teacher-1");
    await createFile(input("b"), "teacher-1");
    await createFile(input("keep"), "teacher-1");
    await expect(softDeleteFiles(["a", "b", "ghost"], "teacher-3")).resolves.toEqual({
      ok: true,
      deleted: 2,
    });
    expect(await versions("a")).toEqual([expect.objectContaining({ closed_by: "teacher-3" })]);
    await expect(getActiveFile("a")).resolves.toBeNull();
    await expect(getActiveFile("keep")).resolves.not.toBeNull();
  });

  it("needs no statement for an empty selection and fails as a whole otherwise", async () => {
    db.breakConnection();
    await expect(softDeleteFiles([], "teacher-3")).resolves.toEqual({ ok: true, deleted: 0 });
    await expect(softDeleteFiles(["a"], "teacher-3")).resolves.toEqual({ ok: false, deleted: 0 });
  });
});

describe("getActiveFile", () => {
  it("is the active version with content, null for unknown, undefined on a failure", async () => {
    await createFile(input("one", { description: "desc" }), "teacher-1");
    await expect(getActiveFile("one")).resolves.toEqual({
      id: expect.any(String),
      name: "one",
      kind: "tutor",
      title: "Title of one",
      description: "desc",
      content: "id: one\n",
      validFrom: expect.any(Date),
      createdBy: "teacher-1",
    });
    await expect(getActiveFile("ghost")).resolves.toBeNull();
    db.breakConnection();
    await expect(getActiveFile("one")).resolves.toBeUndefined();
  });

  it("answers a malformed name with null, without a query", async () => {
    db.breakConnection();
    await expect(getActiveFile("bad name")).resolves.toBeNull();
  });
});

describe("listFiles", () => {
  /** Three files written a second apart: c (newest), b, a. */
  async function seedThree() {
    await seedUser("teacher-1", { name: "Ada" });
    for (const [i, name] of ["a", "b", "c"].entries()) {
      await db.query(
        `INSERT INTO novedu_files (id, name, kind, title, description, content, created_by, valid_from)
         VALUES ($1, $2, 'tutor', $3, $4, 'x', $5, $6)`,
        [
          `id-${name}`,
          name,
          name === "b" ? "Ratio 100% done" : `Title ${name}`,
          name === "c" ? "about snake_case" : null,
          name === "a" ? "teacher-2" : "teacher-1",
          new Date(Date.UTC(2026, 8, 1, 8, 0, i)),
        ],
      );
    }
  }

  it("lists the active versions newest first, without content, with the owner's name", async () => {
    await seedThree();
    await softDeleteFiles(["b"], "teacher-1");
    const result = await listFiles();
    expect(result?.rows).toEqual([
      expect.objectContaining({ name: "c", createdBy: "teacher-1", ownerName: "Ada" }),
      // teacher-2 never signed in: no name, the page shows the id.
      expect.objectContaining({ name: "a", createdBy: "teacher-2", ownerName: null }),
    ]);
    expect(result?.rows[0]).not.toHaveProperty("content");
    expect(result?.total).toBe(2);
  });

  it("filters by a literal, case-insensitive term over name, title and description, and by owner", async () => {
    await seedThree();
    const names = async (opts: Parameters<typeof listFiles>[0]) =>
      (await listFiles(opts))?.rows.map((r) => r.name);
    expect(await names({ search: "100%" })).toEqual(["b"]);
    expect(await names({ search: "SNAKE_case" })).toEqual(["c"]);
    // `_` and `%` match only themselves.
    expect(await names({ search: "e_c" })).toEqual(["c"]);
    expect(await names({ search: "a" })).toEqual(["c", "b", "a"]);
    expect(await names({ createdBy: "teacher-2" })).toEqual(["a"]);
  });

  it("pages and sorts in SQL, the total over the whole filtered set", async () => {
    await seedThree();
    await expect(
      listFiles({ paging: { page: 2, pageSize: 2 }, sort: { key: "name", dir: "asc" } }),
    ).resolves.toEqual({
      rows: [expect.objectContaining({ name: "c" })],
      total: 3,
      page: 2,
      pageSize: 2,
    });
    // A page past the end lands on the last one.
    expect((await listFiles({ paging: { page: 9, pageSize: 2 } }))?.page).toBe(2);
    // The owner sort orders by what the column shows: the name, else the id.
    const byOwner = await listFiles({ sort: { key: "owner", dir: "asc" } });
    expect(byOwner?.rows.map((r) => r.ownerName ?? r.createdBy)).toEqual([
      "Ada",
      "Ada",
      "teacher-2",
    ]);
  });

  it("is undefined on a database failure", async () => {
    db.breakConnection();
    await expect(listFiles()).resolves.toBeUndefined();
  });

  it("offers the owners of active files only", async () => {
    await seedThree();
    await softDeleteFiles(["a"], "teacher-1");
    await expect(listFileOwners()).resolves.toEqual([{ userId: "teacher-1", label: "Ada" }]);
  });
});

describe("loadWriterVersions", () => {
  it("counts the most versions the writer wrote of one name and when one first reached n", async () => {
    await createFile(input("busy"), "teacher-1");
    for (let i = 2; i <= 3; i++)
      await updateFile("busy", { content: `v${i}`, title: null, description: null }, "teacher-1");
    // Versions by someone else never count for teacher-1.
    await updateFile("busy", { content: "v4", title: null, description: null }, "teacher-2");
    await createFile(input("quiet"), "teacher-1");

    await expect(loadWriterVersions("teacher-1", 5)).resolves.toEqual({ most: 3 });
    const reached = await loadWriterVersions("teacher-1", 3);
    expect(reached).toEqual({ most: 3, reachedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    await expect(loadWriterVersions("nobody", 5)).resolves.toEqual({ most: 0 });
  });

  it("is undefined on a database failure", async () => {
    db.breakConnection();
    await expect(loadWriterVersions("teacher-1", 5)).resolves.toBeUndefined();
  });
});
