import { Skeleton } from "@/components/ui/skeleton";

// Shows inside the dashboard shell while a page loads: a title row, a chip row and a card grid, sized like a typical page
// so the real content replaces it without a jump. The shell and its mint canvas stay put around it.
export default function DashboardLoading() {
  return (
    <div className="space-y-5 p-4 md:p-6" role="status" aria-busy="true">
      <div className="flex items-center gap-3.5">
        <Skeleton className="size-11 rounded-xl max-md:hidden" />
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
      </div>
      <Skeleton className="h-10 w-80 max-w-full rounded-full" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map(i => (
          <Skeleton key={i} className="h-44 rounded-[calc(var(--radius)+4px)]" />
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  );
}
