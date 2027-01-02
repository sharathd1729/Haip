from fastapi import APIRouter
from app.api.v1.endpoints import (
    auth, calls, workspace_context, marketing_studio, marketing_agency, marketing_research, marketing_brain, marketing_creative, marketing_reels, marketing_ads, marketing_results, marketing_home, marketing_sources, marketing_strategy, lead_touches, lead_calls, lead_review, lead_evidence, lead_validity, lead_outcome, package_share, marketing_partners, marketing_channels, marketing_public, website, website_builder, website_design, website_v2, website_growth, website_google, website_seo_agency, website_public,
    tenants, users, guests, inquiries, conversations, properties,
    qa, integrations, email_channel, ical_feeds, api_keys, mobile_devices, personal_calls, personal_folders, personal_calendar, personal_asks, app_releases, meta_ads, meta_business, webhook_endpoints, booking_agenda, booking_compose, booking_detail, booking_extras, invoices, payments_razorpay, analytics, analytics_executive, instagram_insights, instagram_automations, wa_links, wa_growth, wa_flow_media, audit, sse, messaging, messaging_campaign_reports, wa_contacts, reports, reports_area, owner_brief, reports_crm, saved_replies, saved_views,
    webhooks_callerdesk, webhooks_acefone, webhooks_mcube, webhooks_whatsapp, webhooks_instagram,
    webhooks_dograh, webhooks_vobiz, vobiz_voice_twin, webhooks_whatsapp_personal,
    whatsapp_personal,
    voice_settings,
    ai_settings,
    voice_tools,
    automation_gears,
    agent_orchestrator,
    echo,
    mcp_tokens,
    capabilities,
    access_roles,
    oauth_consent,
    grievance, incidents, health, changelog, sample_data, admin_dlq,
    calculator, calendar, calendar_google, bookings,
    accounts,
    accounts_ledger,
    accounts_cash,
    accounts_money,
    leads,
    lead_autopilot,
    workflows,
    playbooks,
    pipeline_stages,
    lead_fields,
    automations,
    tasks,
    ivr,
    push,
    dashboard_overview, business_overview, impact,
    knowledge,
    knowledge_freshness,
    knowledge_unanswered,
    business_data,
    quotes,
    quote_calculator,
    itineraries,
    itinerary_public,
    sales_agent,
    agent_consults,
    analyst,
    analyst_public,
    chief,
    learning,
    ops,
    ops_files,
    ops_workspace,
    ops_packs,
    ops_portal,
    ops_work,
    ops_stays,
    ops_fleet,
    ops_guest_form_public,
    guest_addons,
    guest_app,
    ops_gps,
    sops,
    webhooks_gps,
    targets,
    work_queue,
    lead_activity,
    public_leads,
    public_assessment,
)

from app.api.v1.endpoints import wa_bot_settings as wa_bot_settings_ep  # noqa: E402 -- WhatsApp hours and welcome

api_router = APIRouter(prefix="/api/v1")

# Auth
api_router.include_router(auth.router)
from app.api.v1.endpoints import security_status  # noqa: E402 -- after the main block (import order)
api_router.include_router(security_status.router)

# Dashboard
api_router.include_router(dashboard_overview.router)
api_router.include_router(business_overview.router)
api_router.include_router(impact.router)
api_router.include_router(impact.public_router)
api_router.include_router(workspace_context.router)

# Metrics & Widgets catalogue

