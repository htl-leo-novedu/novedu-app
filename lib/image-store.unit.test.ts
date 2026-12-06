import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

// The object storage is the one seam mocked here; the rows live in the
// in-memory database. The lost-race paths (a unique-index violation on create,
// a conditional close hitting no row) need two connections and live in the
// @live-db suite.

const storage = vi.hoisted(() => ({ deleteObject: vi.fn() }));
vi.mock("@/lib/image-fs", () => ({ deleteObject: storage.deleteObject }));

import {
  createImage,
  getActiveImage,
  getActiveImageById,
  listImageOwners,
  listImages,
  softDeleteImages,
} from "@/lib/image-store";

const db = setupTestDb();

const input = (name: string, overrides: Partial<Parameters<typeof createImage>[0]> = {}) => ({
  name,
  blobPath: `${name}.png`,
  mimeType: "image/png",
  byteSize: 1234,
  credit: "CC BY 4.0",
  ...overrides,
});

/** The image's row state at the moment storage is asked to delete its object. */
let rowAtDelete: Record<string, unknown>[] = [];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  rowAtDelete = [];
  storage.deleteObject.mockImplementation(async (key: string) => {
    rowAtDelete.push(
      ...(await db.query(
        "SELECT blob_path, valid_until IS NOT NULL AS closed FROM novedu_images WHERE blob_path = $1",
        [key],
      )),
    );
    return { ok: true, existed: true };
  });
});

describe("createImage", () => {
  it("stores a first active version with its credit and returns the row id", async () => {
    const created = await createImage(input("diagram"), "teacher-1");
    expect(created).toEqual({ ok: true, id: expect.any(String), name: "diagram" });
    await expect(getActiveImage("diagram")).resolves.toEqual({
      id: created.ok ? created.id : "",
      name: "diagram",
      blobPath: "diagram.png",
      mimeType: "image/png",
      byteSize: 1234,
      credit: "CC BY 4.0",
      validFrom: expect.any(Date),
      createdBy: "teacher-1",
    });
  });

  it("refuses a taken name, and frees it again on delete", async () => {
    await createImage(input("diagram"), "teacher-1");
    await expect(createImage(input("diagram"), "teacher-2")).resolves.toEqual({
      ok: false,
      reason: "name-taken",
    });
    await softDeleteImages(["diagram"], "teacher-1");
    await expect(createImage(input("diagram"), "teacher-2")).resolves.toMatchObject({ ok: true });
  });

  it("calls a failure the server answered definite, a broken connection uncertain", async () => {
    // The mime type column holds 32 characters: Postgres answers 22001.
    await expect(
      createImage(input("x", { mimeType: "image/".padEnd(40, "x") }), "teacher-1"),
    ).resolves.toEqual({ ok: false, reason: "error", outcome: "definite" });
    db.breakConnection();
    await expect(createImage(input("y"), "teacher-1")).resolves.toEqual({
      ok: false,
      reason: "error",
      outcome: "uncertain",
    });
  });
});

describe("lookups", () => {
  it("find the active version by name or id, null once deleted", async () => {
    const created = await createImage(input("diagram"), "teacher-1");
    const id = created.ok ? created.id : "";
    await expect(getActiveImageById(id)).resolves.toMatchObject({ name: "diagram" });
    await softDeleteImages(["diagram"], "teacher-1");
    await expect(getActiveImage("diagram")).resolves.toBeNull();
    await expect(getActiveImageById(id)).resolves.toBeNull();
  });

  it("answer a malformed name or id with null, without a query", async () => {
    db.breakConnection();
    await expect(getActiveImage("bad name")).resolves.toBeNull();
    await expect(getActiveImageById("not-a-uuid")).resolves.toBeNull();
  });

  it("are undefined on a database failure", async () => {
    db.breakConnection();
    await expect(getActiveImage("diagram")).resolves.toBeUndefined();
    await expect(getActiveImageById("11111111-1111-4111-8111-111111111111")).resolves.toBe(
      undefined,
    );
  });
});

describe("listImages", () => {
  it("lists active images newest first, filters by name and owner, pages and sorts in SQL", async () => {
    await seedUser("teacher-1", { name: "Ada" });
    await createImage(input("cell_diagram", { byteSize: 300 }), "teacher-1");
    await createImage(input("cell-photo", { byteSize: 100 }), "teacher-2");
    await createImage(input("gone"), "teacher-1");
    await softDeleteImages(["gone"], "teacher-1");

    const all = await listImages();
    expect(all?.rows.map((r) => [r.name, r.ownerName])).toEqual([
      ["cell-photo", null],
      ["cell_diagram", "Ada"],
    ]);
    // `_` matches only itself.
    expect((await listImages({ search: "L_D" }))?.rows.map((r) => r.name)).toEqual([
      "cell_diagram",
    ]);
    expect((await listImages({ createdBy: "teacher-2" }))?.rows.map((r) => r.name)).toEqual([
      "cell-photo",
    ]);
    await expect(
      listImages({ paging: { page: 2, pageSize: 1 }, sort: { key: "size", dir: "desc" } }),
    ).resolves.toEqual({
      rows: [expect.objectContaining({ name: "cell-photo" })],
      total: 2,
      page: 2,
      pageSize: 1,
    });
    await expect(listImageOwners()).resolves.toEqual([
      { userId: "teacher-1", label: "Ada" },
      { userId: "teacher-2", label: "teacher-2" },
    ]);
  });

  it("is undefined on a database failure", async () => {
    db.breakConnection();
    await expect(listImages()).resolves.toBeUndefined();
  });
});

describe("softDeleteImages", () => {
  it("closes the named images, then deletes each object once its row is committed closed", async () => {
    await createImage(input("a"), "teacher-1");
    await createImage(input("b"), "teacher-1");
    await createImage(input("keep"), "teacher-1");
    await expect(softDeleteImages(["a", "b", "ghost"], "teacher-3")).resolves.toEqual({
      ok: true,
      deleted: 2,
    });
    expect(rowAtDelete).toEqual([
      { blob_path: "a.png", closed: true },
      { blob_path: "b.png", closed: true },
    ]);
    expect(await db.query("SELECT closed_by FROM novedu_images WHERE name IN ('a', 'b')")).toEqual([
      { closed_by: "teacher-3" },
      { closed_by: "teacher-3" },
    ]);
    await expect(getActiveImage("keep")).resolves.not.toBeNull();
  });

  it("stays ok when the object was already missing or its delete failed (best effort)", async () => {
    await createImage(input("a"), "teacher-1");
    await createImage(input("b"), "teacher-1");
    storage.deleteObject
      .mockResolvedValueOnce({ ok: true, existed: false })
      .mockResolvedValueOnce({ ok: false, reason: "error", detail: "io" });
    await expect(softDeleteImages(["a", "b"], "teacher-3")).resolves.toEqual({
      ok: true,
      deleted: 2,
    });
  });

  it("fails as a whole and removes no object when the database is down", async () => {
    await createImage(input("a"), "teacher-1");
    db.breakConnection();
    await expect(softDeleteImages(["a"], "teacher-3")).resolves.toEqual({ ok: false, deleted: 0 });
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("needs neither database nor storage for an empty selection", async () => {
    db.breakConnection();
    await expect(softDeleteImages([], "teacher-3")).resolves.toEqual({ ok: true, deleted: 0 });
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });
});
