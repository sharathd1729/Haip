import { describe, expect, it } from "vitest";
import { billStatus, groupForPay, money, netPay, receiptDiffers, signed, tdsBase } from "./payables";
import { accountLabel, lineHint, mapReady, mappingNeeded, recordsGap } from "./banking";

describe("bills", () => {
  const today = "2026-12-02";
  it("words a bill's status by its due date", () => {
    expect(billStatus({ status: "unpaid", due_on: "2026-12-05", open: 7080, overdue: false }, today)).toEqual({ text: "Due in 3 days", tone: "highlight" });
    expect(billStatus({ status: "unpaid", due_on: "2026-12-02", open: 1, overdue: false }, today).text).toBe("Due today");
    expect(billStatus({ status: "part_paid", due_on: "2026-11-30", open: 1, overdue: true }, today)).toEqual({ text: "Part paid · 2 days late", tone: "danger" });
    expect(billStatus({ status: "unpaid", due_on: null, open: 1, overdue: false }, today).text).toBe("Unpaid");
    expect(billStatus({ status: "paid", due_on: null, open: 0, overdue: false }, today).tone).toBe("success");
    expect(billStatus({ status: "not_recorded", due_on: null, open: 0, overdue: false }, today).text).toBe("How was it paid?");
  });
  it("works TDS out on the bill before GST, and what leaves the bank", () => {
    expect(tdsBase(7080, 7080, 1080)).toBe(6000);
    expect(tdsBase(3540, 7080, 1080)).toBe(3000);
    expect(netPay(7080, 120)).toBe(6960);
  });
  it("prints paise only when there are some", () => {
    expect(money(7080)).toBe("₹7,080");
    expect(money(48605.19)).toBe("₹48,605.19");
    expect(signed(-59)).toBe("−₹59");
    expect(signed(125000)).toBe("+₹1,25,000");
  });
});

describe("bank", () => {
  it("words a line's state", () => {
    expect(lineHint({ state: "suggested", suggestion: { kind: "settlement", ref: "s", label: "Razorpay payout · 3 payments" }, match_label: null, reason: null }).text)
      .toBe("Suggested: Razorpay payout · 3 payments");
    expect(lineHint({ state: "suggested", suggestion: { kind: "account", ref: "a", label: "Bank charges (your rule “SMS”)", rule_id: "r" }, match_label: null, reason: null }).text)
      .toBe("Suggested: Bank charges (your rule “SMS”)");
    expect(lineHint({ state: "to_check", suggestion: null, match_label: null, reason: null })).toEqual({ text: "No match yet", tone: "warning" });
    expect(lineHint({ state: "excluded", suggestion: null, match_label: null, reason: "Owner's own account" }).text).toBe("Left out: Owner's own account");
  });
  it("labels accounts and reads the map-the-columns answer", () => {
    expect(accountLabel({ name: "HDFC current", last4: "4821" })).toBe("HDFC current ··4821");
    expect(mappingNeeded({ response: { data: { detail: { code: "map_columns", headers: ["Txn Dt", "Amt"] } } } })).toEqual(["Txn Dt", "Amt"]);
    expect(mappingNeeded({ response: { data: { detail: "too big" } } })).toBeNull();
    expect(mapReady({ date: "Date", debit: "Dr" })).toBe(true);
    expect(mapReady({ date: "Date" })).toBe(false);
  });
});

describe("money out, more", () => {
  it("words drafts, approvals and refusals before money", () => {
    const b = { due_on: null, open: 100, overdue: false };
    expect(billStatus({ ...b, status: "draft" }, "2026-12-02").text).toBe("Draft, check it");
    expect(billStatus({ ...b, status: "waiting_approval" }, "2026-12-02").tone).toBe("highlight");
    expect(billStatus({ ...b, status: "rejected" }, "2026-12-02").tone).toBe("danger");
  });
  it("flags a receipt total more than a rupee away from the bill", () => {
    expect(receiptDiffers({ receipt_amount: 1180, amount: 1180.5 })).toBe(false);
    expect(receiptDiffers({ receipt_amount: 1180, amount: 1280 })).toBe(true);
    expect(receiptDiffers({ receipt_amount: null, amount: 1280 })).toBe(false);
  });
  it("makes one payment per vendor when several bills are picked", () => {
    const g = groupForPay([
      { bill_type: "ops", bill_ref: "a", party_id: "v1", open: 100 },
      { bill_type: "overhead", bill_ref: "b:2026-12", party_id: "v2", open: 50 },
      { bill_type: "ops", bill_ref: "c", party_id: "v1", open: 25 },
    ]);
    expect(g.size).toBe(2);
    expect(g.get("v1")!.map(l => l.amount)).toEqual([100, 25]);
  });
  it("shows what a bank line kept beyond the records picked", () => {
    expect(recordsGap(-34982.3, [{ amount: 20000 }, { amount: 15000 }])).toEqual({ total: 35000, diff: -17.7 });
    expect(recordsGap(35000, [{ amount: 20000 }, { amount: 15000 }]).diff).toBe(0);
  });
});
