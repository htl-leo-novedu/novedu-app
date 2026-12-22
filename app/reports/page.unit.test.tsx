import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `app/reports/page.tsx` is the teacher gate + the filtered reports inbox. A
// non-teacher (incl. a teacher in student mode) must get "Access denied" WITHOUT
// any list query; a teacher gets the rows rendered. The store, the session, the server
// bulk actions are mocked — this pins the gating, the filters passed to the store,
// the summary line that names them, and what the rows and the empty states show. No DB.

const isEffectiveTeacher = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
const listReports = vi.hoisted(() => vi.fn());

vi.mock("@/lib/student-mode", () => ({ isEffectiveTeacher }));
vi.mock("@/lib/session", () => ({ getSession }));
// The page also imports the store's sort-key allow-list (the ONE declaration of
// which columns `/reports` can sort by) and hands it to `parseSort`.
vi.mock("@/lib/report-store", () => ({
  listReports,
  REPORT_SORT_COLUMNS: { created: {}, code: {} },
}));
// The server bulk actions pull heavy server-only transitive imports; the page only
// forwards them as props, so a stub keeps the test hermetic.
vi.mock("@/lib/report-actions", () => ({
  markSelectedReportsResolvedAction: vi.fn(),
  reopenSelectedReportsAction: vi.fn(),
  deleteSelectedReportsAction: vi.fn(),
}));
vi.mock("next/link", () => import("@/tests/mocks/next-link"));
// The list's client parts call useRouter; a static server render has no app router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/reports",
}));

import { unpagedResult } from "@/lib/db/paging";
import ReportsPage from "./page";

const OID = "teacher-oid-1";

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    kind: "chat" as const,
    code: "abc123",
    codeNote: "My Class",
    userId: "student-oid-9",
    displayName: "Dana Student",
    reaction: "holysh" as const,
    duration: null,
    description: "Something went wrong here",
    createdAt: new Date("2026-07-20T10:00:00Z"),
    threadId: "thread-1",
    questionId: null,
    questionText: null,
    answerText: null,
    feedbackText: null,
    verdict: null,
    hadImages: false,
    resolvedAt: null,
    resolvedBy: null,
    ...overrides,
  };
}

async function renderPage(sp: Record<string, string> = {}) {
  const element = await ReportsPage({ searchParams: Promise.resolve(sp) });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  getSession.mockResolvedValue({ user: { id: OID } });
  listReports.mockResolvedValue(unpagedResult([row()]));
});

it("denies a non-teacher (or a teacher in student mode) without querying reports", async () => {
  isEffectiveTeacher.mockResolvedValue(false);
  const html = await renderPage();
  expect(html).toContain("Access denied");
  expect(listReports).not.toHaveBeenCalled();
});

describe("teacher", () => {
  beforeEach(() => {
    isEffectiveTeacher.mockResolvedValue(true);
  });

  it("renders the report rows", async () => {
    const html = await renderPage();
    expect(html).not.toContain("Access denied");
    expect(html).toContain("Dana Student");
    expect(html).toContain("My Class");
    expect(html).toContain("Showing 1–1 of 1");
    // The description is not a list column (it can be long) — it lives only
    // in the detail dialog.
    expect(html).not.toContain("Something went wrong here");
  });

  it("defaults the status filter to open and only-my-codes on (passes the session oid)", async () => {
    await renderPage();
    expect(listReports).toHaveBeenCalledTimes(1);
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ status: "open", codeCreatedBy: OID }),
    );
  });

  it("passes the reaction filter and drops only-my-codes when mine=0", async () => {
    await renderPage({ reaction: "bad", mine: "0" });
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ status: "open", reaction: "bad", codeCreatedBy: undefined }),
    );
  });

  it("ignores an unknown reaction value", async () => {
    await renderPage({ reaction: "nonsense" });
    expect(listReports).toHaveBeenCalledWith(expect.objectContaining({ reaction: undefined }));
  });

  it("asks the store for the first page at the default size", async () => {
    await renderPage();
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ paging: { page: 1, pageSize: 20 } }),
    );
  });

  it("passes ?page= and a clamped ?size= down to the store", async () => {
    await renderPage({ page: "3", size: "1000" });
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ paging: { page: 3, pageSize: 100 } }),
    );
  });

  it("passes a valid ?sort= down to the store and ignores an unknown key", async () => {
    await renderPage({ sort: "-created" });
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ sort: { key: "created", dir: "desc" } }),
    );

    await renderPage({ sort: "bogus" });
    expect(listReports).toHaveBeenLastCalledWith(expect.objectContaining({ sort: undefined }));
  });

  const text = (html: string) => html.replace(/<[^>]+>/g, "");

  it("names the two default filters, which are no set filter", async () => {
    const plain = text(await renderPage());
    expect(plain).toContain("1 report·Codes: mine·Status: open");
    expect(plain).not.toContain("Clear all");
  });

  it("reads a default spelled out in the URL as the default", async () => {
    const plain = text(await renderPage({ status: "open", mine: "1" }));
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ status: "open", codeCreatedBy: OID }),
    );
    expect(plain).not.toContain("Clear all");
  });

  it("names every applied filter and clears them all, keeping the sort", async () => {
    const html = await renderPage({
      status: "all",
      reaction: "holysh",
      mine: "0",
      q: "wild",
      sort: "code",
    });
    expect(listReports).toHaveBeenCalledWith(
      expect.objectContaining({ status: "all", reaction: "holysh", search: "wild" }),
    );
    expect(text(html)).toContain(
      "Codes: all·Status: all·Reaction: Holy sh..·Search: “wild”·Clear all",
    );
    expect(html).toContain('href="/reports?sort=code"');
  });

  it("shows a technical problem with its duration", async () => {
    listReports.mockResolvedValue(
      unpagedResult([row({ kind: "problem", reaction: null, duration: "1d", threadId: null })]),
    );
    const plain = text(await renderPage());
    expect(plain).toContain("technical problem");
    expect(plain).toContain("1 day");
  });

  it("marks an open urgent report with the stripe, and no other", async () => {
    const stripe = "border-l-red-700";
    expect(await renderPage()).toContain(stripe);
    listReports.mockResolvedValue(
      unpagedResult([row({ resolvedAt: new Date() }), row({ id: "2", reaction: "bad" })]),
    );
    expect(await renderPage({ status: "all" })).not.toContain(stripe);
  });

  it("tells an empty inbox from a filter that matches nothing", async () => {
    listReports.mockResolvedValue(unpagedResult([]));
    const empty = await renderPage();
    expect(empty).toContain("No open reports.");
    expect(empty).toContain('href="/reports?mine=0"');

    // All codes widens the inbox: still empty, and nothing left to widen.
    const all = await renderPage({ mine: "0" });
    expect(all).toContain("No open reports.");
    expect(all).not.toContain("Show all codes");

    expect(await renderPage({ reaction: "good" })).toContain("No reports match your filter.");
  });

  it("shows the unavailable notice when the store errors", async () => {
    listReports.mockResolvedValue(undefined);
    const html = await renderPage();
    expect(html).toContain("Reports temporarily unavailable");
  });
});
