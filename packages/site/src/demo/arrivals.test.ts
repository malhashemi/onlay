// The demo tells the visitor when their agent answers, once per answer, in the
// product's words; what was already there when the watch began is not news.
import { describe, expect, test } from "bun:test";
import type { BlockAnchor } from "../overlay/model";
import { createAgent } from "./agent";
import { agentAnsweredView, createArrivalWatch, watchAgentAnswers } from "./arrivals";
import { preparedVariants } from "./programs";
import { createStore } from "./store";

const HEADLINE: BlockAnchor = {
  selector: "#headline",
  label: "Put agent work where it belongs.",
  target: "h1#headline",
  prepared: "headline",
};
const WORDS = { variants: "Posted Variants.\nPick one.", other: "Only the headline." };

function setup() {
  let at = 0;
  const due: Array<{ when: number; fn: () => void }> = [];
  let ids = 0;
  const store = createStore({ now: () => at, id: () => `id-${++ids}` });
  createAgent({
    store,
    prepared: preparedVariants,
    words: WORDS,
    previewNow: () => false,
    setTimeout: (fn, ms) => due.push({ when: at + ms, fn }),
    clearTimeout: () => {},
    takeMs: 100,
    workMs: 300,
  });
  const advance = (ms: number) => {
    const until = at + ms;
    for (;;) {
      const next = due.filter((t) => t.when <= until).sort((a, b) => a.when - b.when)[0];
      if (!next) break;
      due.splice(due.indexOf(next), 1);
      at = next.when;
      next.fn();
    }
    at = until;
  };
  return { store, advance };
}

describe("the demo's arrivals", () => {
  test("an agent's answer is news once; taking it is not", () => {
    const { store, advance } = setup();
    const watch = createArrivalWatch();
    const item = store.edit(HEADLINE, { intent: "Plainer", method: "variant-set", count: 2 });
    expect(watch.answered(store.items())).toEqual([]);
    advance(100);
    expect(watch.answered(store.items())).toEqual([]);
    advance(300);
    const news = watch.answered(store.items());
    expect(news.map((i) => i.id)).toEqual([item.id]);
    expect(watch.answered(store.items())).toEqual([]);
  });

  test("worded as the extension words it for its own person: the agent's first line, on this page", () => {
    const { store, advance } = setup();
    const watch = createArrivalWatch();
    store.edit(HEADLINE, { intent: "Plainer", method: "variant-set", count: 2 });
    watch.answered(store.items());
    advance(400);
    const [item] = watch.answered(store.items());
    const you = { name: "You", initials: "Y", tint: "" };
    expect(agentAnsweredView(item as never, you)).toEqual({
      title: "Your agent answered",
      because: "agent-answered",
      body: WORDS.variants,
      where: "on this page",
      person: you,
    });
  });

  test("an answer that adds only a variant quotes nothing: never an earlier answer", async () => {
    const { store, advance } = setup();
    const shown: string[] = [];
    const you = { name: "You", initials: "Y", tint: "" };
    watchAgentAnswers(store, {
      looking: () => null,
      show: (item, since) => shown.push(agentAnsweredView(item, you, since).body),
    });
    const edit = store.edit(HEADLINE, { intent: "Plainer", method: "variant-set", count: 1 });
    advance(400);
    await Promise.resolve();
    expect(shown).toEqual([WORDS.variants]);
    store.askMore(edit.id);
    advance(400);
    await Promise.resolve();
    expect(shown).toEqual([WORDS.variants, ""]);
  });

  test("a thread answered before the watch saw it is not news", () => {
    const { store, advance } = setup();
    store.edit(HEADLINE, { intent: "Plainer", method: "variant-set", count: 2 });
    advance(400);
    const watch = createArrivalWatch();
    expect(watch.answered(store.items())).toEqual([]);
  });

  test("the card is told once the answer is whole, so it quotes the agent's message", async () => {
    const { store, advance } = setup();
    const shown: string[] = [];
    let looking: string | null = null;
    const you = { name: "You", initials: "Y", tint: "" };
    watchAgentAnswers(store, {
      looking: () => looking,
      show: (item, since) => shown.push(agentAnsweredView(item, you, since).body),
    });
    store.edit(HEADLINE, { intent: "Plainer", method: "variant-set", count: 2 });
    advance(400);
    await Promise.resolve();
    expect(shown).toEqual([WORDS.variants]);
    // Looking at it: nothing.
    const second = store.edit(HEADLINE, { intent: "Warmer", method: "variant-set", count: 1 });
    looking = second.id;
    advance(400);
    await Promise.resolve();
    expect(shown).toHaveLength(1);
  });
});
