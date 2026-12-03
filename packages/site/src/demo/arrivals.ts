// When the demo agent answers, the visitor hears of it as they would in the
// extension: unless the thread is already in front of them, an arrival card
// rises from the launcher with the product's headline ("Your agent answered").
import { arrivalHeadline } from "@onlay/protocol";
import type { ArrivalView } from "../overlay/arrival";
import type { Person } from "../overlay/dom";
import type { AgentWork, Item } from "../overlay/model";
import { ARRIVAL } from "../overlay/strings";
import type { DemoStore } from "./store";

/** Watches the store's items for an agent's answer that has just come. */
export function createArrivalWatch(): {
  /** The items answered since the last look, newest last. */
  answered(items: readonly Item[]): Item[];
  /** How many messages the thread held before its latest answer began. */
  before(id: string): number;
  reset(): void;
} {
  const last = new Map<string, AgentWork | undefined>();
  const held = new Map<string, number>();
  return {
    answered(items) {
      const out: Item[] = [];
      for (const item of items) {
        const before = last.get(item.id);
        if (item.agentWork === "answered" && before !== undefined && before !== "answered")
          out.push(item);
        // The thread as it stood while the answer was still owed.
        if (item.agentWork !== "answered") held.set(item.id, item.thread.length);
        last.set(item.id, item.agentWork);
      }
      return out;
    },
    before: (id) => held.get(id) ?? 0,
    reset() {
      last.clear();
      held.clear();
    },
  };
}

/**
 * Tells `show` of each answer the agent gives to a thread the visitor is not
 * looking at, with how many messages the thread held before that answer. The
 * store says "answered" with the Variants and adds the agent's message right
 * after, in the same turn: the card is told once that turn is over, so it
 * quotes the message this answer added, and nothing when it added none.
 */
export function watchAgentAnswers(
  store: Pick<DemoStore, "items" | "get" | "subscribe">,
  deps: {
    /** The thread in front of the visitor, if any. */
    looking(): string | null;
    show(item: Item, since: number): void;
    defer?(fn: () => void): void;
  },
): () => void {
  const watch = createArrivalWatch();
  const defer = deps.defer ?? ((fn: () => void) => queueMicrotask(fn));
  const look = (): void => {
    const newest = watch.answered(store.items()).at(-1);
    if (!newest) return;
    const id = newest.id;
    const since = watch.before(id);
    defer(() => {
      const item = store.get(id);
      if (item && deps.looking() !== id) deps.show(item, since);
    });
  };
  look();
  return store.subscribe(look);
}

/** The card for an agent's answer, as the extension words it for its own person. */
export function agentAnsweredView(item: Item, self: Person, since = 0): ArrivalView {
  // Only what this answer said: an answer of Variants alone quotes nothing.
  const said = item.thread
    .slice(since)
    .reverse()
    .find((m) => m.agent && !m.deleted);
  return {
    title: arrivalHeadline({
      because: "agent-answered",
      name: self.name,
      kind: item.kind,
      own: true,
    }),
    because: "agent-answered",
    body: said?.text ?? "",
    where: ARRIVAL.onThisPage,
    person: self,
  };
}
