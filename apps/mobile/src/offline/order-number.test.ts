import { erpNumberOfDraft } from "./order-number";

const base = { erpNumber: 27018, erpStage: null, serverSnapshot: { erpNumber: 27018 } } as const;

describe("erpNumberOfDraft", () => {
  it("shows the number the server holds for a settled order", () => {
    expect(erpNumberOfDraft({ ...base, erpNumber: 27019, sendState: "submitted" })).toBe(27019);
  });

  it("never shows the old note number while a (re)send is pending: the edit recreates the note in Sankhya", () => {
    expect(erpNumberOfDraft({ ...base, sendState: "requested" })).toBeNull();
  });

  it("without any known number there is no number", () => {
    expect(erpNumberOfDraft({ erpNumber: null, erpStage: null })).toBeNull();
  });
});
