import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import "@/app/globals.css";

vi.mock("next/link", () => import("@/tests/mocks/next-link"));

import { MediaNotice } from "@/components/media-notice";
import { MAX_IMAGES_PER_ANSWER } from "@/lib/answer-images";
import { ChatRejectedError } from "./chat-transport";
import { NoveduChat } from "./novedu-chat";

// Novedu's own chat against a scripted transport: what a stream of UI message
// chunks looks like on screen, and how the chat answers a rejection, a failed
// turn and a retry. No server; the route has its own suite (app/api/chat/).

const HEADERS = { "x-code": "a1b2c3d4e5", "x-thread-token": "t" };

/** A one-pixel PNG. */
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

type Send = Parameters<ChatTransport<UIMessage>["sendMessages"]>[0];

/** A transport whose replies the test scripts, one chunk list (or error) per call. */
function scriptedTransport(...replies: Array<UIMessageChunk[] | Error>) {
  const calls: Send[] = [];
  let gate: Promise<void> = Promise.resolve();
  const transport: ChatTransport<UIMessage> & { calls: Send[]; hold: () => () => void } = {
    calls,
    /** Holds the next reply's end until the returned function runs. */
    hold() {
      let release = () => {};
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    async sendMessages(options) {
      calls.push(options);
      const reply = replies.shift() ?? [];
      if (reply instanceof Error) throw reply;
      const wait = gate;
      return new ReadableStream<UIMessageChunk>({
        async start(controller) {
          options.abortSignal?.addEventListener("abort", () =>
            controller.error(new DOMException("Stopped", "AbortError")),
          );
          const last = reply.at(-1);
          for (const chunk of reply.slice(0, -1)) controller.enqueue(chunk);
          await wait;
          if (last) controller.enqueue(last);
          controller.close();
        },
      });
    },
    async reconnectToStream() {
      return null;
    },
  };
  return transport;
}

function textReply(text: string, id = "a1"): UIMessageChunk[] {
  return [
    { type: "start", messageId: id },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
    { type: "finish" },
  ];
}

const restored: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Earlier question" }] },
  { id: "a1", role: "assistant", parts: [{ type: "text", text: "Earlier **answer**" }] },
];

function renderChat(
  transport: ChatTransport<UIMessage>,
  props: Partial<Parameters<typeof NoveduChat>[0]> = {},
) {
  return render(
    <div style={{ height: 600, display: "flex" }}>
      <NoveduChat
        threadId={crypto.randomUUID()}
        headers={HEADERS}
        transport={transport}
        origin="test chat"
        {...props}
      />
    </div>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("sending and streaming", () => {
  test("sends the draft, shows Generating while it runs, then the rendered reply", async () => {
    const transport = scriptedTransport(textReply("Here is **bold**"));
    const release = transport.hold();
    const screen = await renderChat(transport);

    await screen.getByTestId("chat-input").fill("What is 2+2?");
    await screen.getByTestId("chat-send").click();

    await expect.element(screen.getByTestId("chat-user-message")).toHaveTextContent("What is 2+2?");
    await expect.element(screen.getByTestId("chat-generating-note")).toBeVisible();
    await expect.element(screen.getByTestId("chat-stop")).toBeVisible();
    release();

    const reply = screen.getByTestId("chat-assistant-message");
    await expect.element(reply.getByText("bold")).toBeVisible();
    expect(reply.element().querySelector("strong")?.textContent).toBe("bold");
    await expect.element(screen.getByTestId("chat-generating-note")).not.toBeInTheDocument();
    await expect.element(screen.getByTestId("chat-input")).toHaveValue("");

    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]?.trigger).toBe("submit-message");
    expect(transport.calls[0]?.messages.at(-1)?.parts).toEqual([
      { type: "text", text: "What is 2+2?" },
    ]);
  });

  test("Enter sends, Shift+Enter makes a new line", async () => {
    const transport = scriptedTransport(textReply("ok"));
    const screen = await renderChat(transport);
    await screen.getByTestId("chat-input").click();
    await userEvent.keyboard("line one{Shift>}{Enter}{/Shift}line two");
    expect(transport.calls).toHaveLength(0);
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByTestId("chat-assistant-message")).toHaveTextContent("ok");
    expect(transport.calls[0]?.messages.at(-1)?.parts).toEqual([
      { type: "text", text: "line one\nline two" },
    ]);
  });

  test("does not send an empty draft", async () => {
    const transport = scriptedTransport();
    const screen = await renderChat(transport);
    await expect.element(screen.getByTestId("chat-send")).toBeDisabled();
  });
});

