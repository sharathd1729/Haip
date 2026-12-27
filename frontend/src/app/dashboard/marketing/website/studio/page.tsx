"use client";
// Website Builder v2 — Canonical Puck Design Studio (/dashboard/marketing/website/studio).
// Handles module activation, first-time site creation, non-destructive legacy draft guard,
// Publish / Pause / Custom Domains in Settings, and the client-controlled Design Studio.
import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";
import { Card, EmptyState } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { btn, btnPrimary } from "@/components/marketing/studio/types";
import { PuckDesignStudio } from "@/components/website/design/PuckDesignStudio";
import { errorCode, statusOf, webApi, webError } from "@/lib/website";
import { buildAiStarterFromHaip } from "@/site-blocks/design/starters";
import { isDesignDoc, type BrandKitSeed, type DesignStudioDoc } from "@/site-blocks/design/tokens";
import type { LiveDataV2 } from "@/site-blocks/v2/types";

export default function WebsiteStudioPage() {
  const { data: session } = useSession();
  const role = String(session?.user?.role || "");
  const canApprove = role === "owner" || role === "manager";

  const site = useQuery({ queryKey: ["web-site"], queryFn: webApi.site, retry: false });
  const draft = useQuery({ queryKey: ["web-draft"], queryFn: webApi.draft, enabled: !!site.data, retry: false });
  const live = useQuery({
    queryKey: ["web-live-studio"],
    queryFn: webApi.live,
    enabled: !!site.data,
    retry: false,
  });
  const media = useQuery({ queryKey: ["web-media"], queryFn: webApi.media, enabled: !!site.data, retry: false });

  const activate = useMutation({
    mutationFn: () => api.post("/workspace/modules/website/activate"),
    onSuccess: () => {
      [3000, 8000, 20000].forEach(ms => setTimeout(() => site.refetch(), ms));
    },
  });
  const createSite = useMutation({
    mutationFn: () => api.post("/website/generate", { preserveDesign: false }),
    onSuccess: async () => {
      await site.refetch();
      await draft.refetch();
    },
  });

  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);

  const liveV2 = (live.data as unknown as (LiveDataV2 & { brand_kit?: BrandKitSeed }) | null) ?? null;
  const brandKit = liveV2?.brand_kit ?? null;
  const rawDraftDoc = draft.data?.doc as unknown;
  const isLegacyDraft = Boolean(rawDraftDoc && !isDesignDoc(rawDraftDoc));

  const initialDoc = useMemo<DesignStudioDoc>(() => {
    if (isDesignDoc(rawDraftDoc)) return rawDraftDoc;

    const name = site.data?.name || liveV2?.doc?.site?.name || "Your Property";
    const seeded = buildAiStarterFromHaip(name, liveV2, brandKit);
    const contact = liveV2?.doc?.site?.contact || { phone: "", whatsapp: "", email: "", address: "" };
    return {
      spec_version: 2,
      engine: "puck-design",
      siteConfig: {
        name,
        tagline: liveV2?.doc?.site?.tagline || "",
        logo: liveV2?.doc?.site?.brand?.logo || (brandKit?.logo_asset_id ? `asset:${brandKit.logo_asset_id}` : null),
        showName: true,
        contact,
        social: liveV2?.doc?.site?.social || {},
        design: seeded.design,
      },
      puck: seeded.puck,
    };
  }, [rawDraftDoc, site.data?.name, liveV2, brandKit]);

  const handleConvertToNewV2Draft = async () => {
    setConverting(true);
    setConvertError(null);
    try {
      // Creates a NEW SiteVersion draft row; the legacy draft stays safely preserved in version history.
      await api.post("/website/generate", { preserveDesign: false });
      await draft.refetch();
      await site.refetch();
    } catch (e) {
      setConvertError(webError(e, "Could not create a new v2 draft. Try again."));
    } finally {
      setConverting(false);
    }
  };

  if (site.isLoading || (site.data && (draft.isLoading || live.isLoading))) {
    return (
      <div className="p-6">
        <Skeleton className="h-[75vh] w-full" />
      </div>
    );
  }

  if (site.isError) {
    const code = errorCode(site.error);
    const status = statusOf(site.error);
    const moduleOff =
      status === 403 &&
      (code === "module_not_enabled" ||
        JSON.stringify((site.error as { response?: { data?: unknown } })?.response?.data ?? "").includes("module_not_enabled"));

    return (
      <div className="mx-auto max-w-[720px] p-6">
        <Card>
          <EmptyState
            title={
              code === "no_site"
                ? "Create your website"
                : moduleOff
                  ? "Website is not switched on"
                  : status === 403
                    ? "Your role can't open the website builder"
                    : "Couldn't load the website builder"
            }
            hint={
              code === "no_site"
                ? "Generate a starter Website Builder v2 draft directly from your properties, Brand Kit, and approved photos."
                : moduleOff
                  ? role === "owner"
                    ? "Switch it on to launch Website Builder v2."
                    : "Ask the workspace owner to switch it on."
                  : webError(site.error, "Try again in a moment.")
            }
            action={
              code === "no_site" && canApprove ? (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={createSite.isPending}
                  onClick={() => createSite.mutate()}
                >
                  {createSite.isPending ? "Generating…" : "Generate my website"}
                </button>
              ) : moduleOff && role === "owner" ? (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={activate.isPending || activate.isSuccess}
                  onClick={() => activate.mutate()}
                >
                  {activate.isSuccess ? "Switching on…" : "Switch on Website"}
                </button>
              ) : !moduleOff && status !== 403 ? (
                <button type="button" className={btn} onClick={() => site.refetch()}>
                  Try again
                </button>
              ) : null
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {isLegacyDraft && (
        <div
          role="alert"
          data-testid="legacy-draft-banner"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--haip-status-warning-fg)]/30 bg-[var(--haip-status-warning-bg)] px-4 py-3 text-sm text-[var(--haip-status-warning-fg)]"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold">
              Legacy draft detected — convert to a new v2 draft or keep existing.
            </p>
            <p className="text-xs opacity-90">
              Saving is paused so your existing unpublished draft is never silently overwritten.
            </p>
            {convertError && <p className="text-xs font-semibold text-[var(--haip-status-danger-fg)]">{convertError}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/dashboard/marketing"
              className="inline-flex min-h-9 items-center rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-xs font-semibold text-[var(--haip-fg)] hover:bg-[var(--haip-surface)]"
            >
              Keep existing draft
            </Link>
            <button
              type="button"
              disabled={converting}
              onClick={handleConvertToNewV2Draft}
              className="inline-flex min-h-9 items-center rounded-lg bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-60"
            >
              {converting ? "Creating v2 draft…" : "Convert to new v2 draft"}
            </button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1">
        <PuckDesignStudio
          initialDoc={initialDoc}
          live={liveV2}
          media={media.data || []}
          brandKit={brandKit}
          siteHost={site.data?.url?.replace(/^https?:\/\//, "") || "preview.haip.local"}
          backHref="/dashboard/marketing"
          siteOps={
            site.data
              ? {
                  site: site.data,
                  canApprove,
                  onPublish: async () => {
                    if (isLegacyDraft) {
                      throw new Error("Convert to a new v2 draft before publishing from the Studio.");
                    }
                    const draftId = site.data?.draft?.id || draft.data?.version?.id;
                    if (!draftId) throw new Error("Save a draft before publishing.");
                    await webApi.publish(draftId);
                    await site.refetch();
                    await draft.refetch();
                  },
                  onPause: async (pause: boolean) => {
                    await webApi.pause(pause);
                    await site.refetch();
                  },
                  onAddDomain: async (hostname: string) => {
                    await webApi.addDomain(hostname);
                    await site.refetch();
                  },
                  onVerifyDomain: async (id: string, hostname: string) => {
                    await api.post("/website/domain/verify", { domain_id: id, hostname });
                    await site.refetch();
                  },
                  onRemoveDomain: async (id: string) => {
                    await webApi.removeDomain(id);
                    await site.refetch();
                  },
                }
              : undefined
          }
          onSave={async nextDoc => {
            if (isLegacyDraft) {
              throw new Error(
                "Legacy draft detected. Convert to a new v2 draft first so your existing draft is not overwritten.",
              );
            }
            if (!draft.data?.version?.sha256) {
              throw new Error("Create a website draft first before saving.");
            }
            await webApi.save(nextDoc as unknown as Parameters<typeof webApi.save>[0], draft.data.version.sha256);
            await draft.refetch();
            await site.refetch();
          }}
        />
      </div>
    </div>
  );
}
