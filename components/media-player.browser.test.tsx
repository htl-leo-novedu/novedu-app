import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import { MediaPlayer } from "./media-player";

afterEach(() => {
  vi.restoreAllMocks();
});
const fetchMediaAudio = vi.hoisted(() => vi.fn());
vi.mock("@/lib/media-actions", () => ({ fetchMediaAudio }));

test("Play and Download share a transfer and a Blob, retained on refresh and revoked on removal", async () => {
  const bytes = Promise.withResolvers<Uint8Array>();
  fetchMediaAudio.mockReturnValue(bytes.promise);
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const player = <MediaPlayer id="one" title="Study / review" />;
  const screen = await render(player);
  await screen.getByRole("button", { name: "Download" }).click();
  await expect.element(screen.getByText("Loading audio…")).toBeVisible();
  expect(play).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Play" }).click();
  bytes.resolve(new Uint8Array([1, 2]));
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(play).toHaveBeenCalledOnce();
  const link = download.mock.contexts[0] as HTMLAnchorElement;
  const url = link.href;
  expect(url).toMatch(/^blob:/);
  expect(link.download).toBe("Study review.mp3");
  await screen.rerender(<MediaPlayer id="one" title="Study / review" />);
  await screen.getByRole("button", { name: "Download" }).click();
  expect(fetchMediaAudio).toHaveBeenCalledOnce();
  expect(revoke).not.toHaveBeenCalled();
  await screen.unmount();
  expect(revoke).toHaveBeenCalledWith(url);
});

test("ignores an old transfer after a replacement and retries failed transfers", async () => {
  const first = Promise.withResolvers<null>();
  fetchMediaAudio.mockReturnValueOnce(first.promise).mockResolvedValue(null);
  const screen = await render(<MediaPlayer id="one" title="One" />);
  const play = screen.getByRole("button", { name: "Play" });
  await play.click();
  await screen.rerender(<MediaPlayer id="two" title="Two" />);
  first.resolve(null);
  await expect.element(screen.getByRole("status")).toHaveTextContent("");
  await play.click();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Audio unavailable. Try again.");
  await play.click();
  expect(fetchMediaAudio).toHaveBeenCalledTimes(3);
});
