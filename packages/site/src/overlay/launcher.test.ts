// The landing page's launcher says when it moves, so what rises out of it
// (the notice) can follow: a drag and a double-click reset.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { useDocument } from "./dom";
import { createLauncher } from "./launcher";

const g = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};
let win: Window;
beforeAll(() => {
  win = new Window({ url: "https://onlay.dev/", width: 1280, height: 800 });
  for (const name of ["document", "HTMLElement", "window"]) saved[name] = g[name];
  g.document = win.document;
  g.HTMLElement = win.HTMLElement;
  g.window = win;
  useDocument(win.document as unknown as Document);
});
afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete g[name];
    else g[name] = value;
  }
});

test("a drag and a double-click reset each say the launcher moved", () => {
  let moved = 0;
  const launcher = createLauncher({
    onOpen: () => {},
    onKeptNote: () => {},
    onAgentNote: () => {},
    onMoved: () => {
      moved++;
    },
  });
  document.body.appendChild(launcher.element);
  const btn = launcher.element;
  const pointer = (type: string, x: number, y: number) => {
    const e = new win.MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperty(e, "button", { value: 0 });
    Object.defineProperty(e, "pointerId", { value: 1 });
    btn.dispatchEvent(e as unknown as Event);
  };
  pointer("pointerdown", 1240, 760);
  pointer("pointermove", 600, 300);
  const during = moved;
  expect(during).toBeGreaterThan(0);
  pointer("pointerup", 600, 300);
  expect(moved).toBeGreaterThan(during);
  const before = moved;
  btn.dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true }) as unknown as Event);
  expect(moved).toBeGreaterThan(before);
});