describe("Stop", () => {
  test("ends the wait, keeps what arrived, and the next message goes out", async () => {
    const transport = scriptedTransport(textReply("First half"), textReply("Second reply", "a2"));
    transport.hold();
    const screen = await renderChat(transport);
    await screen.getByTestId("chat-input").fill("One");
    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByText("First half")).toBeVisible();

    await screen.getByTestId("chat-stop").click();
    await expect.element(screen.getByTestId("chat-generating-note")).not.toBeInTheDocument();
    await expect.element(screen.getByText("First half")).toBeVisible();
    await expect.element(screen.getByTestId("chat-error")).not.toBeInTheDocument();

    transport.hold()();
    await screen.getByTestId("chat-input").fill("Two");
    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByText("Second reply")).toBeVisible();
  });
});

describe("photos", () => {
  const PNG = Uint8Array.from(atob(PIXEL.slice(PIXEL.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  const photo = (name: string) => new File([PNG], name, { type: "image/png" });

  test("a photo can be removed, and goes out without a text", async () => {
    const transport = scriptedTransport(textReply("Nice"));
    const screen = await renderChat(transport, { photos: true });
    const picked = screen.getByTestId("chat-pending-photo");
    await screen.getByTestId("chat-photo-input").upload([photo("a.png"), photo("b.png")]);
    await expect.poll(() => picked.elements().length).toBe(2);
    await screen.getByRole("button", { name: "Remove photo" }).first().click();
    await expect.poll(() => picked.elements().length).toBe(1);

    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByText("Nice")).toBeVisible();
    expect(picked.elements()).toHaveLength(0);
    expect(transport.calls[0]?.messages.at(-1)?.parts).toEqual([
      expect.objectContaining({ type: "file", url: expect.stringMatching(/^data:image\//) }),
    ]);
  });

  test("a file that is no photo, and photos over the limit, are named in a notice", async () => {
    const screen = await renderChat(scriptedTransport(), { photos: true });
    const input = screen.getByTestId("chat-photo-input");
    await input.upload(new File(["not an image"], "notes.txt", { type: "text/plain" }));
    const notice = screen.getByRole("alert");
    await expect.element(notice).toMatchTextContent("notes.txt: This file could not be opened");
    await expect.element(screen.getByTestId("chat-send")).toBeDisabled();

    const tooMany = Array.from({ length: MAX_IMAGES_PER_ANSWER + 1 }, (_, i) => photo(`${i}.png`));
    await input.upload(tooMany);
    await expect
      .element(notice)
      .toMatchTextContent(`At most ${MAX_IMAGES_PER_ANSWER} photos per message.`);
    await expect
      .poll(() => screen.getByTestId("chat-pending-photo").elements().length)
      .toBe(MAX_IMAGES_PER_ANSWER);
    await expect.element(screen.getByRole("button", { name: "Add a photo" })).toBeDisabled();
  });
});

describe("scrolling", () => {
  test("messages, note and input line up beside a scrollbar that takes up width", async () => {
    const style = document.createElement("style");
    style.textContent = "::-webkit-scrollbar { width: 15px; }";
    document.head.append(style);
    try {
      const long = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n");
      const screen = await renderChat(scriptedTransport(), {
        initialMessages: [{ id: "a1", role: "assistant", parts: [{ type: "text", text: long }] }],
        composerNote: <MediaNotice compact />,
      });
      const list = screen.getByTestId("chat-messages").element() as HTMLElement;
      expect(list.offsetWidth - list.clientWidth).toBe(15);
      const left = (el: Element | null | undefined) => el?.getBoundingClientRect().left;
      const message = left(screen.getByTestId("chat-assistant-message").element());
      expect(left(screen.getByRole("link", { name: "My Media" }).element().parentElement)).toBe(
        message,
      );
      expect(left(screen.getByTestId("chat-input").element().parentElement)).toBe(message);
    } finally {
      style.remove();
    }
  });

  test("a reader who scrolls up while a reply streams stays there", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n");
    // Held back by the transport: the reply's last chunk, a text.
    const transport = scriptedTransport([
      { type: "start", messageId: "a1" },
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: long },
      { type: "text-delta", id: "t", delta: "\n\nThe end" },
    ]);
    const release = transport.hold();
    const screen = await renderChat(transport);
    await screen.getByTestId("chat-input").fill("Tell me a lot");
    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByText("Line 59")).toBeInViewport();

    const list = screen.getByTestId("chat-messages").element();
    const scrolled = new Promise((resolve) =>
      list.addEventListener("scroll", resolve, { once: true }),
    );
    list.scrollTop = 0;
    await scrolled;
    release();
    await expect.element(screen.getByText("The end")).toBeInTheDocument();
    expect(list.scrollTop).toBe(0);
  });

  test("a reader who scrolled up sees their own new message", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n");
    const screen = await renderChat(scriptedTransport(textReply("Short reply", "a2")), {
      initialMessages: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Earlier question" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: long }] },
      ],
    });
    const list = screen.getByTestId("chat-messages").element();
    expect(list.scrollTop).toBeGreaterThan(0);
    list.scrollTop = 0;
    await expect.element(screen.getByText("Earlier question")).toBeInViewport();

    await screen.getByTestId("chat-input").fill("One more thing");
    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByText("One more thing")).toBeInViewport();
    await expect.element(screen.getByText("Short reply")).toBeInViewport();
  });
});