# Core app
api_router.include_router(tenants.router)
api_router.include_router(users.router)
api_router.include_router(guests.router)
api_router.include_router(inquiries.router)
api_router.include_router(pipeline_stages.router)
api_router.include_router(lead_fields.router)
api_router.include_router(conversations.router)
api_router.include_router(knowledge_freshness.router)
api_router.include_router(knowledge_unanswered.router)
api_router.include_router(knowledge.router)
api_router.include_router(business_data.router)
api_router.include_router(quotes.router)
api_router.include_router(quote_calculator.router)
api_router.include_router(itineraries.router)
api_router.include_router(itinerary_public.router)
api_router.include_router(sales_agent.router)
api_router.include_router(agent_consults.router)
api_router.include_router(wa_bot_settings_ep.router)
api_router.include_router(analyst.router)
api_router.include_router(analyst_public.router)
api_router.include_router(chief.router)
api_router.include_router(learning.router)
api_router.include_router(marketing_studio.router)
api_router.include_router(website_builder.router)   # before website.router: /websites/builder/*
api_router.include_router(website_design.router)    # POST /api/v1/website/design/generate
api_router.include_router(website_v2.router)        # /api/v1/website/{generate,domain/verify,public/tls-allow}
api_router.include_router(website_growth.router)   # before website.router: /websites/tracking, /report ...
api_router.include_router(website_google.router)   # before website.router: /websites/google/*
api_router.include_router(website_seo_agency.router)   # before website.router: /websites/grow, /seo-agency/*
api_router.include_router(website.router)
api_router.include_router(website_public.router)
api_router.include_router(marketing_agency.router)
api_router.include_router(marketing_research.router)
api_router.include_router(marketing_brain.router)
api_router.include_router(marketing_creative.router)
api_router.include_router(marketing_reels.router)
api_router.include_router(marketing_ads.router)
api_router.include_router(marketing_results.router)
api_router.include_router(marketing_home.router)   # studio Home: setup checklist, insights report
api_router.include_router(marketing_sources.router)  # research sources, signals, swipe file
api_router.include_router(marketing_strategy.router)  # theme radar, season calendar, shoot briefs, monthly deck
api_router.include_router(lead_touches.router)
api_router.include_router(lead_calls.router)   # POST /leads/{id}/log-call (a call from a personal phone)
api_router.include_router(lead_review.router)  # PUT /leads/{id}/lead-type, /leads/{id}/validation
api_router.include_router(lead_evidence.router)  # POST/GET /leads/{id}/evidence (chat exports, call recordings)
api_router.include_router(lead_validity.router)  # GET/PUT /lead-validity/settings (automatic valid-lead rule)
api_router.include_router(lead_outcome.router)  # GET/PUT /leads/{id}/outcome, POST .../outcome/propose (won/lost reason)
api_router.include_router(package_share.router)  # GET/POST /leads/{id}/package-share (Send package)
api_router.include_router(marketing_partners.router)
api_router.include_router(marketing_channels.router)
api_router.include_router(marketing_public.router)
api_router.include_router(ops.router)
api_router.include_router(ops_files.router)  # /ops/files/* (one ops file per booking)
api_router.include_router(ops_workspace.router)  # /ops/guest-form/config, /ops/money, /ops/files/{id}/money
api_router.include_router(ops_stays.router)  # /ops/files/* stay-only steps (villa, rental, homestay, room packs)
api_router.include_router(ops_packs.router)  # /ops/pack/* (packs as data), /ops/properties/{id}/self-check-in
api_router.include_router(ops_fleet.router)  # /ops/fleet/* (papers, defects, services, stock)
api_router.include_router(ops_guest_form_public.router)  # /public/ops/guest-form/{token} (no login)
api_router.include_router(guest_addons.public_router)  # /public/addons/{token} (no login)
api_router.include_router(guest_app.router)  # /public/app/{token} (guest app, no login)
api_router.include_router(guest_app.team_router)  # /public/team/{token} (staff phones, no login)
api_router.include_router(ops_work.router)  # /ops/work, /ops/jobs: tickets, cleans, checklists
api_router.include_router(ops_portal.router)  # /ops/board, /ops/requests, /ops/arrivals, /ops/guest-app ...
api_router.include_router(guest_addons.router)  # /ops/files/{id}/addons, /ops/addon-orders/{id}/approve|decline
api_router.include_router(ops_gps.router)  # /ops/gps/* (trackers, live map, trip track, alerts)
api_router.include_router(sops.router)  # /sops/* (Get found: dynamic SOPs)
api_router.include_router(targets.router)
api_router.include_router(work_queue.router)
api_router.include_router(lead_activity.router)
api_router.include_router(saved_replies.router)
api_router.include_router(saved_views.router)
api_router.include_router(properties.router)
api_router.include_router(calculator.router)
api_router.include_router(calendar_google.router)
api_router.include_router(calendar.router)
api_router.include_router(bookings.router)
api_router.include_router(booking_agenda.router)   # before booking_detail: /bookings/summary is not a booking id
api_router.include_router(booking_compose.router)   # /bookings/compose/* before /bookings/{id}
api_router.include_router(booking_detail.router)
api_router.include_router(booking_extras.router)
api_router.include_router(invoices.router)
api_router.include_router(accounts_money.router)  # /accounts/{vendors,bills,receipts,bill-payments,bank/*} (phases 3-4)
api_router.include_router(accounts_cash.router)  # /accounts/{petty,ota-payouts} (phase 4)
api_router.include_router(accounts_ledger.router)  # /accounts/ledger/* (the books: chart, entries, trial balance)
api_router.include_router(accounts.router)  # /accounts/* (P&L per booking and per month, overheads, GST, Excel)
api_router.include_router(calls.router)

# Leads360 — unified sales pipeline
api_router.include_router(leads.router)
api_router.include_router(lead_autopilot.router)
api_router.include_router(workflows.router)   # lead workflows: /workflows/* + /leads/{id}/journey|viewed|playbooks

# Intelligence
api_router.include_router(qa.router)
api_router.include_router(analytics.router)
api_router.include_router(reports.router)
api_router.include_router(reports_area.router)   # /reports/area/{tab}: the Reports page tabs
api_router.include_router(owner_brief.router)    # /notifications/owner-brief: daily brief delivery settings
api_router.include_router(reports_crm.router)   # /reports/daily-validation, /reports/checkin-coverage
api_router.include_router(analytics_executive.router)
api_router.include_router(instagram_insights.router)
api_router.include_router(instagram_automations.router)
api_router.include_router(wa_links.router)
api_router.include_router(wa_growth.router)   # /messaging/entry-links, /messaging/booking-form, send packages/form

