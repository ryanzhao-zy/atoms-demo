import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getStore } from '@/lib/store';
import PublishedView from '@/components/PublishedView';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const project = await getStore().getProjectBySlug(slug);
  return { title: project ? `${project.title} · Nucleus` : 'Nucleus' };
}

export default async function PublishedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await getStore().getProjectBySlug(slug);
  if (!project) notFound();
  // 发布环境：pinned → 固定版本；latest → 跟随 current
  const versionId =
    project.publishMode === 'pinned' && project.publishedVersionId
      ? project.publishedVersionId
      : project.currentVersionId;
  if (!versionId) notFound();
  return <PublishedView projectId={project.id} title={project.title} versionId={versionId} />;
}
