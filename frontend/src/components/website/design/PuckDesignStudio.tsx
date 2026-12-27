"use client";
// Website Builder v2 Studio — powered by Puck (@puckeditor/core).
// Editor chrome strictly uses HAIP's design system (--haip-*); the live canvas renders strictly in the client's
// chosen siteConfig.design tokens (--site-*) with Desktop / Tablet / Mobile viewports and inline editing.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Puck, usePuck, type Config, type Data } from "@puckeditor/core";
import "@puckeditor/core/puck.css";
import {
  ArrowLeft,
  BookOpen,
  Code2,
  Eye,
  FileStack,
  LayoutTemplate,
  Monitor,
  Palette,
  PencilRuler,
  Save,
  Settings2,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { btn, btnPrimary } from "@/components/marketing/studio/types";
import { useToast } from "@/components/ui/toast";
import api from "@/lib/api";
import type { MediaItem } from "@/lib/website";
import type { SiteEnv } from "@/site-blocks/types";
import type { LiveDataV2 } from "@/site-blocks/v2/types";
import {
  DesignSiteHeader,
  EditorialHero,
  GalleryMosaic,
  PropertyGrid,
  RatesAndInclusions,
  SpacesAndAmenities,
  StickyBookingBar,
  type DesignRenderCtx,
  type EditorialHeroProps,
  type GalleryMosaicProps,
  type PropertyGridProps,
  type RatesAndInclusionsProps,
  type SpacesAndAmenitiesProps,
  type StickyBookingBarProps,
} from "@/site-blocks/design/blocks";
import {
  AeoFaqAccordion,
  ConciergeFooter,
  ExperiencesAndItineraries,
  LocalAreaGuide,
  PartnerSpotlight,
  VerifiedReviewsWall,
  type AeoFaqAccordionProps,
  type ConciergeFooterProps,
  type ExperiencesAndItinerariesProps,
  type LocalAreaGuideProps,
  type PartnerSpotlightProps,
  type VerifiedReviewsWallProps,
} from "@/site-blocks/design/blocks-extra";
import {
  AddOnsAndExperiences,
  BannerCallout,
  ContactFormAndMap,
  CustomCardGrid,
  CustomSplitSection,
  RichTextSection,
  type AddOnsAndExperiencesProps,
  type BannerCalloutProps,
  type ContactFormAndMapProps,
  type CustomCardGridProps,
  type CustomSplitSectionProps,
  type RichTextSectionProps,
} from "@/site-blocks/design/blocks-manual";
import { buildDesignJsonLd } from "@/site-blocks/design/jsonld";
import { SiteDesignRenderer } from "@/site-blocks/design/SiteDesignRenderer";
import { STARTER_LAYOUTS, buildAiStarterFromHaip } from "@/site-blocks/design/starters";
import {
  designCssVars,
  googleFontsHref,
  normalizeDocPages,
  type BlogPost,
  type BrandKitSeed,
  type DesignStudioDoc,
  type PuckPageData,
  type SiteDesignConfig,
  type SiteIdentityConfig,
  type SitePage,
} from "@/site-blocks/design/tokens";
import "@/site-blocks/design/design-blocks.css";
import { PhotoThumb } from "../FieldPanel";
import { PhotoPicker } from "../PhotoPicker";
import { BlogPanel } from "./BlogPanel";
import { DesignPanel } from "./DesignPanel";
import { PagesPanel } from "./PagesPanel";
import { SiteSettingsPanel, type SiteOpsProps } from "./SiteSettingsPanel";

type ViewportKey = "desktop" | "tablet" | "mobile";
const VIEWPORT_WIDTHS: Record<ViewportKey, number> = { desktop: 1280, tablet: 768, mobile: 390 };

/** Syncs HAIP's top Desktop/Tablet/Mobile toggle directly to Puck's canvas, hides Puck's duplicate
 *  inner viewport bar, and auto-hides Puck's blank "Page" right sidebar until a block is selected. */
function PuckChromeSync({ viewport }: { viewport: ViewportKey }) {
  const { appState, dispatch } = usePuck();
  const targetWidth = VIEWPORT_WIDTHS[viewport];
  const hasSelection = Boolean(appState.ui.itemSelector);
  const currentWidth = appState.ui.viewports?.current?.width;
  const controlsVisible = appState.ui.viewports?.controlsVisible;
  const rightVisible = appState.ui.rightSideBarVisible;

  useEffect(() => {
    const patch: Record<string, unknown> = {};
    if (currentWidth !== targetWidth || controlsVisible !== false) {
      patch.viewports = {
        ...appState.ui.viewports,
        current: { width: targetWidth, height: "auto" },
        controlsVisible: false,
      };
    }
    if (rightVisible !== hasSelection) {
      patch.rightSideBarVisible = hasSelection;
    }
    if (Object.keys(patch).length > 0) {
      dispatch({ type: "setUi", ui: patch });
    }
  }, [targetWidth, hasSelection, currentWidth, controlsVisible, rightVisible, appState.ui.viewports, dispatch]);

  return null;
}

interface PuckDesignStudioProps {
  initialDoc: DesignStudioDoc;
  live: LiveDataV2 | null;
  media: MediaItem[];
  brandKit?: BrandKitSeed | null;
  siteHost?: string;
  onSave?: (doc: DesignStudioDoc) => Promise<void>;
  backHref?: string;
  siteOps?: SiteOpsProps;
}

export function PuckDesignStudio({
  initialDoc,
  live,
  media,
  brandKit,
  siteHost = "preview.haip.local",
  onSave,
  backHref = "/dashboard/marketing",
  siteOps,
}: PuckDesignStudioProps) {
  const { toast } = useToast();
  const [doc, setDoc] = useState<DesignStudioDoc>(() => ({
    ...initialDoc,
    schemaVersion: "2.0",
    pages: normalizeDocPages(initialDoc),
    blogPosts: initialDoc.blogPosts || [],
  }));
  const [activeSlug, setActiveSlug] = useState<string>("/");
  const [previewBlogSlug, setPreviewBlogSlug] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"design" | "pages" | "blog" | "settings">("design");
  const [previewDesign, setPreviewDesign] = useState<SiteDesignConfig | null>(null);
  const [puckKey, setPuckKey] = useState(0);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [viewport, setViewport] = useState<ViewportKey>("desktop");
  const [showDesign, setShowDesign] = useState(true);
  const [showStarters, setShowStarters] = useState(false);
  const [showJsonLd, setShowJsonLd] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genChecklist, setGenChecklist] = useState<{
    includedBlocks: string[];
    skippedBlocks: { block: string; reason: string }[];
    warnings: string[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<((ref: string) => void) | null>(null);

  const pickPhoto = useCallback((cb: (ref: string) => void) => setPicker(() => cb), []);

  const allPages = useMemo(() => normalizeDocPages(doc), [doc]);
  const activePage = useMemo(
    () => allPages.find(p => p.slug === activeSlug) || allPages[0],
    [allPages, activeSlug],
  );
  const activePuckData: PuckPageData = activePage?.puck || doc.puck;
  const activeNavLinks = useMemo(
    () => allPages.filter(p => p.published !== false && p.nav !== false).map(p => ({ label: p.title, href: p.slug })),
    [allPages],
  );
  const activeBlogPost: BlogPost | null = useMemo(
    () => (previewBlogSlug ? (doc.blogPosts || []).find(b => b.slug === previewBlogSlug) || null : null),
    [doc.blogPosts, previewBlogSlug],
  );

  const activeDesign = previewDesign ?? doc.siteConfig.design;
  const activeSiteConfig = useMemo(
    () => ({ ...doc.siteConfig, design: activeDesign }),
    [doc.siteConfig, activeDesign],
  );
  const activeDoc = useMemo<DesignStudioDoc>(
    () => ({ ...doc, siteConfig: activeSiteConfig }),
    [doc, activeSiteConfig],
  );

  // Load Google Fonts into the parent document for instant typography parity in preview mode.
  const fontsUrl = useMemo(() => googleFontsHref(activeDesign), [activeDesign]);
  useEffect(() => {
    const id = "haip-design-studio-fonts";
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== fontsUrl) link.href = fontsUrl;
  }, [fontsUrl]);

  const env = useMemo<SiteEnv>(
    () => ({
      mode: "editor",
      base: "",
      apiBase: null,
      query: {},
      stay: live?.stays_index?.[0] ? {
        id: live.stays_index[0].id,
        slug: live.stays_index[0].slug || "stay",
        name: live.stays_index[0].name,
        type: "",
        sleeps: live.stays_index[0].sleeps,
        max_adults: live.stays_index[0].sleeps,
        bedrooms: live.stays_index[0].bedrooms,
        bathrooms: live.stays_index[0].bathrooms ?? null,
        city: live.stays_index[0].city || "",
        photos: live.stays_index[0].photo ? [live.stays_index[0].photo] : [],
        amenities: live.stays_index[0].amenities || [],
        summary: live.stays_index[0].summary || "",
        rules: null,
        price_from: live.stays_index[0].from?.amount || null,
      } : null,
      assets: Object.fromEntries(
        media.filter(m => m.url).map(m => [m.id, { src: m.url as string, alt: m.alt_text || "" }]),
      ),
    }),
    [media, live],
  );

  // Merge live.assets (if any) with media picker URLs so editor never shows broken images.
  const mergedEnv = useMemo<SiteEnv>(() => {
    const assets: SiteEnv["assets"] = { ...env.assets };
    if (live?.assets) {
      for (const [id, a] of Object.entries(live.assets)) {
        if (!assets[id]) assets[id] = { src: a.src, alt: a.alt || "" };
      }
    }
    return { ...env, assets };
  }, [env, live]);

  const renderCtx = useMemo<DesignRenderCtx>(
    () => ({ env: mergedEnv, live, siteConfig: activeSiteConfig, isEditor: mode === "edit" }),
    [mergedEnv, live, activeSiteConfig, mode],
  );

  const clientVars = useMemo(() => designCssVars(activeDesign) as CSSProperties, [activeDesign]);
  const jsonLd = useMemo(
    () => buildDesignJsonLd(doc, live, { host: siteHost, includePrices: live?.price_mode === "grounded" }),
    [doc, live, siteHost],
  );

  const puckConfig = useMemo<Config>(() => {
    const components: Config["components"] = {
      EditorialHero: {
        label: "Editorial Hero",
        defaultProps: {
          layout: "fullbleed",
          eyebrow: "Direct Booking",
          headline: `Slow mornings at ${doc.siteConfig.name}`,
          subhead: "Thoughtfully designed stays surrounded by quiet nature and warm hospitality.",
          primaryCta: "Check availability",
          secondaryCta: "Explore stays",
          mediaRef: "",
        },
        fields: {
          layout: {
            type: "radio",
            label: "Layout",
            options: [
              { label: "Full-bleed", value: "fullbleed" },
              { label: "Split", value: "split" },
              { label: "Centered", value: "centered" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          headline: { type: "textarea", label: "Headline", contentEditable: true },
          subhead: { type: "textarea", label: "Subhead", contentEditable: true },
          primaryCta: { type: "text", label: "Primary button" },
          secondaryCta: { type: "text", label: "Secondary button" },
          mediaRef: {
            type: "custom",
            label: "Hero photo",
            render: ({ value, onChange }) => (
              <PhotoThumb
                refValue={typeof value === "string" ? value : ""}
                media={media}
                onPick={() => pickPhoto(ref => onChange(ref))}
                onClear={() => onChange("")}
              />
            ),
          },
        },
        render: props => EditorialHero(props as unknown as EditorialHeroProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      StickyBookingBar: {
        label: "Sticky Booking Bar",
        defaultProps: {
          position: "inline",
          heading: "Reserve direct for our best available terms",
          ctaLabel: "Check dates",
        },
        fields: {
          position: {
            type: "radio",
            label: "Placement",
            options: [
              { label: "Inline strip", value: "inline" },
              { label: "Sticky bar", value: "sticky" },
            ],
          },
          heading: { type: "text", label: "Heading", contentEditable: true },
          ctaLabel: { type: "text", label: "Button label" },
        },
        render: props => StickyBookingBar(props as unknown as StickyBookingBarProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      PropertyGrid: {
        label: "Property Grid (Live)",
        defaultProps: {
          sourceMode: "haip_live",
          layout: "alternating",
          eyebrow: "Accommodations",
          heading: "Spaces built to exhale",
          intro: "Every stay pulls live details, capacities, and availability from HAIP Properties.",
          showPricing: true,
        },
        fields: {
          sourceMode: {
            type: "radio",
            label: "Data source",
            options: [
              { label: "HAIP Live", value: "haip_live" },
              { label: "Preview sample", value: "preview" },
            ],
          },
          layout: {
            type: "radio",
            label: "Layout",
            options: [
              { label: "Alternating", value: "alternating" },
              { label: "Grid", value: "grid" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
          showPricing: {
            type: "radio",
            label: "Show live rates",
            options: [
              { label: "Yes", value: true },
              { label: "No", value: false },
            ],
          },
        },
        render: props => PropertyGrid(props as unknown as PropertyGridProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      RatesAndInclusions: {
        label: "Rates & Inclusions",
        defaultProps: {
          sourceMode: "haip_live",
          layout: "cards",
          eyebrow: "Rates & Packages",
          heading: "What your stay includes",
          intro: "Transparent inclusions and live pricing synced with your HAIP rate engine.",
        },
        fields: {
          sourceMode: {
            type: "radio",
            label: "Data source",
            options: [
              { label: "HAIP Live", value: "haip_live" },
              { label: "Preview sample", value: "preview" },
            ],
          },
          layout: {
            type: "radio",
            label: "Layout",
            options: [
              { label: "Cards", value: "cards" },
              { label: "Comparison table", value: "table" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
        },
        render: props => RatesAndInclusions(props as unknown as RatesAndInclusionsProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      GalleryMosaic: {
        label: "Gallery Mosaic (Consent)",
        defaultProps: {
          sourceMode: "haip_live",
          layout: "mosaic",
          eyebrow: "Gallery",
          heading: "Moments from the grounds",
          enforceGuestConsent: true,
        },
        fields: {
          layout: {
            type: "radio",
            label: "Layout",
            options: [
              { label: "Editorial mosaic", value: "mosaic" },
              { label: "Uniform grid", value: "grid" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          enforceGuestConsent: {
            type: "radio",
            label: "Enforce guest consent",
            options: [
              { label: "Yes", value: true },
              { label: "No", value: false },
            ],
          },
        },
        render: props => GalleryMosaic(props as unknown as GalleryMosaicProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      SpacesAndAmenities: {
        label: "Spaces & Amenities",
        defaultProps: {
          layout: "editorial",
          eyebrow: "Life on property",
          heading: "Curated comforts & shared spaces",
          intro: "Indoor calm and outdoor air, designed for unhurried gatherings.",
          items: [
            { title: "Outdoor living & lawns", description: "Shaded decks, morning light, and generous room for quiet gatherings.", icon: "nature" },
            { title: "Local dining & kitchen", description: "Fresh seasonal breakfasts and regional home-style meals prepared daily.", icon: "dining" },
            { title: "Evening bonfire lounge", description: "Unwind under the open sky with warm seating and acoustic calm.", icon: "fire" },
            { title: "High-speed connectivity", description: "Reliable Wi-Fi across suites and lounges for effortless workations.", icon: "wifi" },
          ],
        },
        fields: {
          layout: {
            type: "radio",
            label: "Header alignment",
            options: [
              { label: "Centered editorial", value: "editorial" },
              { label: "Left aligned", value: "grid" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
          items: {
            type: "array",
            label: "Spaces",
            getItemSummary: (item: Record<string, unknown>) => String(item.title || "Space"),
            arrayFields: {
              title: { type: "text", label: "Title" },
              description: { type: "textarea", label: "Description" },
              icon: {
                type: "select",
                label: "Icon",
                options: [
                  { label: "Nature", value: "nature" },
                  { label: "Dining", value: "dining" },
                  { label: "Bonfire", value: "fire" },
                  { label: "Wi-Fi", value: "wifi" },
                  { label: "Coffee", value: "coffee" },
                  { label: "Explore", value: "explore" },
                ],
              },
            },
          },
        },
        render: props => SpacesAndAmenities(props as unknown as SpacesAndAmenitiesProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      ExperiencesAndItineraries: {
        label: "Experiences & Itineraries",
        defaultProps: {
          sourceMode: "haip_live",
          layout: "timeline",
          eyebrow: "Experiences",
          heading: "How your days unfold",
          intro: "Curated rhythms synced from published itineraries or customized directly.",
        },
        fields: {
          sourceMode: {
            type: "radio",
            label: "Data source",
            options: [
              { label: "HAIP Live", value: "haip_live" },
              { label: "Custom items", value: "custom" },
            ],
          },
          layout: {
            type: "radio",
            label: "Layout",
            options: [
              { label: "Timeline", value: "timeline" },
              { label: "Cards", value: "cards" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
        },
        render: props =>
          ExperiencesAndItineraries(props as unknown as ExperiencesAndItinerariesProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      PartnerSpotlight: {
        label: "Partner Spotlight",
        defaultProps: {
          eyebrow: "Collaborators",
          heading: "Featured partners",
          intro: "Only confirmed, approved partners render on published websites.",
          partners: [],
        },
        fields: {
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
        },
        render: props =>
          PartnerSpotlight(props as unknown as PartnerSpotlightProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      VerifiedReviewsWall: {
        label: "Verified Reviews Wall",
        defaultProps: {
          layout: "grid",
          eyebrow: "Guest Reflections",
          heading: "Verified reviews",
        },
        fields: {
          layout: {
            type: "radio",
            label: "Layout",
            options: [
              { label: "Grid", value: "grid" },
              { label: "Strip", value: "strip" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
        },
        render: props =>
          VerifiedReviewsWall(props as unknown as VerifiedReviewsWallProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      LocalAreaGuide: {
        label: "Local Area Guide (AEO)",
        defaultProps: {
          eyebrow: "Neighbourhood",
          heading: "Around the property",
          intro: "Distances and seasonal notes structured for guests and AI search engines.",
          bestSeason: "October – March",
        },
        fields: {
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
          bestSeason: { type: "text", label: "Best season" },
        },
        render: props =>
          LocalAreaGuide(props as unknown as LocalAreaGuideProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      AeoFaqAccordion: {
        label: "AEO FAQ Accordion",
        defaultProps: {
          eyebrow: "Questions & Answers",
          heading: "Good to know",
          intro: "Emits FAQPage JSON-LD automatically from approved answers.",
        },
        fields: {
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
        },
        render: props =>
          AeoFaqAccordion(props as unknown as AeoFaqAccordionProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      ConciergeFooter: {
        label: "Concierge Footer",
        defaultProps: {
          tagline: doc.siteConfig.tagline || "Book direct for personal hosting and WhatsApp assistance.",
          ctaLabel: "Chat on WhatsApp",
          showPolicies: true,
        },
        fields: {
          tagline: { type: "textarea", label: "Footer tagline", contentEditable: true },
          ctaLabel: { type: "text", label: "WhatsApp button label" },
          showPolicies: {
            type: "radio",
            label: "Show policies link",
            options: [
              { label: "Yes", value: true },
              { label: "No", value: false },
            ],
          },
        },
        render: props =>
          ConciergeFooter(props as unknown as ConciergeFooterProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      CustomSplitSection: {
        label: "Split Section (Image + Text)",
        defaultProps: {
          imageSide: "left",
          eyebrow: "Highlight",
          heading: "Crafted for slow mornings",
          body: "Tell your story here. Use blank lines for paragraphs, '## ' for headings, or '- ' for bullet lists.",
          ctaLabel: "Explore",
          ctaHref: "#contact",
          mediaRef: "",
        },
        fields: {
          imageSide: {
            type: "radio",
            label: "Image side",
            options: [
              { label: "Left", value: "left" },
              { label: "Right", value: "right" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          body: { type: "textarea", label: "Body copy", contentEditable: true },
          ctaLabel: { type: "text", label: "Button label" },
          ctaHref: { type: "text", label: "Button link" },
          mediaRef: {
            type: "custom",
            label: "Photo",
            render: ({ value, onChange }) => (
              <PhotoThumb
                refValue={typeof value === "string" ? value : ""}
                media={media}
                onPick={() => pickPhoto(ref => onChange(ref))}
                onClear={() => onChange("")}
              />
            ),
          },
        },
        render: props => CustomSplitSection(props as unknown as CustomSplitSectionProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      CustomCardGrid: {
        label: "Custom Card Grid (2/3/4 col)",
        defaultProps: {
          columns: "3",
          eyebrow: "Highlights",
          heading: "What makes us different",
          intro: "Drag, reorder, or customize every card manually.",
        },
        fields: {
          columns: {
            type: "radio",
            label: "Columns",
            options: [
              { label: "2", value: "2" },
              { label: "3", value: "3" },
              { label: "4", value: "4" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
          cards: {
            type: "array",
            label: "Cards",
            getItemSummary: (item: Record<string, unknown>) => String(item.title || "Card"),
            arrayFields: {
              tag: { type: "text", label: "Tag" },
              title: { type: "text", label: "Title" },
              subtitle: { type: "textarea", label: "Subtitle" },
              href: { type: "text", label: "Link URL" },
            },
          },
        },
        render: props => CustomCardGrid(props as unknown as CustomCardGridProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      RichTextSection: {
        label: "Rich Text / Prose",
        defaultProps: {
          align: "left",
          eyebrow: "Editorial",
          heading: "Our Philosophy",
          body: "Write clean prose with blank lines for paragraphs.\n\n## Section heading\n\n> Pull quotes add visual pacing.\n\n- Bullet one\n- Bullet two",
        },
        fields: {
          align: {
            type: "radio",
            label: "Alignment",
            options: [
              { label: "Left", value: "left" },
              { label: "Centered", value: "center" },
            ],
          },
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          body: { type: "textarea", label: "Prose body", contentEditable: true },
        },
        render: props => RichTextSection(props as unknown as RichTextSectionProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      ContactFormAndMap: {
        label: "Contact Form & Map",
        defaultProps: {
          eyebrow: "Concierge",
          heading: "Send an enquiry",
          intro: "Connects straight into HAIP Leads on live websites.",
          submitLabel: "Send enquiry",
        },
        fields: {
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
          mapsUrl: { type: "text", label: "Google Maps link (optional)" },
          submitLabel: { type: "text", label: "Submit button label" },
        },
        render: props => ContactFormAndMap(props as unknown as ContactFormAndMapProps, renderCtx) as ReactNode as React.JSX.Element,
      },

      BannerCallout: {
        label: "Announcement Banner",
        defaultProps: {
          tone: "accent",
          heading: "Book direct for complimentary breakfast & flexible check-in",
          text: "Available on all weekend stays booked directly through our site.",
          ctaLabel: "Check dates",
          ctaHref: "#booking",
        },
        fields: {
          tone: {
            type: "radio",
            label: "Surface tone",
            options: [
              { label: "Accent", value: "accent" },
              { label: "Ink", value: "ink" },
              { label: "Soft", value: "soft" },
            ],
          },
          heading: { type: "text", label: "Headline", contentEditable: true },
          text: { type: "textarea", label: "Supporting line", contentEditable: true },
          ctaLabel: { type: "text", label: "Button label" },
          ctaHref: { type: "text", label: "Button link" },
        },
        render: props => BannerCallout(props as unknown as BannerCalloutProps) as ReactNode as React.JSX.Element,
      },

      AddOnsAndExperiences: {
        label: "Add-Ons & Activities",
        defaultProps: {
          eyebrow: "Curated Add-Ons",
          heading: "Make your stay unforgettable",
          intro: "Book or enquire about scuba diving, boat rides, cooking classes, and safaris via WhatsApp.",
        },
        fields: {
          eyebrow: { type: "text", label: "Eyebrow", contentEditable: true },
          heading: { type: "text", label: "Heading", contentEditable: true },
          intro: { type: "textarea", label: "Intro", contentEditable: true },
          items: {
            type: "array",
            label: "Add-Ons",
            getItemSummary: (item: Record<string, unknown>) => String(item.title || "Activity"),
            arrayFields: {
              title: { type: "text", label: "Activity name" },
              category: { type: "text", label: "Category badge" },
              price: { type: "text", label: "Price (₹)" },
              duration: { type: "text", label: "Duration" },
              description: { type: "textarea", label: "Description" },
            },
          },
        },
        render: props => AddOnsAndExperiences(props as unknown as AddOnsAndExperiencesProps, renderCtx) as ReactNode as React.JSX.Element,
      },
    };

    return {
      components,
      categories: {
        conversion: {
          title: "Conversion",
          components: ["EditorialHero", "StickyBookingBar", "PropertyGrid", "RatesAndInclusions"],
        },
        experience: {
          title: "Experience",
          components: ["GalleryMosaic", "SpacesAndAmenities", "ExperiencesAndItineraries", "AddOnsAndExperiences", "PartnerSpotlight"],
        },
        trust: {
          title: "Trust & AEO/GEO",
          components: ["VerifiedReviewsWall", "LocalAreaGuide", "AeoFaqAccordion", "ConciergeFooter"],
        },
        custom: {
          title: "Manual Custom Blocks",
          components: ["CustomSplitSection", "CustomCardGrid", "RichTextSection", "ContactFormAndMap", "BannerCallout"],
        },
      },
      root: {
        fields: {},
        render: ({ children }: { children?: ReactNode }) => {
          const firstFullbleed =
            activePuckData.content[0]?.type === "EditorialHero" &&
            (activePuckData.content[0]?.props?.layout || "fullbleed") === "fullbleed";
          const hasFooterBlock = activePuckData.content.some(c => c.type === "ConciergeFooter");
          const gf = doc.siteConfig.globalFooter;
          return (
            <div
              className="sd"
              data-color-mode={activeDesign.mode}
              data-header-style={activeDesign.headerStyle}
              style={{
                ...clientVars,
                minHeight: "100vh",
                paddingTop: activeDesign.headerStyle === "overlay" && !firstFullbleed ? "70px" : undefined,
              }}
            >
              <link rel="stylesheet" href={fontsUrl} />
              <DesignSiteHeader
                ctx={renderCtx}
                navLinks={activeNavLinks}
                onNavigate={slug => {
                  setPreviewBlogSlug(null);
                  setActiveSlug(slug);
                  setPuckKey(k => k + 1);
                }}
              />
              <main id="sd-main">{children}</main>
              {!hasFooterBlock &&
                ConciergeFooter(
                  { id: "global-footer", tagline: gf?.tagline, ctaLabel: gf?.ctaLabel, showPolicies: gf?.showPolicies },
                  renderCtx,
                )}
            </div>
          );
        },
      },
    };
  }, [activeDesign.headerStyle, activeDesign.mode, activeNavLinks, activePuckData.content, clientVars, doc.siteConfig.globalFooter, doc.siteConfig.name, doc.siteConfig.tagline, fontsUrl, media, pickPhoto, renderCtx]);

  const handleDesignChange = (next: SiteDesignConfig) => {
    setDoc(prev => ({ ...prev, siteConfig: { ...prev.siteConfig, design: next } }));
  };

  const handleApplyStarter = (starterId: string) => {
    const starter = STARTER_LAYOUTS.find(s => s.id === starterId);
    if (!starter) return;
    setDoc(prev => ({
      ...prev,
      siteConfig: {
        ...prev.siteConfig,
        design: starter.suggestedDesign
          ? { ...prev.siteConfig.design, ...starter.suggestedDesign }
          : prev.siteConfig.design,
      },
      puck: starter.build(prev.siteConfig.name),
    }));
    setPuckKey(k => k + 1);
    setShowStarters(false);
    toast({ variant: "success", title: `Applied "${starter.name}"`, description: "Everything is unlocked — remix freely." });
  };

  const handleApplyAiStarter = () => {
    const out = buildAiStarterFromHaip(doc.siteConfig.name, live, brandKit);
    setDoc(prev => ({
      ...prev,
      siteConfig: { ...prev.siteConfig, design: out.design },
      puck: out.puck,
    }));
    setPuckKey(k => k + 1);
    setShowStarters(false);
    toast({
      variant: "success",
      title: "Generated from HAIP",
      description: `Seeded from ${out.sourcesUsed.join(", ")}.`,
    });
  };

  const handleGenerateSite = async () => {
    setGenerating(true);
    try {
      const res = (
        await api.post<{
          doc: DesignStudioDoc;
          includedBlocks: string[];
          skippedBlocks: { block: string; reason: string }[];
          warnings: string[];
        }>("/website/generate", { preserveDesign: true })
      ).data;
      setDoc(res.doc);
      setPreviewDesign(null);
      setPuckKey(k => k + 1);
      setGenChecklist({
        includedBlocks: res.includedBlocks || [],
        skippedBlocks: res.skippedBlocks || [],
        warnings: res.warnings || [],
      });
      toast({
        variant: "success",
        title: "Draft generated",
        description: `${res.includedBlocks.length} blocks built from your live HAIP data. Live site untouched.`,
      });
    } catch (e) {
      toast({
        variant: "error",
        title: "Generation failed",
        description: e instanceof Error ? e.message : "Could not generate website draft.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!onSave) {
      toast({ variant: "success", title: "Draft ready", description: "Connect a live draft to persist changes." });
      return;
    }
    setSaving(true);
    try {
      await onSave(doc);
      toast({ variant: "success", title: "Draft saved", description: "Preview updated; publish when ready." });
    } catch (e) {
      toast({ variant: "error", title: "Not saved", description: e instanceof Error ? e.message : "Try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-[calc(100dvh-64px)] min-h-[640px] flex-col bg-[var(--haip-bg)] text-[var(--haip-fg)]">
      {/* Editor Chrome Toolbar (HAIP Design System) */}
      <header className="flex flex-wrap items-center gap-2 border-b border-[var(--haip-border)] bg-[var(--haip-card)] px-3 py-2">
        <Link href={backHref} className={btn} aria-label="Back to Website">
          <ArrowLeft size={16} aria-hidden="true" />
        </Link>
        <div className="mr-1 grid leading-tight">
          <span className="text-sm font-semibold">{doc.siteConfig.name}</span>
          <span className="text-[11px] text-[var(--haip-fg-muted)]">Puck Studio · Client Design Tokens</span>
        </div>

        {/* Edit / Live Preview Switcher */}
        <div className="flex rounded-full bg-[var(--haip-surface)] p-0.5" role="group" aria-label="Studio mode">
          <button
            type="button"
            aria-pressed={mode === "edit"}
            onClick={() => setMode("edit")}
            className={`flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
              mode === "edit" ? "bg-[var(--haip-card)] shadow-sm" : "text-[var(--haip-fg-muted)]"
            }`}
          >
            <PencilRuler size={13} aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
            className={`flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
              mode === "preview" ? "bg-[var(--haip-card)] shadow-sm" : "text-[var(--haip-fg-muted)]"
            }`}
          >
            <Eye size={13} aria-hidden="true" />
            Live Preview
          </button>
        </div>

        {/* Desktop / Tablet / Mobile Viewport Switcher */}
        <div className="flex rounded-full bg-[var(--haip-surface)] p-0.5" role="group" aria-label="Viewport size">
          {(
            [
              ["desktop", Monitor, "Desktop"],
              ["tablet", Tablet, "Tablet"],
              ["mobile", Smartphone, "Mobile"],
            ] as const
          ).map(([k, Icon, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={viewport === k}
              onClick={() => setViewport(k)}
              aria-label={label}
              title={`${label} (${VIEWPORT_WIDTHS[k]}px)`}
              className={`flex min-h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold ${
                viewport === k ? "bg-[var(--haip-card)] shadow-sm" : "text-[var(--haip-fg-muted)]"
              }`}
            >
              <Icon size={14} aria-hidden="true" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        <span className="flex-1" />

        <button type="button" className={btn} disabled={generating} onClick={handleGenerateSite}>
          <LayoutTemplate size={15} aria-hidden="true" />
          <span className="hidden md:inline">{generating ? "Generating…" : "Generate Site"}</span>
        </button>
        <button type="button" className={btn} onClick={() => setShowStarters(true)}>
          <span className="hidden md:inline">Layouts</span>
        </button>
        <button type="button" className={btn} onClick={() => setShowJsonLd(v => !v)} aria-pressed={showJsonLd}>
          <Code2 size={15} aria-hidden="true" />
          <span className="hidden md:inline">Schema</span>
        </button>
        <button
          type="button"
          className={btn}
          aria-pressed={showDesign}
          onClick={() => setShowDesign(v => !v)}
        >
          <Palette size={15} aria-hidden="true" />
          <span>Panel</span>
        </button>
        <button type="button" className={btnPrimary} disabled={saving} onClick={handleSave}>
          <Save size={15} aria-hidden="true" />
          {saving ? "Saving…" : "Save draft"}
        </button>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 flex-1 overflow-hidden">
          {mode === "edit" && activeSlug !== "/blog" ? (
            <Puck
              key={`${activeSlug}-${puckKey}`}
              config={puckConfig}
              data={activePuckData as unknown as Data}
              height="100%"
              iframe={{ enabled: true, waitForStyles: true }}
              ui={{
                rightSideBarVisible: false,
                viewports: {
                  current: { width: VIEWPORT_WIDTHS[viewport], height: "auto" },
                  controlsVisible: false,
                  options: [
                    { width: VIEWPORT_WIDTHS.mobile, height: "auto", label: "Mobile" },
                    { width: VIEWPORT_WIDTHS.tablet, height: "auto", label: "Tablet" },
                    { width: VIEWPORT_WIDTHS.desktop, height: "auto", label: "Desktop" },
                  ],
                },
              }}
              viewports={[
                { width: VIEWPORT_WIDTHS.mobile, height: "auto", label: "Mobile" },
                { width: VIEWPORT_WIDTHS.tablet, height: "auto", label: "Tablet" },
                { width: VIEWPORT_WIDTHS.desktop, height: "auto", label: "Desktop" },
              ]}
              overrides={{ header: () => <PuckChromeSync viewport={viewport} /> }}
              onChange={(nextData: Data) => {
                const updated: PuckPageData = {
                  root: { props: (nextData.root?.props || {}) as Record<string, unknown> },
                  content: nextData.content.map(c => ({
                    type: String(c.type),
                    props: {
                      ...(c.props as Record<string, unknown>),
                      id: String((c.props as { id?: string }).id || `${c.type}-${Math.random().toString(36).slice(2, 7)}`),
                    },
                  })),
                };
                setDoc(prev => {
                  const pages = normalizeDocPages(prev).map(p => (p.slug === activeSlug ? { ...p, puck: updated } : p));
                  return {
                    ...prev,
                    pages,
                    puck: activeSlug === "/" ? updated : prev.puck,
                  };
                });
              }}
            />
          ) : (
            <div className="flex h-full justify-center overflow-y-auto bg-[var(--haip-surface)] p-4 sm:p-6">
              <div
                className="w-full overflow-hidden rounded-xl border border-[var(--haip-border)] bg-white shadow-lg transition-all duration-200"
                style={{ maxWidth: VIEWPORT_WIDTHS[viewport], minHeight: "fit-content" }}
              >
                <SiteDesignRenderer
                  doc={activeDoc}
                  live={live}
                  env={mergedEnv}
                  activeSlug={previewBlogSlug ? "/blog" : activeSlug}
                  blogPost={activeBlogPost}
                  isEditor={false}
                  onNavigate={slug => {
                    if (slug.startsWith("/blog/")) {
                      setPreviewBlogSlug(slug.slice(6));
                      setActiveSlug("/blog");
                    } else {
                      setPreviewBlogSlug(null);
                      setActiveSlug(slug);
                    }
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Right Sidebar Chrome (HAIP tokens): Design | Pages | Blog | Settings */}
        {showDesign && (
          <aside
            aria-label="Studio inspector"
            className="flex w-[320px] shrink-0 flex-col border-l border-[var(--haip-border)] bg-[var(--haip-card)]"
          >
            <div className="grid grid-cols-4 border-b border-[var(--haip-border)] bg-[var(--haip-surface)] p-1" role="tablist">
              {(
                [
                  ["design", Palette, "Design"],
                  ["pages", FileStack, "Pages"],
                  ["blog", BookOpen, "Blog"],
                  ["settings", Settings2, "Settings"],
                ] as const
              ).map(([k, Icon, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={rightTab === k}
                  onClick={() => setRightTab(k)}
                  className={`flex min-h-8 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1 text-[10px] font-semibold transition ${
                    rightTab === k
                      ? "bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-sm"
                      : "text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)]"
                  }`}
                >
                  <Icon size={13} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {rightTab === "design" && (
                <DesignPanel
                  design={activeDesign}
                  brandKit={brandKit}
                  onPreviewDesign={setPreviewDesign}
                  onChange={next => {
                    setPreviewDesign(null);
                    handleDesignChange(next);
                  }}
                />
              )}
              {rightTab === "pages" && (
                <PagesPanel
                  pages={allPages}
                  activeSlug={activeSlug}
                  siteName={doc.siteConfig.name}
                  onSelect={slug => {
                    setPreviewBlogSlug(null);
                    setActiveSlug(slug);
                    setMode(slug === "/blog" ? "preview" : "edit");
                    setPuckKey(k => k + 1);
                  }}
                  onChange={(nextPages: SitePage[]) => {
                    setDoc(prev => ({
                      ...prev,
                      pages: nextPages,
                      puck: nextPages.find(p => p.slug === "/")?.puck || prev.puck,
                    }));
                  }}
                />
              )}
              {rightTab === "blog" && (
                <BlogPanel
                  posts={doc.blogPosts || []}
                  media={media}
                  onPickPhoto={pickPhoto}
                  onChange={(nextPosts: BlogPost[]) => setDoc(prev => ({ ...prev, blogPosts: nextPosts }))}
                  onPreviewBlog={slug => {
                    setActiveSlug("/blog");
                    setPreviewBlogSlug(slug || null);
                    setMode("preview");
                  }}
                />
              )}
              {rightTab === "settings" && (
                <SiteSettingsPanel
                  siteConfig={doc.siteConfig}
                  onChange={(nextCfg: SiteIdentityConfig) => setDoc(prev => ({ ...prev, siteConfig: nextCfg }))}
                  siteOps={siteOps}
                />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* JSON-LD Schema Drawer */}
      {showJsonLd && (
        <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-[var(--haip-border)] bg-[var(--haip-card)] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--haip-border)] px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold">Auto-generated JSON-LD</h3>
              <p className="text-[11px] text-[var(--haip-fg-muted)]">LodgingBusiness · AggregateRating · FAQPage</p>
            </div>
            <button type="button" className={btn} onClick={() => setShowJsonLd(false)} aria-label="Close schema panel">
              <X size={16} />
            </button>
          </div>
          <pre className="min-h-0 flex-1 overflow-auto bg-[var(--haip-surface)] p-4 font-mono text-[11px] leading-relaxed">
            {JSON.stringify(jsonLd, null, 2)}
          </pre>
        </div>
      )}

      {/* Optional Starting Layouts Modal */}
      {showStarters && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Starting layouts"
          onClick={() => setShowStarters(false)}
        >
          <div
            className="grid w-full max-w-[680px] gap-4 rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-5 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Choose a starting layout</h2>
                <p className="text-xs text-[var(--haip-fg-muted)]">
                  Every layout is completely unlocked — remix colors, fonts, spacing, and blocks freely afterwards.
                </p>
              </div>
              <button type="button" className={btn} onClick={() => setShowStarters(false)} aria-label="Close layouts">
                <X size={16} />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {STARTER_LAYOUTS.map(st => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => handleApplyStarter(st.id)}
                  className="grid gap-1 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-4 text-left transition hover:border-[var(--primary)]"
                >
                  <b className="text-sm font-semibold">{st.name}</b>
                  <span className="text-xs leading-relaxed text-[var(--haip-fg-muted)]">{st.description}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={handleApplyAiStarter}
                className="grid gap-1 rounded-xl border border-[var(--primary)] bg-[var(--haip-primary-tint)] p-4 text-left transition hover:opacity-90"
              >
                <b className="text-sm font-semibold">Generate from HAIP data</b>
                <span className="text-xs leading-relaxed text-[var(--haip-fg-muted)]">
                  Pre-fills Brand Kit tokens, Knowledge Base copy, approved media, stays, and packages.
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Improve Your Site Checklist (skipped blocks & warnings from 1-click generation) */}
      {genChecklist && (
        <div
          role="region"
          aria-label="Improve Your Site checklist"
          className="fixed bottom-4 left-4 z-50 w-full max-w-[360px] rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Improve Your Site</h3>
              <p className="text-[11px] text-[var(--haip-fg-muted)]">
                {genChecklist.includedBlocks.length} blocks built · saved as draft (live site untouched).
              </p>
            </div>
            <button type="button" className={btn} onClick={() => setGenChecklist(null)} aria-label="Dismiss checklist">
              <X size={14} />
            </button>
          </div>
          {genChecklist.skippedBlocks.length > 0 && (
            <ul className="mt-3 grid gap-1.5 text-xs">
              {genChecklist.skippedBlocks.map(s => (
                <li key={s.block} className="rounded-lg bg-[var(--haip-surface)] px-2.5 py-1.5">
                  <strong className="font-semibold">{s.block}:</strong>{" "}
                  <span className="text-[var(--haip-fg-muted)]">{s.reason}</span>
                </li>
              ))}
            </ul>
          )}
          {genChecklist.warnings.length > 0 && (
            <ul className="mt-2 grid gap-1 text-[11px] text-[var(--haip-status-warning-fg)]">
              {genChecklist.warnings.map((w, i) => (
                <li key={i} className="rounded bg-[var(--haip-status-warning-bg)] px-2 py-1">
                  {w}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <PhotoPicker
        open={!!picker}
        onClose={() => setPicker(null)}
        media={media}
        loading={false}
        onPick={ref => picker?.(ref)}
      />
    </div>
  );
}
