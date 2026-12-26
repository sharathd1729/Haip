import { describe, expect, it } from "vitest";
import { clock, day, errorWords, minutesLeft, orderSteps, requestLine, requestTitle, rupees, toPath, type GuestRequest, type Order, fromScan, idProblems } from "./guestApp";

const req = (over: Partial<GuestRequest>): GuestRequest => ({
  id: "1", type: "broken", label: "Something is broken", icon: "wrench", text: null, stage: "received", cancelled: false, helper: null,
  ringing: [], held: false, eta_minutes: null, asked_at: "2026-12-27T09:40:00Z", accepted_at: null, on_way_at: null, fixed_at: null,
  accept_by: null, fix_by: null, ...over,
});
const order = (over: Partial<Order>): Order => ({
  id: "o", status: "paid", amount: 1500, pay_url: null, progress: null, refund_status: null, wanted_on: "2026-12-27", helper: null,
  paid_at: "2026-12-27T09:32:00Z", accepted_at: null, delivered_at: null,
  items: [{ name: "Bonfire", quantity: 1, line_total: 1500, wanted_on: "2026-12-27", ready_time: "19:30", category: null, photo: null }], ...over,
});

describe("guest app words", () => {
  it("writes times, days and money the way guests read them", () => {
    expect([clock("16:00"), clock("19:30"), clock("00:15"), clock(null)]).toEqual(["4 pm", "7:30 pm", "12:15 am", null]);
    expect(day("2026-12-27")).toBe("Sun 27 Dec");
    expect(rupees(125000)).toBe("₹1,25,000");
  });
  it("says who has a request and never invents a time", () => {
    const now = Date.parse("2026-12-27T10:00:00Z");
    expect(requestTitle({ text: "Two fresh towels please.", label: "Cleaning and linen" })).toBe("Two fresh towels please");
    expect(requestTitle({ text: "The AC is running but the air is warm in every room", label: "Something is broken" }, true)).toBe("Something is broken");
    expect(requestTitle({ text: "The AC is running but the air is warm in every room", label: "Something is broken" })).toBe("The AC is running but the air is…");
    expect(requestLine(req({ ringing: ["Ravi"] }))).toBe("Ravi's phone is ringing");
    expect(requestLine(req({ stage: "accepted", helper: { name: "Ravi" } }))).toBe("Ravi is looking after this");
    const way = req({ stage: "on_way", helper: { name: "Ravi" }, on_way_at: "2026-12-27T09:55:00Z", eta_minutes: 12 });
    expect(minutesLeft(way, now)).toBe(7);
    expect(requestLine(way, undefined, now)).toBe("Ravi is 7 minutes away");
    expect(requestLine({ ...way, eta_minutes: 3 }, undefined, now)).toBe("Ravi is almost there");
  });
  it("shows an extra's real progress", () => {
    const states = (o: Order) => orderSteps(o).map(s => s.state);
    expect(states(order({}))).toEqual(["done", "now", "next", "next"]);
    expect(states(order({ progress: "preparing", helper: "Manju" }))).toEqual(["done", "now", "next", "next"]);
    expect(states(order({ progress: "on_way" }))).toEqual(["done", "done", "now", "next"]);
    expect(states(order({ progress: "delivered" }))).toEqual(["done", "done", "done", "done"]);
  });
  it("shows the server's own words for a refusal", () => {
    expect(errorWords("Choose which evening")).toBe("Choose which evening");
    expect(errorWords([{ msg: "Value error, Write the time as HH:MM" }])).toBe("Write the time as HH:MM");
    expect(errorWords({ message: "Not sent: no WhatsApp.", link: "x" })).toBe("Not sent: no WhatsApp.");
  });
  it("turns finger strokes into a path the server accepts", () => {
    expect(toPath([[[1, 2], [3.25, 4]], [[9, 9]]])).toBe("M1.0 2.0 L3.3 4.0");
  });
});

describe("the ID form", () => {
  const blank = { name: "Asha Rao", age: "", nationality: "IN", id_type: "aadhaar", id_number: "", passport_number: "", passport_expires_on: "", visa_type: "", visa_number: "", visa_expires_on: "", arrived_india_on: "", arrived_from: "", onward_to: "", passport_photo_id: "", visa_photo_id: "" };
  it("puts what the photo says into the right fields", () => {
    expect(fromScan({ name: "Asha Rao", id_type: "aadhaar", id_number: "123412341234", birth_year: 1990, nationality: "IN", expiry: "" }, 2026)).toEqual({ name: "Asha Rao", age: "36", nationality: "IN", id_type: "aadhaar", id_number: "1234 1234 1234" });
    expect(fromScan({ name: "Tom Hill", id_type: "passport", id_number: "AB1234567", birth_year: null, nationality: "GB", expiry: "2031-04-02" }, 2026)).toEqual({ name: "Tom Hill", nationality: "GB", passport_number: "AB1234567", passport_expires_on: "2031-04-02" });
  });
  it("says what is missing, only for this kind of guest", () => {
    expect(idProblems({ ...blank, id_number: "1234 1234 123" }, { ask: "off", noVisa: ["NP"] })).toEqual({ id_number: "An Aadhaar number has 12 digits" });
    expect(idProblems({ ...blank, id_number: "1234 1234 1234" }, { ask: "off", noVisa: ["NP"] })).toEqual({});
    expect(Object.keys(idProblems({ ...blank, nationality: "GB" }, { ask: "req", noVisa: ["NP"] }))).toEqual(["age", "passport_number", "passport_expires_on", "passport_photo_id", "visa_type", "arrived_india_on", "arrived_from", "onward_to"]);
    expect(idProblems({ ...blank, nationality: "NP", id_type: "other", id_number: "NP12345", arrived_india_on: "2026-12-01", arrived_from: "Kathmandu", onward_to: "Pokhara" }, { ask: "off", noVisa: ["NP"] })).toEqual({});
  });
});
