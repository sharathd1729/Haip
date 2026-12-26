import { describe, expect, it } from "vitest";
import { chartSections, entrySourceLabel, journalGap, longDate, moneyBalance, openLabel, usableLines, type LedgerAccount } from "./ledger";

const acct = (p: Partial<LedgerAccount>): LedgerAccount => ({
  id: p.code ?? "x", code: "1000", name: "A", kind: "asset", group: "bank", section: "Bank and cash", system: true,
  system_key: null, is_active: true, balance: 0, ...p,
});

describe("ledger helpers", () => {
  it("measures the journal gap in paise, so 0.1 + 0.2 balances 0.3", () => {
    expect(journalGap([{ debit: "0.1", credit: "" }, { debit: "0.2", credit: "" }, { debit: "", credit: "0.3" }])).toBe(0);
    expect(journalGap([{ debit: "1000", credit: "" }, { debit: "", credit: "900" }])).toBe(100);
  });

  it("keeps only lines with an account and exactly one side", () => {
    const lines = [
      { account_id: "a", debit: "10", credit: "", text: "" },
      { account_id: "", debit: "10", credit: "", text: "" },
      { account_id: "b", debit: "10", credit: "5", text: "" },
      { account_id: "c", debit: "", credit: "", text: "" },
      { account_id: "d", debit: "", credit: "10", text: "" },
    ];
    expect(usableLines(lines).map(l => l.account_id)).toEqual(["a", "d"]);
  });

  it("groups the chart in statement order and leaves empty sections out", () => {
    const out = chartSections([
      acct({ code: "4100", section: "Income", kind: "income" }),
      acct({ code: "1100", section: "Bank and cash" }),
      acct({ code: "9999", section: "Something new" }),
    ]);
    expect(out.map(s => s.section)).toEqual(["Bank and cash", "Income", "Something new"]);
  });

  it("adds bank and cash only for the money card", () => {
    expect(moneyBalance([
      acct({ group: "bank", balance: 1000 }), acct({ group: "cash", balance: 250 }), acct({ group: "clearing", balance: 99 }),
    ])).toBe(1250);
  });

  it("names a correction for what it corrects", () => {
    expect(entrySourceLabel({ source_type: "payment", reversal_of: null })).toBe("Guest payment");
    expect(entrySourceLabel({ source_type: "booking_month", reversal_of: "e1" })).toBe("Correction · Booking");
  });

  it("writes the start date out and names the record behind an entry", () => {
    expect(longDate("2026-04-01")).toBe("1 April 2026");
    expect(openLabel("booking_month")).toBe("Open the booking");
    expect(openLabel("deposit_out")).toBe("Open the booking");
    expect(openLabel("bill")).toBe("Open the bill");
    expect(openLabel("meta_ads")).toBe("Open the record");
  });
});
