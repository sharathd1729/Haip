import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ default: { post: (...a: unknown[]) => post(...a) } }));

import { DocumentsField } from "./AutomationExtras";
import type { IgDocument } from "./automationTypes";

function Harness({ initial = [] as IgDocument[], onValue = (_: IgDocument[]) => {} }) {
  const [docs, setDocs] = useState<IgDocument[]>(initial);
  return <DocumentsField value={docs} onChange={v => { setDocs(v); onValue(v); }} />;
}

const pdf = (name = "Jade villas.pdf") => new File(["%PDF-1.7"], name, { type: "application/pdf" });

beforeEach(() => post.mockReset());
afterEach(cleanup);

describe("DocumentsField (PDF links in an Instagram automation)", () => {
  it("uploads a PDF and names its link after the file, editable", async () => {
    post.mockResolvedValue({ data: { kind: "file", key: "t1/ig_automations/a.pdf", filename: "Jade villas.pdf" } });
    const seen: IgDocument[][] = [];
    const { container } = render(<Harness onValue={v => seen.push(v)} />);
    expect(screen.getByRole("button", { name: /Add a PDF/ })).toBeTruthy();
    await userEvent.upload(container.querySelector("input[type=file]") as HTMLInputElement, pdf());
    await waitFor(() => expect(seen.at(-1)).toEqual([{ key: "t1/ig_automations/a.pdf", label: "Jade villas", filename: "Jade villas.pdf" }]));
    expect(post.mock.calls[0][0]).toBe("/instagram/automations/media");

    const label = screen.getByLabelText(/Words before the link to Jade villas.pdf/);
    await userEvent.clear(label);
    await userEvent.type(label, "Our villas");
    expect(seen.at(-1)?.[0].label).toBe("Our villas");
    expect(screen.getByRole("button", { name: /Add another PDF/ })).toBeTruthy();
  });

  it("refuses a file that is not a PDF and one over 25 MB, saying why", async () => {
    post.mockResolvedValue({ data: { kind: "image", key: "t1/ig_automations/a.jpg", filename: "a.jpg" } });
    const { container } = render(<Harness />);
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    await userEvent.upload(input, pdf("a.pdf"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/not a PDF/);

    const big = pdf("big.pdf");
    Object.defineProperty(big, "size", { value: 26 * 1048576 });
    post.mockClear();
    await userEvent.upload(input, big);
    expect((await screen.findByRole("alert")).textContent).toMatch(/26\.0 MB.*25 MB/);
    expect(post).not.toHaveBeenCalled();
  });

  it("removes a PDF and stops offering more at five", async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ key: `t1/ig_automations/${i}.pdf`, label: `PDF ${i}`, filename: `${i}.pdf` }));
    const seen: IgDocument[][] = [];
    render(<Harness initial={five} onValue={v => seen.push(v)} />);
    expect(screen.queryByRole("button", { name: /Add another PDF/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Remove 0.pdf" }));
    expect(seen.at(-1)?.map(d => d.key)).toEqual(five.slice(1).map(d => d.key));
    expect(screen.getByRole("button", { name: /Add another PDF/ })).toBeTruthy();
  });
});
