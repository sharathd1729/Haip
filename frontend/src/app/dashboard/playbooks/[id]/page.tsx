import { PlaybookCanvas } from "@/components/playbooks/PlaybookCanvas";

export default async function PlaybookDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PlaybookCanvas playbookId={id} />;
}
