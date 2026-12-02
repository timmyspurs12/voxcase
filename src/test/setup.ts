import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => cleanup());

// jsdom does not implement modal dialogs fully; provide the minimal behaviour
// the app relies on (open attribute + close event).
if (typeof HTMLDialogElement !== "undefined") {
  const proto = HTMLDialogElement.prototype;
  if (!proto.showModal || !("__patched" in proto)) {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    proto.show = function show(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    proto.close = function close(this: HTMLDialogElement) {
      if (!this.hasAttribute("open")) return;
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
    Object.defineProperty(proto, "__patched", { value: true });
  }
}

// Clipboard used by "Copy reference".
if (!navigator.clipboard) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
}
window.scrollTo = () => undefined;
