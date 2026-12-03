// Why a thread needs its reader, as an icon (render's `reasonMark`: `@` for a
// mention, an envelope for a new reply, a robot head for an agent's answer, …),
// as the extension's overlay/reason-icon.ts draws it: never icon-only for
// meaning, its accessible name and tooltip are the reason's words.
import { reasonMark } from "@onlay/render/interaction-view";
import { el, icon } from "./dom";

export function reasonIcon(because: string | undefined): HTMLElement | null {
  const mark = reasonMark(because);
  if (!mark) return null;
  const node = el("span", "reason-icon");
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", mark.label);
  node.title = mark.label;
  node.appendChild(icon({ paths: [...mark.paths] }, "icon"));
  return node;
}
