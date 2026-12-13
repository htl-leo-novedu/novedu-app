import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { ComprehensionPublic, ResolvedQuizQuestion } from "@/lib/quiz-types";
import { FAKE_RECORDING_BASE64 } from "@/lib/speech/fake-recording";
import type { LoadAudioResult } from "@/lib/speech/quiz-audio";
import "@/app/globals.css";
import { QuestionPresentation } from "./question-presentation";

// The question as students and the teacher's preview see it, with a real MP3 in a real
// <audio> element. The quiz around it is tested in
// app/[code]/_quiz/quiz-runner.browser.test.tsx.

const mp3 = Uint8Array.from(atob(FAKE_RECORDING_BASE64), (char) => char.charCodeAt(0));
const ready = (): LoadAudioResult => ({ status: "ready", audio: mp3 });

const loadAudio = vi.fn<(questionId: string) => Promise<LoadAudioResult>>();
const revoke = vi.spyOn(URL, "revokeObjectURL");

const TRANSCRIPT = [
  { speaker: "Mia", text: "Wo bist du?" },
  { speaker: "Klaus", text: "Hier!" },
];
const material = (modes: ComprehensionPublic["modes"]): ComprehensionPublic => ({
  modes,
  language: "de-DE",
  ...(modes.some((mode) => mode !== "listen") ? { transcript: TRANSCRIPT } : {}),
});

function Question(props: Partial<ResolvedQuizQuestion>) {
  const [revealed, setRevealed] = useState(false);
  return (
    <QuestionPresentation
      question={{ id: "ch1/q", question: "What **happened**?", imageInput: false, ...props }}
      revealed={revealed}
      onReveal={() => setRevealed(true)}
      loadAudio={loadAudio}
    />
  );
}

const player = () => document.querySelector("audio");
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000 });

beforeEach(() => {
  loadAudio.mockImplementation(async () => ready());
});

test("a plain question with an image is visible at once", async () => {
  const screen = await render(
    <Question
      image={{
        url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        alt: "A ticket",
      }}
    />,
  );
  await expect.element(screen.getByText("happened")).toBeVisible();
  expect(screen.getByRole("button", { name: "View larger image" }).query()).not.toBeNull();
  expect(screen.getByRole("button", { name: "Show question" }).query()).toBeNull();
});

test("the question and its image are not rendered before Show question, which then has the focus", async () => {
  const screen = await render(
    <Question
      title="At the cinema"
      comprehension={material(["read"])}
      image={{
        url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        alt: "A ticket",
      }}
    />,
  );
  await expect.element(screen.getByRole("heading", { name: "At the cinema" })).toBeVisible();
  expect(document.body.textContent).not.toContain("happened");
  expect(document.querySelector("img")).toBeNull();

  screen.getByRole("button", { name: "Show question" }).element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("region", { name: "Question" })).toHaveFocus();
  await expect.element(screen.getByText("happened")).toBeVisible();
  await expect.element(screen.getByText(/Wo bist du/)).toBeVisible();
  expect(document.querySelector("img")).not.toBeNull();
});

