import { beforeEach, describe, expect, it, vi } from "vitest";

const ownsTutorThread = vi.hoisted(() => vi.fn());
const readAnonymousFlag = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tutor-history-store", () => ({ ownsTutorThread }));
vi.mock("@/lib/file-validators", () => ({ readAnonymousFlag }));

import {
  historyEnabled,
  ownerMayReopen,
  TUTOR_RESUME_IDLE_MS,
  withinResumeWindow,
} from "@/lib/tutor-history-gate";

// The resume rule of the resume action.

const MINUTE = 60 * 1000;
const NOW = new Date("2026-10-09T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE);

describe("withinResumeWindow", () => {
  it("is a one-hour limit", () => {
    expect(TUTOR_RESUME_IDLE_MS).toBe(60 * MINUTE);
  });

  it("59 minutes yes, 60 and 61 min no", () => {
    expect(withinResumeWindow(ago(59), NOW)).toBe(true);
    expect(withinResumeWindow(ago(60), NOW)).toBe(false);
    expect(withinResumeWindow(ago(61), NOW)).toBe(false);
  });
});

describe("historyEnabled (both copies of the anonymous flag)", () => {
  it.each([
    [false, false, true],
    [false, true, false],
    [true, false, false],
    [true, true, false],
  ])("frozen %s, live %s → %s", (frozen, live, expected) => {
    expect(historyEnabled(frozen, live)).toBe(expected);
  });
});

describe("ownerMayReopen (past the limit)", () => {
  const INPUT = {
    code: "c0de",
    frozenAnonymous: false,
    fileUrl: "https://e/t.yaml",
    userId: "student-1",
    threadId: "t-1",
  };

  beforeEach(() => {
    ownsTutorThread.mockReset().mockResolvedValue(true);
    readAnonymousFlag.mockReset().mockResolvedValue({ anonymous: false, definitive: true });
  });

  it("allows the owner on a history-enabled code", async () => {
    expect(await ownerMayReopen(INPUT)).toBe(true);
    expect(ownsTutorThread).toHaveBeenCalledWith("student-1", "c0de", "t-1");
  });

  it("refuses without an ownership row, or when the lookup fails", async () => {
    ownsTutorThread.mockResolvedValue(false);
    expect(await ownerMayReopen(INPUT)).toBe(false);
    ownsTutorThread.mockResolvedValue(undefined);
    expect(await ownerMayReopen(INPUT)).toBe(false);
  });

  it("refuses a frozen-anonymous code without reading anything", async () => {
    expect(await ownerMayReopen({ ...INPUT, frozenAnonymous: true })).toBe(false);
    expect(readAnonymousFlag).not.toHaveBeenCalled();
    expect(ownsTutorThread).not.toHaveBeenCalled();
  });

  it("refuses a live-anonymous or unreadable YAML", async () => {
    readAnonymousFlag.mockResolvedValue({ anonymous: true, definitive: false });
    expect(await ownerMayReopen(INPUT)).toBe(false);
    expect(ownsTutorThread).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    readAnonymousFlag.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await ownerMayReopen(INPUT)).toBe(false);
  });
});
