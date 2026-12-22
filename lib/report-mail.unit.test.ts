import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mailConfig = vi.hoisted(() => vi.fn());
const sendMail = vi.hoisted(() => vi.fn());
const hasRecentReport = vi.hoisted(() => vi.fn());
const getReportRecipient = vi.hoisted(() => vi.fn());
const emitEvent = vi.hoisted(() => vi.fn());
const recordError = vi.hoisted(() => vi.fn());

vi.mock("@/lib/mail", () => ({ mailConfig, sendMail }));
vi.mock("@/lib/report-store", () => ({ hasRecentReport, getReportRecipient }));
vi.mock("@/lib/telemetry", () => ({ emitEvent, recordError }));

import { isReportMailDue, sendReportMail } from "@/lib/report-mail";

const TEACHER = "teacher@example.test";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("CODE_ORIGIN", "https://novedu.test");
  vi.useFakeTimers({ now: new Date("2026-12-22T19:05:00Z") });
  mailConfig.mockReturnValue({ kind: "on" });
  sendMail.mockResolvedValue(undefined);
  getReportRecipient.mockResolvedValue({ email: TEACHER, note: "Linked\n lists", module: "quiz" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("isReportMailDue", () => {
  it("is due only without a recent report of the same sort", async () => {
    hasRecentReport.mockResolvedValueOnce(false);
    await expect(isReportMailDue("C1", "problem")).resolves.toBe(true);
    expect(hasRecentReport).toHaveBeenCalledWith("C1", "problem");
    hasRecentReport.mockResolvedValueOnce(true);
    await expect(isReportMailDue("C1", "problem")).resolves.toBe(false);
  });

  it.each(["off", "invalid"])("is never due while mail is %s", async (kind) => {
    mailConfig.mockReturnValue({ kind });
    await expect(isReportMailDue("C1", "chat")).resolves.toBe(false);
    expect(hasRecentReport).not.toHaveBeenCalled();
  });
});

describe("sendReportMail", () => {
  it("tells the teacher about a technical problem, in Vienna time", async () => {
    await sendReportMail({ code: "C1", kind: "problem", duration: "1h" });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0]?.[0];
    expect(mail).toMatchObject({
      to: TEACHER,
      subject: "Novedu: technical problem in Linked lists",
    });
    for (const line of [
      "Activity: Linked lists",
      "Type: quiz",
      "Code: C1",
      "Lasting for: 1 hour",
      "https://novedu.test/reports",
    ]) {
      expect(mail.text.split("\n")).toContain(line);
    }
    expect(mail.text).toMatch(/Reported: 22 Dec 2026, 20:05/);
  });

  it("names the reaction of a report on an AI answer, and the code when there is no note", async () => {
    getReportRecipient.mockResolvedValue({ email: TEACHER, note: "", module: "tutor" });
    await sendReportMail({ code: "C1", kind: "chat", reaction: "holysh" });
    const mail = sendMail.mock.calls[0]?.[0];
    expect(mail.subject).toBe("Novedu: report in C1");
    expect(mail.text).toContain("Reaction: Holy sh..");
    expect(mail.text).not.toContain("Activity:");
  });

  it.each([
    ["an unknown recipient", undefined],
    ["an Entra placeholder", { email: "x@entra.invalid", note: "", module: "tutor" }],
    ["a demo persona", { email: "x@demo.novedu.invalid", note: "", module: "tutor" }],
  ])("sends nothing to %s", async (_name, recipient) => {
    getReportRecipient.mockResolvedValue(recipient);
    await sendReportMail({ code: "C1", kind: "chat", reaction: "bad" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(recordError).not.toHaveBeenCalled();
  });

  it("survives a failed mail and reports it without the address", async () => {
    sendMail.mockRejectedValue(new Error("Mail: the service answered HTTP 429"));
    await expect(
      sendReportMail({ code: "C1", kind: "chat", reaction: "bad" }),
    ).resolves.toBeUndefined();
    expect(JSON.stringify(recordError.mock.calls)).not.toContain(TEACHER);
    expect(recordError).toHaveBeenCalledTimes(1);
    expect(emitEvent).not.toHaveBeenCalled();
  });
});