# Integrations & compliance
api_router.include_router(api_keys.router)
from app.api.v1.endpoints import google_sheets  # noqa: E402 -- Google Sheets lead sync (/google-sheets)
api_router.include_router(google_sheets.router)
api_router.include_router(mobile_devices.router)        # Calls app: /devices/* (JWT or device token)
api_router.include_router(mobile_devices.calls_router)  # Calls app: /device-calls (device token)
from app.api.v1.endpoints import team_numbers as team_numbers_ep  # noqa: E402 -- Calls app team & office numbers
api_router.include_router(team_numbers_ep.router)       # /calls-app/team-numbers, /calls-app/calls/{id}/not-a-lead
from app.api.v1.endpoints import call_leads as call_leads_ep  # noqa: E402 -- which phone lines make leads
api_router.include_router(call_leads_ep.router)         # GET/PUT /call-leads/settings
from app.api.v1.endpoints import ai_guest_check as ai_guest_check_ep  # noqa: E402 -- AI guest check (contact_kind)
api_router.include_router(ai_guest_check_ep.router)     # GET/PUT /ai-guest-check/settings
from app.api.v1.endpoints import lead_check as lead_check_ep  # noqa: E402
api_router.include_router(lead_check_ep.router)     # Reports > Lead check
from app.api.v1.endpoints import home as home_ep  # noqa: E402 -- Home screen
api_router.include_router(home_ep.router)           # GET /dashboard/home
api_router.include_router(personal_calls.router)        # Personal workspaces: /me/calls, /me/reminders
api_router.include_router(personal_folders.router)      # Yaad folders: /me/folders
api_router.include_router(personal_calendar.router)     # Yaad calendar: /me/calendar
api_router.include_router(personal_asks.router)         # Ask Yaad chats: /me/asks
api_router.include_router(app_releases.router)          # Android in-app update: /app/android/version, /download
api_router.include_router(meta_ads.router)
api_router.include_router(meta_business.router)
api_router.include_router(webhook_endpoints.router)
api_router.include_router(payments_razorpay.router)
api_router.include_router(payments_razorpay.webhook_router)
# Before integrations.router: its POST /integrations/{kind}/connect would otherwise catch /integrations/email/connect.
api_router.include_router(email_channel.router)
api_router.include_router(integrations.router)
api_router.include_router(ical_feeds.router)
api_router.include_router(ical_feeds.public_router)
api_router.include_router(messaging.router)
api_router.include_router(wa_flow_media.router)   # POST /messaging/flows/media (flow canvas files)
api_router.include_router(messaging_campaign_reports.router)
api_router.include_router(wa_contacts.router)   # contact lists, bulk actions, drip enrol, growth
api_router.include_router(audit.router)
api_router.include_router(sse.router)

# Compliance
api_router.include_router(grievance.router)
# HAIP's own website leads (public intake + sales-workspace list)
api_router.include_router(public_leads.router)
api_router.include_router(public_assessment.router)
api_router.include_router(incidents.router)

# Health / status bar (X8)
api_router.include_router(health.router)

# Changelog (X9)
api_router.include_router(changelog.router)

# Sample data (O2 / O9)
api_router.include_router(sample_data.router)

# Admin: DLQ (B3)
api_router.include_router(admin_dlq.router)

# Automations
api_router.include_router(automations.router)
api_router.include_router(playbooks.router)

# Follow-up tasks
api_router.include_router(tasks.router)

# IVR call routing
api_router.include_router(ivr.router)

# PWA push notifications
api_router.include_router(push.router)

# Webhooks (no JWT required — use shared-secret auth)
api_router.include_router(webhooks_callerdesk.router)
api_router.include_router(webhooks_acefone.router)
api_router.include_router(webhooks_mcube.router)
api_router.include_router(webhooks_whatsapp.router)
api_router.include_router(webhooks_instagram.router)
api_router.include_router(webhooks_dograh.router)
api_router.include_router(voice_tools.router)
api_router.include_router(webhooks_gps.router)  # /webhooks/gps/{slug} (signed GPS push)
api_router.include_router(webhooks_vobiz.router)
api_router.include_router(vobiz_voice_twin.webhook_router)
api_router.include_router(webhooks_whatsapp_personal.router)
api_router.include_router(whatsapp_personal.router)
api_router.include_router(mcp_tokens.router)
api_router.include_router(capabilities.router)
api_router.include_router(access_roles.router)  # /roles (owner-defined access roles)
api_router.include_router(oauth_consent.router)
api_router.include_router(voice_settings.router)
api_router.include_router(ai_settings.router)
api_router.include_router(automation_gears.router)
api_router.include_router(agent_orchestrator.router)
api_router.include_router(echo.router)
