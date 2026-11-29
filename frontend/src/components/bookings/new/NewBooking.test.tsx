import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const post = vi.fn();
const toast = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/components/providers/WorkspaceProvider", async (orig) => ({ ...(await orig<object>()), useBusinessType: () => "caravan" }));   // the caravan experience
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import type React from "react";
import { setup as calcSetup } from "@/components/quotes/calc/testFixtures";
import { NewBookingFlow } from "./NewBookingFlow";
import { defaultForm, packageLength, paidDay, sectionMark, stepMark, toPayload } from "./helpers";
import { GuestSection } from "./GuestSection";
import { PaymentSection, TellGuest } from "./PaySections";
import { Receipt, ReviewSheet, SummaryAside } from "./Summary";
import { VehicleSection } from "./VehicleSection";
import type { ComposeSetup, Preview, Problem } from "./types";

const setup: ComposeSetup = {
  today: "2026-10-19", brand: "Ratha", settings: calcSetup.settings, gst_slabs: calcSetup.gst_slabs, discount_options: calcSetup.discount_options,
  packages: calcSetup.packages, unpriced: 0, unpublished: 0, custom: calcSetup.custom, addons: calcSetup.addons,
  sources: [{ value: "instagram", label: "Instagram" }, { value: "whatsapp", label: "WhatsApp" }],
  vehicles: [{ id: "v1", name: "Ratha 1" }, { id: "v2", name: "Ratha 2" }],
  payments: { razorpay_connected: true, confirmation_template: "approved" }, user: { id: "u1", name: "Jishanth", privileged: false }, advance_days: 2,
};

const guest = { guest_id: "g1", name: "Sharath N.", phone_last4: "2321", tag: "Lead · Active", info: "Kabini, 8 guests.",
  open_lead: { inquiry_id: "i1", stage_label: "Active", source: "meta_ig", source_label: "Instagram", open: true, trip: "Kabini" },
  quotes_count: 0, wrote: "wrote 25 min ago", window_open: true };

function preview(patch: Partial<Preview> = {}): Preview {
  return {
    problems: [], warnings: [], price: { title: "Coorg 48-hour Retreat", lines: [{ label: "Coorg 48-hour Retreat", amount: "70000.00", detail: "", kind: "base" }],
      subtotal: "70000.00", discount: null, net: "70000.00", taxable: "59322.00", gst_percent: "18", gst: "10678", prices_include_gst: true,
      total: "70000.00", suggested_total: "70000.00", override: null },
    vehicles: { vehicles: [{ property_id: "v1", name: "Ratha 1", state: "free", message: null, other: null },
                           { property_id: "v2", name: "Ratha 2", state: "free", message: null, other: null }],
                auto: { property_id: "v1", name: "Ratha 1", state: "free" }, message: null },
    vehicle: { property_id: "v1", name: "Ratha 1", state: "free" },
    schedule: { total: "70000.00", advance: "35000", advance_due: "2026-10-21", balance: "35000", balance_due: "2026-11-01", paid: "0", advance_left: "35000", balance_left: "35000", deposit: "10000" },
    nights: 2, message_text: "Namaskara Sharath, your Ratha booking is confirmed.", window_open: true, quote_match: null, lead: null,
    existing_guest: null, staff_notes: "", ...patch,
  };
}

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  cleanup(); get.mockReset(); post.mockReset(); toast.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});

describe("section marks", () => {
  const P: Problem[] = [{ section: "trip", message: "Pick a check-in date.", live: false }];
  it("a section with nothing missing ticks once a guest is picked; a problem shows '!' only after Create", () => {
    expect(sectionMark("guest", P, false, true)).toBe("ok");
    expect(sectionMark("guest", P, false, false)).toBe("todo");
    expect(sectionMark("trip", P, false, true)).toBe("todo");
    expect(sectionMark("trip", P, true, true)).toBe("bad");
  });
});

describe("toPayload", () => {
  it("sends first-free as no vehicle, only switched-on add-ons, and the advance as a percent", () => {
    const f = { ...defaultForm(setup), guest, start: "scratch", packageKey: "coorg-48", checkIn: "2026-11-01", checkOut: "2026-11-03" };
    f.addons[0].on = true;
    const b = toPayload(f);
    expect(b).toMatchObject({ guest_id: "g1", start_scratch: true, property_id: null, package_key: "coorg-48", advance: { percent: "50" },
      addons: [{ name: "Culinary kit", price: "5000", unit: "one_time" }], payment: { kind: "none" }, confirmation: "now" });
  });
});