describe("restored conversations and the welcome screen", () => {
  test("shows the restored messages and no welcome", async () => {
    const screen = await renderChat(scriptedTransport(), {
      initialMessages: restored,
      welcome: () => <p>Welcome!</p>,
    });
    await expect.element(screen.getByText("Earlier question")).toBeVisible();
    await expect.element(screen.getByText("answer")).toBeVisible();
    await expect.element(screen.getByText("Welcome!")).not.toBeInTheDocument();
  });

  test("an empty thread shows the welcome, which can fill the input", async () => {
    const screen = await renderChat(scriptedTransport(), {
      welcome: (fill) => (
        <button type="button" onClick={() => fill("An example")}>
          Example
        </button>
      ),
    });
    await screen.getByRole("button", { name: "Example" }).click();
    await expect.element(screen.getByTestId("chat-input")).toHaveValue("An example");
  });
});

describe("parts", () => {
  test("a student's photo opens larger in the lightbox", async () => {
    const screen = await renderChat(scriptedTransport(), {
      initialMessages: [
        {
          id: "u1",
          role: "user",
          parts: [{ type: "file", mediaType: "image/png", url: PIXEL }],
        },
      ],
    });
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "View larger image" }).click();
    const dialog = screen.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByRole("img")).toHaveAttribute("src", PIXEL);
  });

  test("a reasoning part is a collapsed Thinking block", async () => {
    const screen = await renderChat(
      scriptedTransport([
        { type: "start", messageId: "a1" },
        { type: "reasoning-start", id: "r" },
        { type: "reasoning-delta", id: "r", delta: "Let me think" },
        { type: "reasoning-end", id: "r" },
        ...textReply("Answer").slice(1),
      ]),
    );
    await screen.getByTestId("chat-input").fill("Q");
    await screen.getByTestId("chat-send").click();
    const reasoning = screen.getByTestId("chat-reasoning");
    await expect.element(reasoning).toBeVisible();
    await expect.element(reasoning).not.toHaveAttribute("open");
    await expect.element(screen.getByText("Answer")).toBeVisible();
  });

  test("a tripwire part shows the block notice and nothing else", async () => {
    const screen = await renderChat(
      scriptedTransport([
        { type: "start", messageId: "a1" },
        {
          type: "data-tripwire",
          data: { reason: "Diese Nachricht wurde blockiert.\n\nThis message was blocked." },
        },
        { type: "finish" },
      ]),
    );
    await screen.getByTestId("chat-input").fill("bad");
    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByTestId("block-notice")).toBeVisible();
    await expect.element(screen.getByText("This message was blocked.")).toBeVisible();
  });

  test("a tool part renders through its renderer; others show nothing", async () => {
    const screen = await renderChat(
      scriptedTransport([
        { type: "start", messageId: "a1" },
        { type: "tool-input-available", toolCallId: "c1", toolName: "board", input: { n: 1 } },
        { type: "tool-output-available", toolCallId: "c1", output: { ok: true } },
        { type: "tool-input-available", toolCallId: "c2", toolName: "other", input: {} },
        { type: "tool-output-available", toolCallId: "c2", output: "secret output" },
        ...textReply("Drawn").slice(1),
      ]),
      {
        toolRenderers: {
          board: ({ part }) => <span data-testid="board-renderer">{part.state}</span>,
        },
      },
    );
    await screen.getByTestId("chat-input").fill("draw");
    await screen.getByTestId("chat-send").click();
    await expect
      .element(screen.getByTestId("board-renderer"))
      .toHaveTextContent("output-available");
    await expect.element(screen.getByText("Drawn")).toBeVisible();
    await expect.element(screen.getByText("secret output")).not.toBeInTheDocument();
  });
});

