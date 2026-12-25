import { Bash } from "just-bash/browser";
import { describe, expect, it, vi } from "vitest";
import { DISK_BYTES, Disk, HOME } from "./disk";

// The guards of the robot's disk, through the real shell.

async function openDisk(locked: () => string | null = () => null) {
  const disk = new Disk();
  await disk.fill({ "MISSION.md": "GOAL\n", "a.txt": "a\n" });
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

describe("the mode of a file", () => {
  it.each([
    "echo new > a.txt",
    "echo new >> a.txt",
    "echo new | tee a.txt",
    "sed -i s/a/new/ a.txt",
    "echo new > b.txt; cp b.txt a.txt",
    "mv a.txt b.txt; echo b > a.txt; mv b.txt a.txt",
  ])("survives %s", async (line) => {
    const { run } = await openDisk();
    expect(await run(`chmod 755 a.txt; ${line}; stat -c %a a.txt`)).toMatch(/755\n$/);
  });

  it("is the usual one for a new file, also where an executable one was deleted", async () => {
    const { run } = await openDisk();
    expect(await run("chmod +x a.txt; rm a.txt; echo x > a.txt; stat -c %a a.txt")).toBe("644\n");
  });
});

describe("/tmp", () => {
  it("is there for mktemp", async () => {
    const { disk, run } = await openDisk();
    expect(await run('t=$(mktemp); echo hi > "$t"; mv "$t" b.txt; cat b.txt')).toBe("hi\n");
    expect(await run("mktemp -d /tmp/x.XXXXXX")).toMatch(/^\/tmp\/x\.\w{6}\n$/);
    expect(disk.used).toBe(5);
  });

  it("has a limit of its own", async () => {
    const { disk, run } = await openDisk();
    await disk.raw.writeFile(`${HOME}/big`, "x".repeat(DISK_BYTES * 0.6));
    await run("cp big /tmp/1");
    await expect(run("cp big /tmp/2; cat big > /tmp/2")).rejects.toThrow("/tmp is full");
    await run("rm -f /tmp/2; mv big /tmp/2").catch(() => {});
    expect(await run("ls /tmp; mv /tmp/1 /tmp/3; ls /tmp")).toBe("1\n3\n");
    expect(await run("ls big")).toBe("big\n");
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
