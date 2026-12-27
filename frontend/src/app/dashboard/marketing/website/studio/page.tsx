"use client";
// Website Builder v2 — Puck Design Studio route (/dashboard/marketing/website/studio).
// Loads live HAIP site data, media library, and Brand Kit, and opens the client-controlled Design Studio.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { PuckDesignStudio } from "@/components/website/design/PuckDesignStudio";
import { webApi } from "@/lib/website";
import { buildAiStarterFromHaip } from "@/site-blocks/design/starters";
import { isDesignDoc, type BrandKitSeed, type DesignStudioDoc } from "@/site-blocks/design/tokens";
import type { LiveDataV2 } from "@/site-blocks/v2/types";

export default function WebsiteStudioPage() {
  const site = useQuery({ queryKey: ["web-site"], queryFn: webApi.site, retry: false });
  const draft = useQuery({ queryKey: ["web-draft"], queryFn: webApi.draft, enabled: !!site.data, retry: false });
  const live = useQuery({
    queryKey: ["web-live-studio"],
    queryFn: webApi.live,
    enabled: !!site.data,
    retry: false,
  });
  const media = useQuery({ queryKey: ["web-media"], queryFn: webApi.media, enabled: !!site.data, retry: false });

  const liveV2 = (live.data as unknown as (LiveDataV2 & { brand_kit?: BrandKitSeed }) | null) ?? null;
  const brandKit = liveV2?.brand_kit ?? null;

  const initialDoc = useMemo<DesignStudioDoc>(() => {
    const rawDoc = draft.data?.doc as unknown;
    if (isDesignDoc(rawDoc)) return rawDoc;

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
  }, [draft.data?.doc, site.data?.name, liveV2, brandKit]);

  if (site.isLoading || (site.data && (draft.isLoading || live.isLoading))) {
    return (
      <div className="p-6">
        <Skeleton className="h-[75vh] w-full" />
      </div>
    );
  }

  return (
    <PuckDesignStudio
      initialDoc={initialDoc}
      live={liveV2}
      media={media.data || []}
      brandKit={brandKit}
      siteHost={site.data?.url?.replace(/^https?:\/\//, "") || "preview.haip.local"}
      onSave={async nextDoc => {
        if (!draft.data?.version?.sha256) {
          throw new Error("Create a website draft first before saving.");
        }
        await webApi.save(nextDoc as unknown as Parameters<typeof webApi.save>[0], draft.data.version.sha256);
        await draft.refetch();
      }}
    />
  );
}
