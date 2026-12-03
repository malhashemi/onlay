// When the demo agent answers, the visitor hears of it as they would in the
// extension: unless the thread is already in front of them, an arrival card
// rises from the launcher with the product's headline ("Your agent answered").
import { arrivalHeadline } from "@onlay/protocol";
import type { ArrivalView } from "../overlay/arrival";
import type { Person } from "../overlay/dom";
import type { AgentWork, Item } from "../overlay/model";
import { ARRIVAL } from "../overlay/strings";

/** Watches the store's items for an agent's answer that has just come. */
export function createArrivalWatch(): {
  /** The items answered since the last look, newest last. */
  answered(items: readonly Item[]): Item[];
  reset(): void;
} {
  const last = new Map<string, AgentWork | undefined>();
  return {
    answered(items) {
      const out: Item[] = [];
      for (const item of items) {
        const before = last.get(item.id);
        if (item.agentWork === "answered" && before !== undefined && before !== "answered")
          out.push(item);
        last.set(item.id, item.agentWork);
      }
      return out;
    },
    reset() {
      last.clear();
    },
  };
}

/** The card for an agent's answer, as the extension words it for its own person. */
export function agentAnsweredView(item: Item, self: Person): ArrivalView {
  const said = [...item.thread].reverse().find((m) => m.agent && !m.deleted);
  return {
    title: arrivalHeadline({
      because: "agent-answered",
      name: self.name,
      kind: item.kind,
      own: true,
    }),
    because: "agent-answered",
    body: said?.text ?? item.change?.intent ?? "",
    where: ARRIVAL.onThisPage,
    person: self,
  };
}