test("a text to read has neither a player nor a mode choice", async () => {
  const screen = await render(<Question comprehension={material(["read"])} />);
  await expect.element(screen.getByText(/Wo bist du/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Play" }).query()).toBeNull();
  expect(screen.getByRole("radio").query()).toBeNull();
  expect(screen.getByText(/synthetic/).query()).toBeNull();
});

test("the modes keep the author's order, start with the first, and work by keyboard", async () => {
  const screen = await render(<Question comprehension={material(["both", "listen", "read"])} />);
  const radios = screen.getByRole("radio").elements() as HTMLInputElement[];
  expect(radios.map((radio) => radio.value)).toEqual(["both", "listen", "read"]);
  expect(radios[0]?.checked).toBe(true);
  const transcript = screen.getByText(/Wo bist du/);
  const play = screen.getByRole("button", { name: "Play" });
  await expect.element(transcript).toBeVisible();
  await expect.element(transcript).toMatchTextContent("Mia: Wo bist du?");
  expect(transcript.element().closest("[lang]")?.getAttribute("lang")).toBe("de-DE");
  await expect.element(play).toBeVisible();

  radios[0]?.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(radios[1]?.checked).toBe(true);
  expect(transcript.query()).toBeNull();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(transcript).toBeVisible();
  expect(play.query()).toBeNull();
});

test("Play downloads once, announces the wait, plays, and replays without a second download", async () => {
  const answer = Promise.withResolvers<LoadAudioResult>();
  loadAudio.mockReturnValueOnce(answer.promise);
  const screen = await render(<Question comprehension={material(["listen"])} />);
  expect(loadAudio).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Play" }).click();
  await expect.element(screen.getByRole("status")).toMatchTextContent("Loading audio");
  // aria-disabled: still focusable, but a second click does nothing.
  (screen.getByRole("button", { name: /Loading/ }).element() as HTMLButtonElement).click();
  expect(loadAudio).toHaveBeenCalledExactlyOnceWith("ch1/q");

  answer.resolve(ready());
  await until(() => expect(player()?.paused).toBe(false));
  expect(player()?.controls).toBe(true);
  expect(document.activeElement).toBe(player());
  await expect.element(screen.getByText(/synthetic/)).toBeVisible();

  await until(() => expect(player()?.ended).toBe(true));
  await player()?.play();
  expect(player()?.paused).toBe(false);
  expect(loadAudio).toHaveBeenCalledTimes(1);
});

test("Listen and Both keep playing, Read pauses and nothing starts by itself again", async () => {
  const screen = await render(<Question comprehension={material(["listen", "read", "both"])} />);
  const choose = (name: string) => screen.getByText(name, { exact: true }).click();
  await screen.getByRole("button", { name: "Play" }).click();
  await until(() => expect(player()?.paused).toBe(false));
  const element = player() as HTMLAudioElement;
  element.loop = true;

  await choose("Both");
  expect(element.paused).toBe(false);
  await choose("Read");
  expect(element.paused).toBe(true);
  await choose("Listen");
  expect(player()).toBe(element);
  expect(element.paused).toBe(true);
});

test("a download that arrives after switching to Read does not start playing", async () => {
  const answer = Promise.withResolvers<LoadAudioResult>();
  loadAudio.mockReturnValueOnce(answer.promise);
  const screen = await render(<Question comprehension={material(["listen", "read"])} />);
  await screen.getByRole("button", { name: "Play" }).click();
  await screen.getByText("Read", { exact: true }).click();
  await screen.getByText("Listen", { exact: true }).click();
  answer.resolve(ready());
  await until(() => expect(player()?.readyState).toBeGreaterThan(0));
  expect(player()?.paused).toBe(true);
});

test("leaving the question stops the player, frees the recording and ignores a late download", async () => {
  const screen = await render(<Question comprehension={material(["listen"])} />);
  await screen.getByRole("button", { name: "Play" }).click();
  await until(() => expect(player()?.paused).toBe(false));
  const element = player() as HTMLAudioElement;
  await cleanup();
  expect(element.paused).toBe(true);
  expect(revoke).toHaveBeenCalledWith(element.src);

  const create = vi.spyOn(URL, "createObjectURL");
  const answer = Promise.withResolvers<LoadAudioResult>();
  loadAudio.mockReturnValueOnce(answer.promise);
  const again = await render(<Question comprehension={material(["listen"])} />);
  await again.getByRole("button", { name: "Play" }).click();
  await cleanup();
  answer.resolve(ready());
  await answer.promise;
  expect(create).not.toHaveBeenCalled();
});

test.each([
  [["listen"], false],
  [["both"], true],
] as const)(
  "with the modes %j a missing recording is explained, can be retried, and blocks nothing",
  async (modes, textVisible) => {
    loadAudio.mockResolvedValueOnce({ status: "missing" });
    const screen = await render(<Question comprehension={material([...modes])} />);
    await screen.getByRole("button", { name: "Play" }).click();
    await expect
      .element(screen.getByText("Audio is not available yet. Please let your teacher know."))
      .toBeVisible();
    expect(document.body.textContent?.includes("Wo bist du?")).toBe(textVisible);

    await screen.getByRole("button", { name: "Try again" }).click();
    await until(() => expect(player()?.paused).toBe(false));
    await screen.getByRole("button", { name: "Show question" }).click();
    await expect.element(screen.getByText("happened")).toBeVisible();
  },
);

test("a failed download shows the reason and can be retried", async () => {
  loadAudio
    .mockResolvedValueOnce({ status: "error", message: "The quiz has ended." })
    .mockRejectedValueOnce(new Error("offline"));
  const screen = await render(<Question comprehension={material(["listen"])} />);
  await screen.getByRole("button", { name: "Play" }).click();
  await expect.element(screen.getByRole("alert")).toMatchTextContent("The quiz has ended.");
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.element(screen.getByRole("alert")).toMatchTextContent("could not be loaded");
  await expect.element(screen.getByRole("button", { name: "Try again" })).toBeVisible();
});
