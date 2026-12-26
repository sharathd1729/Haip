// The guest app's own address (jolliday.genhaip.com; jolliday.localhost locally). Only guest pages open there: never HAIP's
// sign-in, dashboard or marketing pages.
export const isGuestAppHost = (host: string) => host.split(":")[0].toLowerCase().startsWith("jolliday.");

/** Where a path on that address goes: null = open it as it is. jolliday.genhaip.com/<business> is the short sign-in address
    a business can print; anything else shows "This address is not right". */
export function guestAppPath(path: string): string | null {
  if (path === "/r/app" || path.startsWith("/r/app/")) return null;
  const business = /^\/([a-z0-9][a-z0-9-]*)\/?$/.exec(path)?.[1];
  return `/r/app/in/${business ?? "-"}`;
}
