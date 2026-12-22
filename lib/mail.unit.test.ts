import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getToken = vi.hoisted(() => vi.fn());
vi.mock("@/lib/azure-credential", () => ({ buildMailCredential: () => ({ getToken }) }));

import { mailConfig, sendMail } from "@/lib/mail";

const ENDPOINT = "https://mail-test.europe.communication.azure.com";
const SENDER = "sender@example.test";

describe("mailConfig", () => {
  it("is off without settings and on with both", () => {
    expect(mailConfig({})).toEqual({ kind: "off" });
    expect(mailConfig({ NOVEDU_MAIL_ENDPOINT: "", NOVEDU_MAIL_SENDER: " " })).toEqual({
      kind: "off",
    });
    expect(
      mailConfig({ NOVEDU_MAIL_ENDPOINT: `${ENDPOINT}/`, NOVEDU_MAIL_SENDER: SENDER }),
    ).toEqual({ kind: "on", endpoint: ENDPOINT, sender: SENDER });
  });

  it.each([
    ["no sender", ENDPOINT, "", "NOVEDU_MAIL_SENDER"],
    ["no endpoint", "", SENDER, "NOVEDU_MAIL_ENDPOINT"],
    ["plain http", ENDPOINT.replace("https", "http"), SENDER, "NOVEDU_MAIL_ENDPOINT"],
    ["another host", "https://communication.azure.com.evil.test", SENDER, "NOVEDU_MAIL_ENDPOINT"],
    ["no URL", "mail", SENDER, "NOVEDU_MAIL_ENDPOINT"],
  ])("is invalid with %s and names the variable", (_name, endpoint, sender, variable) => {
    expect(mailConfig({ NOVEDU_MAIL_ENDPOINT: endpoint, NOVEDU_MAIL_SENDER: sender })).toEqual({
      kind: "invalid",
      problem: expect.stringContaining(variable),
    });
  });
});

describe("sendMail", () => {
  const fetchMock = vi.fn();
  const mail = { to: "teacher@example.test", subject: "Hello", text: "Body" };

  beforeEach(() => {
    vi.stubEnv("NOVEDU_MAIL_ENDPOINT", ENDPOINT);
    vi.stubEnv("NOVEDU_MAIL_SENDER", SENDER);
    vi.stubGlobal("fetch", fetchMock);
    getToken.mockResolvedValue({ token: "entra-token", expiresOnTimestamp: 0 });
    fetchMock.mockResolvedValue(new Response("{}", { status: 202 }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("posts the mail with an Entra token", async () => {
    await sendMail(mail);
    expect(getToken).toHaveBeenCalledWith("https://communication.azure.com/.default");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${ENDPOINT}/emails:send?api-version=2023-03-31`);
    expect(init.headers).toMatchObject({ Authorization: "Bearer entra-token" });
    expect(JSON.parse(init.body as string)).toEqual({
      senderAddress: SENDER,
      recipients: { to: [{ address: mail.to }] },
      content: { subject: "Hello", plainText: "Body" },
    });
  });

  it("throws the status of a refusal, never the response body", async () => {
    fetchMock.mockResolvedValue(new Response(`bad address ${mail.to}`, { status: 429 }));
    await expect(sendMail(mail)).rejects.toThrow(/^Mail: the service answered HTTP 429$/);
  });

  it("sends nothing, not even a token request, when mail is off", async () => {
    vi.stubEnv("NOVEDU_MAIL_ENDPOINT", "");
    await expect(sendMail(mail)).rejects.toThrow("not configured");
    expect(getToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
