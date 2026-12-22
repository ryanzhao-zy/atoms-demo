import { notFound } from 'next/navigation';
import { getStore } from '@/lib/store';
import { getLlmMode } from '@/lib/llm';
import { reapStale } from '@/lib/reaper';
import type { ProjectDetailDTO } from '@/lib/types';
import WorkspaceClient from '@/components/WorkspaceClient';

export const dynamic = 'force-dynamic';

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const store = getStore();
  await reapStale(store).catch(() => {});
  const project = await store.getProject(id);
  if (!project) notFound();
  const [messages, versions, plans] = await Promise.all([
    store.listMessages(id),
    store.listVersions(id),
    store.listPlans(id),
  ]);
  const initial: ProjectDetailDTO = { project, messages, versions, plans };
  const llm = getLlmMode();
  return <WorkspaceClient initial={initial} llmMode={llm} />;
}
