import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const put = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api", () => ({ default: { put: (...a: unknown[]) => put(...a), post: (...a: unknown[]) => post(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { ContactTypeControl, ContactTypeSuggestion, OtherEnquiries, StageBar, StageSuggestion } from "./PersonBits";
import type { LeadDetail, PipelineStage } from "./types";

const stage = (id: string, key: string, order: number, extra: Partial<PipelineStage> = {}): PipelineStage =>
  ({ id, key, label: key[0].toUpperCase() + key.slice(1), order, category: "valid", is_closed_won: false, is_closed_lost: false, is_default_entry: false, ...extra });
const STAGES = [stage("s0", "rnr", 0, { category: "invalid" }), stage("s1", "active", 1), stage("s2", "sold", 2, { is_closed_won: true }),
  stage("s3", "lost", 3, { is_closed_lost: true })];
const lead = (extra: Partial<LeadDetail> = {}): LeadDetail =>
  ({ inquiry_id: "i1", guest_id: "g1", display_name: "Monika", inquiry_stage: "new", stage_key: "active", ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => { cleanup(); put.mockReset().mockResolvedValue({ data: {} }); post.mockReset().mockResolvedValue({ data: {} }); });

describe("contact type", () => {
  it("lets a person set the type and confirm or dismiss HAIP's suggestion", async () => {
    const l = lead({ contact_type: "guest", contact_type_suggestion: { type: "partner_collab", label: "Partner / collab", reason: "In the Collab stage." } });
    wrap(<><ContactTypeControl lead={l} canEdit /><ContactTypeSuggestion lead={l} canEdit /></>);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Contact type" }), "vendor");
    expect(put).toHaveBeenCalledWith("/leads/i1/contact-type", { contact_type: "vendor" });
    await userEvent.click(screen.getByRole("button", { name: "Mark as Partner / collab" }));
    expect(put).toHaveBeenLastCalledWith("/leads/i1/contact-type", { contact_type: "partner_collab" });
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(post).toHaveBeenCalledWith("/leads/i1/contact-type/dismiss", { contact_type: "partner_collab" });
  });

  it("shows no controls to a role that cannot edit", () => {
    const l = lead({ contact_type: "vendor", contact_type_suggestion: { type: "vendor", label: "Vendor", reason: "x" } });
    wrap(<><ContactTypeControl lead={l} canEdit={false} /><ContactTypeSuggestion lead={l} canEdit={false} /></>);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Vendor")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("stage bar and suggestion", () => {
  it("draws only the board stages and opens the stage sheet", async () => {
    const run = vi.fn();
    wrap(<StageBar stages={STAGES} stageKey="active" run={run} canEdit />);
    await userEvent.click(screen.getByRole("button", { name: "Stage 1 of 3: Active. Change stage" }));
    expect(run).toHaveBeenCalledWith("stage");
  });

  it("applies a forward move in one tap", async () => {
    const run = vi.fn();
    wrap(<StageSuggestion lead={lead({ recommended_actions: [{ action_type: "move_stage", label: "Move to Sold", action_config: { new_stage_id: "s2" } }] })}
      stages={STAGES} run={run} canEdit />);
    await userEvent.click(screen.getByRole("button", { name: /Apply: Sold/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/automations/actions/execute",
      { action_type: "move_stage", entity_refs: { inquiry_id: "i1" }, action_config: { new_stage_id: "s2" }, source: "lead_detail" }));
  });

  it("sends a Lost suggestion through the reason sheet instead of applying it", async () => {
    const run = vi.fn();
    wrap(<StageSuggestion lead={lead({ recommended_actions: [{ action_type: "move_stage", label: "Mark Lost", action_config: { new_stage_id: "s3" } }] })}
      stages={STAGES} run={run} canEdit />);
    await userEvent.click(screen.getByRole("button", { name: "Mark lost (add a reason)" }));
    expect(run).toHaveBeenCalledWith("lost");
    expect(post).not.toHaveBeenCalled();
  });
});

describe("other open enquiries", () => {
  it("links each one to its own lead page", () => {
    wrap(<OtherEnquiries lead={lead({ other_open_enquiries: [{ inquiry_id: "i2", stage_label: "Active", check_in: "2026-12-20" }] })} />);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/dashboard/leads/i2");
  });
});