describe("errors", () => {
  test("a rejection shows the route's message and no Retry", async () => {
    const screen = await renderChat(
      scriptedTransport(new ChatRejectedError(403, "This code is not valid.")),
    );
    await screen.getByTestId("chat-input").fill("Q");
    await screen.getByTestId("chat-send").click();
    const alert = screen.getByTestId("chat-error");
    await expect.element(alert).toHaveTextContent("This code is not valid.");
    await expect.element(alert.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  test("a failed turn shows a fixed line, and Retry re-sends as a regeneration", async () => {
    const transport = scriptedTransport(
      [
        { type: "start", messageId: "a1" },
        { type: "error", errorText: "The reply could not be completed." },
      ],
      textReply("Second try"),
    );
    const screen = await renderChat(transport);
    await screen.getByTestId("chat-input").fill("Q");
    await screen.getByTestId("chat-send").click();

    const alert = screen.getByTestId("chat-error");
    await expect.element(alert.getByText("Something went wrong with this reply.")).toBeVisible();
    await alert.getByRole("button", { name: "Retry" }).click();

    await expect.element(screen.getByText("Second try")).toBeVisible();
    await expect.element(screen.getByTestId("chat-error")).not.toBeInTheDocument();
    expect(transport.calls[1]?.trigger).toBe("regenerate-message");
    expect(screen.getByTestId("chat-user-message").elements()).toHaveLength(1);
  });

  test("a 5xx rejection can be retried", async () => {
    const screen = await renderChat(
      scriptedTransport(new ChatRejectedError(500, "The reply could not be completed.")),
    );
    await screen.getByTestId("chat-input").fill("Q");
    await screen.getByTestId("chat-send").click();
    await expect.element(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});

test("uses the podcast progress label while the tool input streams", async () => {
  const transport = scriptedTransport([
    { type: "start", messageId: "podcast" },
    { type: "tool-input-start", toolCallId: "c1", toolName: "create_media" },
    { type: "tool-input-delta", toolCallId: "c1", inputTextDelta: '{"title":"Test' },
    { type: "finish" },
  ]);
  const release = transport.hold();
  const screen = await renderChat(transport, {
    toolProgress: { create_media: "Writing your podcast…" },
  });
  await screen.getByTestId("chat-input").fill("A podcast please");
  await screen.getByTestId("chat-send").click();
  await expect
    .element(screen.getByTestId("chat-generating-note"))
    .toHaveTextContent("Writing your podcast…");
  release();
  await expect.element(screen.getByTestId("chat-generating-note")).not.toBeInTheDocument();
});
