import { isPhase1NotificationRef, isPhase1Panel, phase1Notifications, showsHomeSection, showsImportKind, showsSummaryTile } from "./phase1";

describe("Phase 1 visible registry", () => {
  it("hides tasks everywhere and keeps order and customer notifications", () => {
    expect(isPhase1NotificationRef("task")).toBe(false);
    expect(isPhase1NotificationRef("order")).toBe(true);
    expect(isPhase1NotificationRef("customer_registration")).toBe(true);
    expect(phase1Notifications([{ refType: "task" }, { refType: "order" }])).toEqual([{ refType: "order" }]);
  });

  it("offers the items import and hides the customers import", () => {
    expect(showsImportKind("order_items")).toBe(true);
    expect(showsImportKind("customers")).toBe(false);
  });

  it("has no tasks panel, no tasks tile and no extra indicators", () => {
    expect(isPhase1Panel("tasks")).toBe(false);
    expect(isPhase1Panel("notifications")).toBe(true);
    expect(isPhase1Panel("goals")).toBe(true);
    expect(showsSummaryTile("tasks")).toBe(false);
    expect(showsHomeSection("indicators")).toBe(false);
    expect(showsHomeSection("monthSummary")).toBe(true);
    expect(showsHomeSection("quickActions")).toBe(true);
    expect(showsHomeSection("onDevice")).toBe(false);
  });
});
