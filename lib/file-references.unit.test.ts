import { beforeEach, describe, expect, it, vi } from "vitest";

const listActiveFilesMentioning = vi.hoisted(() => vi.fn());
vi.mock("@/lib/file-store", () => ({ listActiveFilesMentioning }));

import { filesUsing, referencedUrls } from "@/lib/file-references";

const ORIGIN = "https://app.test";
const OWN = `${ORIGIN}/api/files/my-tutor`;

describe("referencedUrls", () => {
  it("resolves the fragment, quiz and text references, relative ones against the file itself", () => {
    const yaml = `
fragment_files:
  - { id: a, url: ./shared }
  - { id: b, url: "https://app.test/api/files/other?v=2#x" }
quiz_files:
  - { id: c, url: chapter-1 }
text_files:
  - { id: d, url: "https://example.com/d.txt" }
`;
    expect(referencedUrls(yaml, OWN)).toEqual([
      `${ORIGIN}/api/files/shared`,
      `${ORIGIN}/api/files/other`,
      `${ORIGIN}/api/files/chapter-1`,
      "https://example.com/d.txt",
    ]);
  });

  it("finds a tutor's references, which sit under `prompt`", () => {
    const yaml = "prompt:\n  fragment_files:\n    - { id: a, url: shared }\n";
    expect(referencedUrls(yaml, OWN)).toEqual([`${ORIGIN}/api/files/shared`]);
  });

  it.each(["", "just text", "a: [", "fragment_files: 3", "fragment_files: [null, 1, { id: a }]"])(
    "finds nothing in %j",
    (yaml) => {
      expect(referencedUrls(yaml, OWN)).toEqual([]);
    },
  );
});

describe("filesUsing", () => {
  const file = (name: string, content: string) => ({ name, kind: "tutor", owner: "Ada", content });

  beforeEach(() => {
    listActiveFilesMentioning.mockReset();
  });

  it("keeps the files that refer to a name, not those that only mention it", async () => {
    listActiveFilesMentioning.mockResolvedValue([
      file("uses", "fragment_files: [{ id: a, url: shared }]"),
      file("mentions", "instructions: shared"),
      file("longer", "fragment_files: [{ id: a, url: shared-2 }]"),
      file("elsewhere", "fragment_files: [{ id: a, url: 'https://x.test/api/files/shared' }]"),
    ]);
    await expect(filesUsing(["shared"], ORIGIN)).resolves.toEqual([
      { name: "uses", kind: "tutor", owner: "Ada" },
    ]);
  });

  it("is undefined when the store fails", async () => {
    listActiveFilesMentioning.mockResolvedValue(undefined);
    await expect(filesUsing(["shared"], ORIGIN)).resolves.toBeUndefined();
  });
});
