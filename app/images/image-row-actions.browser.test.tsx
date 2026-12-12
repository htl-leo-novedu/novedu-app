import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

vi.mock("next/link", () => import("@/tests/mocks/next-link"));

// An image row's actions with the real stylesheet (the inline icons from `xl` up, the
// "…" menu below): "View image" opens the shared lightbox from both, the image is not
// loaded before that, and closing hands the focus back to the row.
import "@/app/globals.css";
import { ImageRowActions } from "./image-row-actions";

// A valid 1x1 transparent PNG, so the lightbox <img> loads instead of falling back.
const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M8AAAAGAAUjAVFrXQAAAABJRU5ErkJggg==";

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };

afterEach(async () => {
  await page.viewport(DEFAULT_VIEWPORT.width, DEFAULT_VIEWPORT.height);
});

const renderActions = (credit: string | null = null) =>
  render(<ImageRowActions name="australia-map" url={PNG_1X1} credit={credit} />);

describe("ImageRowActions", () => {
  test("loads no image until it is viewed", async () => {
    const { container } = await renderActions();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("dialog")).toBeNull();
  });

  test("the inline icon opens the lightbox; Close returns the focus to it", async () => {
    const screen = await renderActions("© NDLA — CC BY-SA 4.0");
    const view = screen.getByRole("button", { name: "View image" });
    await view.click();
    await expect.element(screen.getByRole("img", { name: "australia-map" })).toBeVisible();
    await expect.element(screen.getByText("© NDLA — CC BY-SA 4.0")).toBeVisible();

    await screen.getByRole("button", { name: "Close" }).click();
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(view).toHaveFocus();
  });

  test("the menu closes as the lightbox opens; Escape returns the focus to the menu button", async () => {
    await page.viewport(390, 800);
    const screen = await renderActions();
    const trigger = screen.getByRole("button", { name: "Actions for australia-map" });
    await trigger.click();
    await screen.getByRole("menuitem", { name: "View image" }).click();
    await expect.element(screen.getByRole("img", { name: "australia-map" })).toBeVisible();
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
  });

  test("copies the plain name", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    try {
      const screen = await renderActions();
      await screen.getByRole("button", { name: "Copy name" }).click();
      expect(writeText).toHaveBeenCalledWith("australia-map");
    } finally {
      writeText.mockRestore();
    }
  });

  test("a failed load swaps in the fallback note", async () => {
    const screen = await renderActions();
    await screen.getByRole("button", { name: "View image" }).click();
    const image = screen.getByRole("img", { name: "australia-map" });
    await expect.element(image).toBeVisible();
    image.element().dispatchEvent(new Event("error"));
    await expect.element(screen.getByText("Image could not be loaded")).toBeVisible();
  });
});
