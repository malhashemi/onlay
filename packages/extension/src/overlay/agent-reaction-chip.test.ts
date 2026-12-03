/// <reference types="chrome" />
// An agent's reaction shows in the thread as a chip of its own, marked as the
// agent's (the "agent" tag), named "{name}'s agent" (or "Your agent"), its
// accessible name keeping the emoji. Clicking it toggles the person's own
// reaction of that emoji, never the agent's.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { RawInteractionSnapshot, SpaceSummary } from "@onlay/protocol";
import { Window } from "happy-dom";
import { type AppInternals, createApp } from "./app";
import { createInteractionModal } from "./interaction-modal";
import { createThreadPanel } from "./thread";

const SPACE = "s_aaaaaaaaaaaaaaaaaaaa";
const PAGE = "http://127.0.0.1:8124/page.html";
let win: Window | null = null;
let sent: Array<Record<string, unknown>> = [];

beforeEach(() => {
  win = new Window({ url: PAGE });
  const g = globalThis as unknown as Record<string, unknown>;
  for (const k of ["Element", "HTMLElement", "Node", "Text", "Event", "MutationObserver"])
    g[k] = (win as unknown as Record<string, unknown>)[k];
  g.window = win;
  g.document = win.document;
  g.crypto = win.crypto ?? globalThis.crypto;
  g.location = win.location;
  sent = [];
  g.chrome = {
    runtime: {
      sendMessage: (m: Record<string, unknown>) => {
        sent.push(m);
        return Promise.resolve({ ok: true });
      },
    },
    storage: { local: { set: () => Promise.resolve() } },
  };
});
afterEach(() => {
  win?.happyDOM.cancelAsync();
  win?.close();
  win = null;
  delete (globalThis as unknown as Record<string, unknown>).chrome;
});

function makeApp() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const app = createApp({ shadow, host, isTopFrame: true, toast: () => {} }) as ReturnType<
    typeof createApp
  > &
    AppInternals;
  app._setSelf({ id: "me", name: "Me", tint: "#333", initials: "ME" });
  app._setSpaces(
    [{ id: SPACE, kind: "workspace", name: "Atelier", role: "member" } as SpaceSummary],
    SPACE,
  );
  app._setDirectory(SPACE, [{ id: "bea", name: "Bea", tint: "#222", initials: "BE" }]);
  return { app, shadow };
}

function snap(): RawInteractionSnapshot {
  return {
    id: "c1",
    kind: "comment",
    url: PAGE,
    anchor: { level: "page" },
    authorId: "me",
    participants: ["me", "bea"],
    waitingOn: [],
    state: "open",
    thread: [
      {
        msgId: "m1",
        authorId: "me",
        body: { text: "root" },
        ts: 0,
        reactions: { "👀": ["me"] },
        agentReactions: { "👀": ["me"], "✅": ["bea"] },
      },
    ],
    createdAt: 0,
  } as RawInteractionSnapshot;
}

const trusted = (el: Element) => {
  const e = new (win as Window).MouseEvent("click", { bubbles: true }) as unknown as Event;
  Object.defineProperty(e, "isTrusted", { value: true });
  el.dispatchEvent(e);
};

function expectAgentChips(root: Element): void {
  const chips = [...root.querySelectorAll(".reactions .react.react-agent")] as HTMLElement[];
  expect(chips.map((c) => [c.title, c.getAttribute("aria-label")])).toEqual([
    ["Your agent", "Your agent reacted with 👀"],
    ["Bea's agent", "Bea's agent reacted with ✅"],
  ]);
  for (const c of chips) expect(c.querySelector(".react-agent-tag")?.textContent).toBe("agent");
  // The person's own 👀 is a chip of its own, counting only people.
  const own = root.querySelector(".reactions .react.on:not(.react-agent)") as HTMLElement | null;
  expect(own?.textContent).toBe("👀1");
}

describe("an agent's reaction in the thread", () => {
  test("the panel: a marked chip of its own; a click toggles the person's own reaction", async () => {
    const { app, shadow } = makeApp();
    const panel = createThreadPanel(app);
    shadow.appendChild(panel.element);
    app.onRender(() => panel.render());
    app._setInteractions(SPACE, [snap()]);
    panel.open("c1");
    expectAgentChips(panel.element);
    // Bea's agent's ✅: the person had none, so a click turns theirs on.
    const check = panel.element.querySelectorAll(".reactions .react.react-agent")[1] as HTMLElement;
    trusted(check);
    await Promise.resolve();
    const react = sent.find((m) => m.type === "interaction-react");
    expect(react).toMatchObject({ msgId: "m1", emoji: "✅", on: true });
  });

  test("the modal draws the same chips", async () => {
    const { app, shadow } = makeApp();
    const modal = createInteractionModal(app, {
      load: (ref) => Promise.resolve(app.byId(ref.interactionId) ?? null),
      send: () => Promise.resolve({ ok: true }),
    });
    shadow.appendChild(modal.element);
    app._setInteractions(SPACE, [snap()]);
    modal.open({ interactionId: "c1", spaceId: SPACE, local: true });
    await new Promise((r) => setTimeout(r, 0));
    expectAgentChips(modal.element);
  });
});

describe("a reaction named like an inherited property", () => {
  test("draws as its own chip, never read off the prototype", () => {
    const { app, shadow } = makeApp();
    const panel = createThreadPanel(app);
    shadow.appendChild(panel.element);
    app.onRender(() => panel.render());
    const s = snap();
    const m = s.thread[0];
    if (!m) throw new Error("no message");
    m.agentReactions = { toString: ["bea"] };
    app._setInteractions(SPACE, [s]);
    panel.open("c1");
    const chip = panel.element.querySelector(".reactions .react.react-agent") as HTMLElement | null;
    expect(chip?.getAttribute("aria-label")).toBe("Bea's agent reacted with toString");
  });
});
