import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IMAGE_MARK } from "../host";
import { installImages, onPicture, resetImages } from "./images";

const ROUTE = "/ui/v1/image/media/f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7/asset/cover";
const PICTURE = "data:image/png;base64,UE5H";

let root: HTMLElement;
afterEach(() => {
  render(null, root);
  root.remove();
  resetImages();
});

describe("pictures in plugin screens", () => {
  it("are loaded through the shell, never from the window's own origin", async () => {
    let resolve: (v: string) => void = () => undefined;
    const load = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    installImages(load);
    root = document.createElement("div");
    document.body.append(root);
    const draw = () => render(<img src={`${IMAGE_MARK}${ROUTE}`} alt="" />, root);
    const stop = onPicture(draw);
    act(draw);
    const img = root.querySelector("img");
    expect(img?.hasAttribute("src")).toBe(false);
    expect(load).toHaveBeenCalledWith(ROUTE);
    await act(async () => {
      resolve(PICTURE);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(root.querySelector("img")?.getAttribute("src")).toBe(PICTURE);
    act(draw);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });

  it("leave every other picture alone, and refuse an answer that is not a picture", async () => {
    const load = vi.fn(async () => "javascript:alert(1)");
    installImages(load);
    root = document.createElement("div");
    document.body.append(root);
    act(() =>
      render(
        <>
          <img src="data:image/png;base64,AA==" alt="" />
          <img src={`${IMAGE_MARK}${ROUTE}`} alt="" />
        </>,
        root,
      ),
    );
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const [plain, proxied] = [...root.querySelectorAll("img")];
    expect(plain?.getAttribute("src")).toBe("data:image/png;base64,AA==");
    expect(proxied?.hasAttribute("src")).toBe(false);
  });
});
