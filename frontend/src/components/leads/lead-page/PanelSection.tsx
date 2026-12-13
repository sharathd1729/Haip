"use client";
// A lead-page section: a kit Card of its own, or (`bare`) a titled part inside a larger section, so the lead page can
// group parts that used to be separate cards (Person and source holds contact, where they came from and the review).
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";

export function PanelSection({ bare, title, description, actions, bodyClassName, testId, children }: {
  bare?: boolean; title: string; description?: ReactNode; actions?: ReactNode; bodyClassName?: string; testId?: string; children: ReactNode;
}) {
  if (bare) {
    return (
      <section aria-label={title} className="grid gap-2">
        <div className="flex items-start justify-between gap-2">
          <span className="grid min-w-0">
            <h3 className="text-[14px] font-bold text-[var(--haip-fg)]">{title}</h3>
            {description && <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">{description}</span>}
          </span>
          {actions}
        </div>
        <div className={cn("grid gap-3", bodyClassName)} data-testid={testId}>{children}</div>
      </section>
    );
  }
  return (
    <Card>
      <CardHeader title={title} description={description} actions={actions} />
      <CardBody className={cn("grid gap-3", bodyClassName)} data-testid={testId}>{children}</CardBody>
    </Card>
  );
}

/** The canvas's section: white, 1px border, 16px corners, a plain title (no coloured band). */
export function LeadSection({ title, note, actions, label, className, children }: {
  title?: ReactNode; note?: ReactNode; actions?: ReactNode; label?: string; className?: string; children: ReactNode;
}) {
  return (
    <section aria-label={label} className={cn("flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 py-4 sm:px-[18px]", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          {title && <h2 className="text-[16px] font-bold text-[var(--haip-fg)]">{title}</h2>}
          {note && <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">{note}</span>}
          {actions && <span className="ml-auto flex items-center gap-2">{actions}</span>}
        </div>
      )}
      {children}
    </section>
  );
}
