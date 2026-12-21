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
  if (!project || !project.currentVersionId) notFound();
  return (
    <PublishedView
      projectId={project.id}
      title={project.title}
      versionId={project.currentVersionId}
    />
  );
}