describe("several payments", () => {
  it("each payment goes with its own day; cash carries no reference; a link is only a switch", () => {
    const f = { ...defaultForm(setup), guest, sendLink: true, payments: [
      { id: "a", amount: "10000", method: "upi" as const, paidOn: "2026-10-17", reference: " 431022879951 " },
      { id: "b", amount: "5000", method: "cash" as const, paidOn: "2026-10-19", reference: "left over" }] };
    expect(toPayload(f)).toMatchObject({ payment: { kind: "link" }, earlier_payments: [
      { amount: "10000", method: "upi", paid_on: "2026-10-17", reference: "431022879951" },
      { amount: "5000", method: "cash", paid_on: "2026-10-19", reference: null }] });
    expect(toPayload({ ...f, sendLink: false, confirm: "mine" })).toMatchObject({ payment: { kind: "none" }, confirmation: "later" });   // my own WhatsApp: HAIP sends nothing
    expect(paidDay("2026-10-19", "2026-10-19")).toBe("today");
    expect(paidDay("2026-10-18", "2026-10-19")).toBe("yesterday");
    expect(paidDay("2026-10-12", "2026-10-19")).toBe("12 Oct");
  });

  it("shows received, advance left and balance from the server, lists the payments and adds one through the sheet", async () => {
    const set = vi.fn();
    const f = { ...defaultForm(setup), guest, payments: [{ id: "a", amount: "10000", method: "upi" as const, paidOn: "2026-10-18", reference: "431022879951" }] };
    const p = preview({ schedule: { total: "70000.00", advance: "35000", advance_due: "2026-10-21", balance: "35000", balance_due: "2026-11-01", paid: "10000",
      advance_left: "25000", balance_left: "35000", deposit: "10000" } });
    wrap(<PaymentSection form={f} set={set} setup={setup} preview={p} />);
    expect(screen.getByTestId("money-bar").textContent).toBe("Received₹10,000Advance left₹25,000Balance₹35,000");
    expect(screen.getByTestId("payment-row").textContent).toContain("UPI · yesterday · 431022879951");
    await userEvent.click(screen.getByRole("button", { name: "Add another payment" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a payment" });
    const amount = within(sheet).getByLabelText("Amount received, in rupees") as HTMLInputElement;
    expect(amount.value).toBe("25000");                                        // starts at what is left of the advance
    await userEvent.clear(amount);
    await userEvent.type(amount, "5000");
    expect((within(sheet).getByRole("button", { name: "Add ₹5,000" }) as HTMLButtonElement).disabled).toBe(true);     // UPI needs its reference
    expect(within(sheet).getByText("Add the UPI or bank reference (UTR) so accounts can match it.")).toBeTruthy();
    await userEvent.click(within(sheet).getByRole("button", { name: "Cash" }));
    expect((within(sheet).getByLabelText("Received by") as HTMLInputElement).value).toBe("Jishanth");
    await userEvent.click(within(sheet).getByRole("button", { name: "Add ₹5,000" }));
    expect(set).toHaveBeenCalledWith({ payments: [f.payments[0], expect.objectContaining({ amount: "5000", method: "cash", paidOn: "2026-10-19", reference: "" })] });
    await userEvent.click(screen.getByRole("button", { name: "Remove the ₹10,000 UPI payment" }));
    expect(set).toHaveBeenLastCalledWith({ payments: [] });
  });

  it("a covered advance offers no link; Razorpay not connected says so and the switch is off", () => {
    const covered = preview({ schedule: { total: "70000.00", advance: "35000", advance_due: "2026-10-21", balance: "35000", balance_due: "2026-11-01", paid: "35000",
      advance_left: "0", balance_left: "35000", deposit: "10000" } });
    const { unmount } = wrap(<PaymentSection form={defaultForm(setup)} set={vi.fn()} setup={setup} preview={covered} />);
    expect(screen.getByText("The advance is covered")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    unmount();
    wrap(<PaymentSection form={{ ...defaultForm(setup), sendLink: true }} set={vi.fn()} preview={preview()}
      setup={{ ...setup, payments: { ...setup.payments, razorpay_connected: false } }} />);
    const sw = screen.getByRole("switch", { name: "Send a payment link on WhatsApp" }) as HTMLButtonElement;
    expect([sw.disabled, sw.getAttribute("aria-checked")]).toEqual([true, "false"]);
    expect(screen.getByText("Razorpay is not connected yet. Connect it in Settings, Payments.")).toBeTruthy();
  });
});

describe("tell the guest", () => {
  it("HAIP WhatsApp, my WhatsApp or later; the invoice box is only for HAIP's own message", async () => {
    const set = vi.fn();
    get.mockResolvedValue({ data: [{ id: "s2", key: "won", label: "Trip confirmed", is_closed_won: true }] });
    const { rerender } = wrap(<TellGuest form={{ ...defaultForm(setup), guest }} set={set} preview={preview()} />);
    expect(screen.getByRole("radio", { name: "Send from HAIP WhatsApp now" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("Attach the invoice (PDF)")).toBeTruthy();
    expect(await screen.findByText("Sharath's lead moves to Trip confirmed when you create the booking.")).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Send from my WhatsApp after creating" }));
    expect(set).toHaveBeenCalledWith({ confirm: "mine" });
    const qc = new QueryClient();
    rerender(<QueryClientProvider client={qc}><TellGuest form={{ ...defaultForm(setup), guest, confirm: "mine" }} set={set} preview={preview()} /></QueryClientProvider>);
    expect(screen.queryByLabelText("Attach the invoice (PDF)")).toBeNull();
    expect(screen.getByText(/your own WhatsApp opens on Sharath's chat with this text ready\. HAIP sends nothing\./)).toBeTruthy();
    expect(screen.getByTestId("wa-preview").textContent).toBe("Namaskara Sharath, your Ratha booking is confirmed.");
  });
});

describe("step marks", () => {
  it("a step holds its server sections: add-ons sit in Price", () => {
    const P: Problem[] = [{ section: "addons", message: "An add-on has no price.", live: false }];
    expect(stepMark("price", P, false, true)).toBe("todo");
    expect(stepMark("price", P, true, true)).toBe("bad");
    expect(stepMark("pay", P, true, true)).toBe("ok");
  });
});

describe("still needed + side card", () => {
  it("lists what is missing and each line jumps to its section", async () => {
    const onJump = vi.fn();
    const f = defaultForm(setup);
    wrap(<SummaryAside form={f} setup={setup} preview={preview()} set={vi.fn()} showErr={false} onCreate={vi.fn()} creating={false} onJump={onJump}
      problems={[{ section: "guest", message: "Pick the guest, or add a new one with their phone number.", live: false },
                 { section: "pay", message: "The advance due date is in the past.", live: true }]} />);
    const list = screen.getByTestId("still-needed");
    expect(within(list).getAllByRole("button").map(b => b.textContent)).toEqual([
      "Pick the guest, or add a new one with their phone number.", "The advance due date is in the past."]);
    await userEvent.click(within(list).getByText("The advance due date is in the past."));
    expect(onJump).toHaveBeenCalledWith("pay");
  });

  it("says Ready when nothing is missing", () => {
    wrap(<SummaryAside form={defaultForm(setup)} setup={setup} preview={preview()} set={vi.fn()} showErr={false} onCreate={vi.fn()} creating={false} onJump={vi.fn()} problems={[]} />);
    expect(screen.getByText("Ready. Ratha 1 is free and held while you create.")).toBeTruthy();
  });
});

describe("phone review sheet", () => {
  it("shows the summary, the WhatsApp text and Create; problems link back to their section", async () => {
    const onJump = vi.fn();
    const onCreate = vi.fn();
    const f = { ...defaultForm(setup), guest, checkIn: "2026-11-01", checkOut: "2026-11-03", packageKey: "coorg-48" };
    wrap(<ReviewSheet form={f} setup={setup} preview={preview()} set={vi.fn()} onJump={onJump} onClose={vi.fn()} onCreate={onCreate} creating={false}
      problems={[{ section: "veh", message: "Ratha 2 is booked 21–22 Oct (Manisha Rao). Pick Ratha 1 or other dates.", live: true }]} />);
    const dialog = screen.getByRole("dialog", { name: "Review and create" });
    expect(within(dialog).getByTestId("summary").textContent).toContain("Sharath N.");
    expect(within(dialog).getByText("Namaskara Sharath, your Ratha booking is confirmed.")).toBeTruthy();
    expect(within(dialog).getByText("Fix before creating")).toBeTruthy();
    await userEvent.click(within(dialog).getByText(/Ratha 2 is booked/));
    expect(onJump).toHaveBeenCalledWith("veh");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create booking" }));
    expect(onCreate).toHaveBeenCalled();
  });
});

describe("caravan clash", () => {
  it("a booked caravan says why in plain words and offers the free one", async () => {
    const set = vi.fn();
    const p = preview({ vehicles: { vehicles: [
      { property_id: "v1", name: "Ratha 1", state: "free", message: null, other: null },
      { property_id: "v2", name: "Ratha 2", state: "booked", message: "Ratha 2 is out with Manisha Rao until 12:00 pm on Thu 22 Oct. Pick Ratha 1 or other dates.",
        other: { type: "booking", guest: "Manisha Rao", from: "2026-10-21", to: "2026-10-22", from_time: "12:00", to_time: "12:00" } }],
      auto: { property_id: "v1", name: "Ratha 1", state: "free" }, message: null } });
    wrap(<VehicleSection form={{ ...defaultForm(setup), vehicle: "v2" }} set={set} setup={setup} preview={p} />);
    expect(screen.getByTestId("clash-message").textContent).toBe("Ratha 2 is out with Manisha Rao until 12:00 pm on Thu 22 Oct. Pick Ratha 1 or other dates.");
    expect(screen.getByText("Ratha 2 · Booked")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Use Ratha 1" }));
    expect(set).toHaveBeenCalledWith({ vehicle: "v1" });
  });
});

describe("receipt", () => {
  it("lists what HAIP did, open steps marked, with Open booking and New booking", async () => {
    const again = vi.fn();
    wrap(<Receipt onAgain={again} r={{ booking_id: "s1", ref: "#AB12CD34", vehicle: "Ratha 1", guest_name: "Sharath N.", total: "70000.00", inquiry_id: "i1",
      items: [{ done: true, kind: "booking", text: "Booking #AB12CD34 created on Ratha 1." },
              { done: false, kind: "payment", text: "Nothing paid yet. Reminder for Jishanth on Wed 21 Oct to collect the ₹35,000 advance." }] }} />);
    expect(screen.getByRole("heading", { name: "#AB12CD34 created on Ratha 1" })).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(items.map(i => i.getAttribute("data-done"))).toEqual(["true", "false"]);
    expect(screen.getByRole("link", { name: "Open booking" }).getAttribute("href")).toBe("/dashboard/bookings/s1");
    await userEvent.click(screen.getByRole("button", { name: "New booking" }));
    expect(again).toHaveBeenCalled();
    expect(screen.queryByTestId("send-mine")).toBeNull();                 // only when the agent chose their own WhatsApp
  });

  it("my WhatsApp: gets the number through the lead's logged reveal and opens the chat with the confirmation typed in", async () => {
    post.mockResolvedValue({ data: { phone: "+91 98000 00001" } });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;       // a computer: a new tab, this page stays
    wrap(<Receipt onAgain={vi.fn()} mine={{ text: "Namaskara Sharath, booked.", phone: null, name: "Sharath N." }}
      r={{ booking_id: "s1", ref: "#AB12CD34", vehicle: "Ratha 1", guest_name: "Sharath N.", total: "70000.00", inquiry_id: "i1", items: [] }} />);
    await userEvent.click(screen.getByRole("button", { name: /Send to Sharath from my WhatsApp/ }));
    expect(post).toHaveBeenCalledWith("/leads/i1/contact/reveal");
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://wa.me/919800000001?text=Namaskara%20Sharath%2C%20booked.", "_blank", "noopener,noreferrer"));
    open.mockRestore();
  });
});

describe("NewBookingFlow", () => {
  it("opens from a lead, and Create with problems flags the section and scrolls to it instead of saving", async () => {
    get.mockImplementation((url: string) => {
      if (url === "/bookings/compose/setup") return Promise.resolve({ data: setup });
      if (url === "/bookings/compose/context") return Promise.resolve({ data: { guest, lead: guest.open_lead, quotes: [], quote_id: null, trip: { check_in: "2026-11-01", check_out: "2026-11-02", guests: 8 } } });
      if (url === "/pipeline-stages") return Promise.resolve({ data: [{ id: "s1", key: "active", label: "Active", is_closed_won: false }, { id: "s2", key: "won", label: "Trip confirmed", is_closed_won: true }] });
      return Promise.resolve({ data: { results: [], recent: true } });
    });
    post.mockResolvedValue({ data: preview({ problems: [{ section: "trip", message: "Pick a package, or Custom trip.", live: false }] }) });
    wrap(<NewBookingFlow params={{ inquiry: "i1" }} />);
    await waitFor(() => expect(post).toHaveBeenCalledWith("/bookings/compose/preview", expect.objectContaining({ guest_id: "g1", check_in: "2026-11-01", guests: 8 })));
    await waitFor(() => expect(screen.getByTestId("mark-sec-guest").getAttribute("data-mark")).toBe("ok"));
    // The first step that still needs something opens by itself; the finished Guest step folds to one line.
    expect(await screen.findByRole("region", { name: "Trip" })).toBeTruthy();
    expect(screen.getByLabelText("Step 2 of 5")).toBeTruthy();
    const folded = screen.getByRole("button", { name: "Guest: open this step" });
    expect(folded.textContent).toContain("Sharath N.");
    expect(screen.getByRole("button", { name: "Price: open this step" }).textContent).toContain("₹70,000");
    await userEvent.click(folded);
    expect(screen.getByText("From lead")).toBeTruthy();
    // the won stage is the client's own name, never a fixed word
    expect(await screen.findByText("This booking is tied to Sharath's open lead (Active). It moves to Trip confirmed when you create it.")).toBeTruthy();
    expect(screen.getByTestId("mark-sec-trip").textContent).toBe("2");
    await userEvent.click(screen.getAllByRole("button", { name: "Create booking" })[0]);
    expect(screen.getByTestId("mark-sec-trip").textContent).toBe("!");
    expect(post).not.toHaveBeenCalledWith("/bookings/compose", expect.anything());
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "error", title: "Pick a package, or Custom trip." }));
    expect(screen.getByTestId("bottom-bar").textContent).toContain("1 to fix · Pick a package, or Custom trip.");
  });

  it("creates and shows the receipt", async () => {
    get.mockImplementation((url: string) => url === "/bookings/compose/setup" ? Promise.resolve({ data: setup })
      : Promise.resolve({ data: { guest, lead: guest.open_lead, quotes: [], quote_id: null, trip: { check_in: "2026-11-01", check_out: "2026-11-03" } } }));
    post.mockImplementation((url: string) => url === "/bookings/compose/preview" ? Promise.resolve({ data: preview() })
      : Promise.resolve({ data: { booking_id: "s1", ref: "#AB12CD34", vehicle: "Ratha 1", guest_name: "Sharath N.", total: "70000.00", inquiry_id: "i1",
          items: [{ done: true, kind: "booking", text: "Booking #AB12CD34 created on Ratha 1." }] } }));
    wrap(<NewBookingFlow params={{ guest: "g1" }} />);
    await screen.findAllByText("Sharath N.");
    await waitFor(() => expect(post).toHaveBeenCalledWith("/bookings/compose/preview", expect.anything()));
    await waitFor(() => expect(screen.getByTestId("mark-sec-trip").getAttribute("data-mark")).toBe("ok"));
    await userEvent.click(screen.getAllByRole("button", { name: "Create booking" })[0]);
    expect(await screen.findByTestId("receipt")).toBeTruthy();
    expect(post).toHaveBeenCalledWith("/bookings/compose", expect.objectContaining({ guest_id: "g1" }));
  });
});

describe("refusals are always shown", () => {
  function opened(postImpl: (url: string) => Promise<unknown>) {
    get.mockImplementation((url: string) => url === "/bookings/compose/setup" ? Promise.resolve({ data: setup })
      : Promise.resolve({ data: { guest, lead: guest.open_lead, quotes: [], quote_id: null, trip: { check_in: "2026-11-01", check_out: "2026-11-03" } } }));
    post.mockImplementation(postImpl);
    wrap(<NewBookingFlow params={{ guest: "g1" }} />);
  }
  const refuse = (status: number, detail: unknown) => Promise.reject({ response: { status, data: { detail } } });

  it("a 409 from Create is said in plain words in the review sheet and the side card", async () => {
    opened(url => url === "/bookings/compose/preview" ? Promise.resolve({ data: preview() })
      : refuse(409, { code: "booking", message: "That lead already has a booking", problems: [] }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/bookings/compose/preview", expect.anything()));
    await waitFor(() => expect(screen.getByTestId("mark-sec-trip").getAttribute("data-mark")).toBe("ok"));
    await userEvent.click(within(screen.getByTestId("bottom-bar")).getByRole("button", { name: "Review" }));
    const dialog = screen.getByRole("dialog", { name: "Review and create" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Create booking" }));
    const err = await within(dialog).findByTestId("create-error");
    expect(err.textContent).toContain("The booking was not created");
    expect(err.textContent).toContain("That lead already has a booking");
    expect(screen.getAllByTestId("create-error")).toHaveLength(2);                      // side card too
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "error", description: "That lead already has a booking" }));
  });

  it("a 422 lists the problems and flags their section", async () => {
    opened(url => url === "/bookings/compose/preview" ? Promise.resolve({ data: preview() })
      : refuse(422, { code: "still_needed", message: "Both caravans are booked on these dates.",
          problems: [{ section: "veh", message: "Both caravans are booked on these dates.", live: true }] }));
    await waitFor(() => expect(screen.getByTestId("mark-sec-trip").getAttribute("data-mark")).toBe("ok"));
    await userEvent.click(screen.getAllByRole("button", { name: "Create booking" })[0]);
    const err = await screen.findByTestId("create-error");
    expect(within(err).getByRole("button", { name: "Both caravans are booked on these dates." })).toBeTruthy();
    expect(screen.getByTestId("mark-sec-veh").textContent).toBe("!");
  });

  it("an error with no message still says what happened", async () => {
    opened(url => url === "/bookings/compose/preview" ? Promise.resolve({ data: preview() }) : refuse(500, undefined));
    await waitFor(() => expect(screen.getByTestId("mark-sec-trip").getAttribute("data-mark")).toBe("ok"));
    await userEvent.click(screen.getAllByRole("button", { name: "Create booking" })[0]);
    expect((await screen.findByTestId("create-error")).textContent).toContain("Something went wrong (error 500). Nothing was saved.");
  });
});

describe("one lead = one trip", () => {
  it("says up front that a lead with a booking gets a new lead for this trip", () => {
    const booked = { ...guest, open_lead: { ...guest.open_lead, booking: { booking_id: "s0", ref: "#AAE16D2A", check_in: "2026-10-25", check_out: "2026-10-27", span: "25–27 Oct" } } };
    wrap(<GuestSection form={{ ...defaultForm(setup), guest: booked, start: "scratch" }} set={vi.fn()} setup={setup} ctx={undefined}
      onPick={vi.fn()} onAddNew={vi.fn()} onUseQuote={vi.fn()} onScratch={vi.fn()} showErr={false} />);
    expect(screen.getByTestId("new-trip-note").textContent).toBe(
      "Sharath's lead already has booking #AAE16D2A (25–27 Oct). This booking starts a new lead for the new trip.");
  });
});

describe("package length", () => {
  const f = defaultForm(setup);
  it("check-out follows the package's nights; same day returns the same day; no rule keeps one night", () => {
    expect(packageLength({ ...setup.packages[0], nights: 2 }, "2026-11-12", f)).toMatchObject({ checkOut: "2026-11-14" });
    expect(packageLength({ ...setup.packages[0], nights: 0, product: "same_day" }, "2026-11-12", f))
      .toEqual({ checkOut: "2026-11-12", checkInTime: "10:00", checkOutTime: "20:00" });
    expect(packageLength({ ...setup.packages[1], nights: null }, "2026-11-12", f)).toEqual({ checkOut: "2026-11-13" });
  });
});

describe("new booking defaults", () => {
  it("start from the published payment terms and stay rules, not 50% and 12:00", () => {
    const f = defaultForm({ ...setup, settings: { ...setup.settings, advance_percent: "30.00" }, stay_times: { check_in: "14:00", check_out: "11:00" } });
    expect([f.advance, f.checkInTime, f.checkOutTime]).toEqual(["30", "14:00", "11:00"]);
    expect(toPayload(f).advance).toEqual({ percent: "30" });
  });

  it("keep 12:00 when no stay rules are published", () => {
    const f = defaultForm({ ...setup, stay_times: null });
    expect([f.checkInTime, f.checkOutTime]).toEqual(["12:00", "12:00"]);
  });
});

