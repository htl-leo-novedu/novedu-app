import { Bash } from "just-bash/browser";
import { describe, expect, it, vi } from "vitest";
import { DISK_BYTES, Disk, HOME } from "./disk";

// The guards of the robot's disk, through the real shell.

async function openDisk(locked: () => string | null = () => null) {
  const disk = new Disk();
  await disk.fill({ "MISSION.md": "GOAL\n", "a.txt": "a\n" });
  await disk.raw.mkdir("/tmp", { recursive: true });
  const bash = new Bash({ fs: disk.view(locked), cwd: HOME, defenseInDepth: false });
  const run = async (line: string) => (await bash.exec(`exec 2>&1\n${line}`)).stdout;
  return { disk, run };
}

describe("the mission file", () => {
  it.each([
    "echo x > MISSION.md",
    "echo x >> MISSION.md",
    "rm -f MISSION.md",
    "mv MISSION.md b.txt",
    "mv a.txt MISSION.md",
    "cp a.txt MISSION.md",
    "sed -i s/GOAL/x/ MISSION.md",
    "rm -rf ../robot",
    "rm -rf /home",
    "rm -rf /",
    "mv /home /tmp/home",
  ])("survives %s", async (line) => {
    const { disk, run } = await openDisk();
    await run(line);
    expect(await disk.read("MISSION.md")).toBe("GOAL\n");
    expect(await disk.read("a.txt")).not.toBeNull();
  });

  it("can be copied, and does not count as the student's file", async () => {
    const { disk, run } = await openDisk();
    expect(await run("cp MISSION.md b.txt; cat b.txt")).toBe("GOAL\n");
    expect(Object.keys(await disk.files())).toEqual(["a.txt", "b.txt"]);
  });
});

describe("the size of the disk", () => {
  it("is measured over all files, in bytes", async () => {
    const { disk, run } = await openDisk();
    expect(disk.used).toBe(2);
    await run("mkdir d; echo 12345 > d/b.txt; echo ö >> a.txt");
    expect(disk.used).toBe(2 + 6 + 3);
    await run("rm -r d");
    expect(disk.used).toBe(5);
  });

  const BIG = "x".repeat(DISK_BYTES * 0.6);

  it.each([
    ["written", "cat big > b.txt"],
    ["appended", "cat big >> a.txt"],
    ["copied", "cp big b.txt"],
    ["copied as a folder", "mkdir d; mv big d; cp -r d e"],
    ["moved in from outside", "mv /tmp/big b.txt"],
  ])("limits what is %s", async (_how, line) => {
    const { disk, run } = await openDisk();
    await disk.raw.writeFile("/tmp/big", BIG);
    await run("cat /tmp/big > big");
    // A full disk ends the whole command line, unlike a refusal.
    await run(line).catch(() => {});
    expect(disk.used).toBe(BIG.length + 2);
  });

  it("counts a file only once when it is written again, moved or replaced", async () => {
    const { disk, run } = await openDisk();
    await disk.raw.writeFile("/tmp/big", BIG);
    await run("cat /tmp/big > b.txt; cat /tmp/big > b.txt; mv b.txt c.txt; cp /tmp/big c.txt");
    expect(disk.used).toBe(BIG.length + 2);
    expect(Object.keys(await disk.files())).toEqual(["a.txt", "c.txt"]);
  });
});

it("refuses every change while it is locked, but not in /tmp", async () => {
  const { disk, run } = await openDisk(() => "LOCKED");
  const out = await run("echo x > b.txt; rm a.txt; mkdir d; echo ok > /tmp/x; cat /tmp/x a.txt");
  expect(out).toContain("Permission denied");
  expect(out).toContain("EACCES: LOCKED");
  expect(out).toMatch(/ok\na\n$/);
  expect(await disk.files()).toEqual({ "a.txt": "a\n" });
});

it("tells of changes, and empties everything past the guards", async () => {
  const { disk, run } = await openDisk();
  const changed = vi.fn();
  disk.onChange = changed;
  await run("cat a.txt");
  expect(changed).not.toHaveBeenCalled();
  await run("echo b > b.txt; echo t > /tmp/t");
  expect(changed).toHaveBeenCalled();
  await disk.empty();
  expect(await run("ls -A; ls -A /tmp")).toBe("");
});
