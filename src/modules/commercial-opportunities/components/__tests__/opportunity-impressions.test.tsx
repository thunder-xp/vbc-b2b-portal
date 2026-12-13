import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { recordBehaviorEventsAction } from "../../../behavior-analytics/actions";
import type { CommercialOpportunity } from "../../types";
import { OpportunityImpressions } from "../OpportunityImpressions";

vi.mock("../../../behavior-analytics/actions", () => ({
  recordBehaviorEventsAction: vi.fn().mockResolvedValue({ recorded: true }),
}));

afterEach(() => { vi.unstubAllGlobals(); });

it("batches visible cards only, with distinct navigation IDs and no duplicates after a rerender", () => {
  let callback: IntersectionObserverCallback;
  const observe = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: IntersectionObserverCallback) { callback = cb; }
    observe = observe;
    disconnect = vi.fn();
    unobserve = vi.fn();
  });
  const opportunities = ["one", "two", "three"].map(id => ({
    id, type: "repeat_purchase_available", product: { id },
  } as CommercialOpportunity));
  const cards = () => <>
    <OpportunityImpressions opportunities={[...opportunities]} route="/cabinet" />
    {opportunities.map(item => <article data-opportunity-id={item.id} key={item.id} />)}
  </>;
  const { rerender } = render(cards());
  expect(recordBehaviorEventsAction).not.toHaveBeenCalled();
  const show = () => callback(observe.mock.calls.slice(0, 3).map(([target], index) => ({
    target, isIntersecting: index < 2,
  } as IntersectionObserverEntry)), {} as IntersectionObserver);
  show();
  rerender(cards());
  show();
  expect(recordBehaviorEventsAction).toHaveBeenCalledOnce();
  const [events] = vi.mocked(recordBehaviorEventsAction).mock.calls[0];
  expect(events).toMatchObject([
    { eventName: "opportunity_viewed", productId: "one", route: "/cabinet" },
    { eventName: "opportunity_viewed", productId: "two", route: "/cabinet" },
  ]);
  expect(events[0].navigationId).not.toBe(events[1].navigationId);
});
