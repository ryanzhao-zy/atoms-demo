'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getPreviewOrigin } from '@/lib/client/preview';
import { PERF_CONSOLE_AVAILABLE } from '@/lib/perf/available';

interface Props {
  projectId: string;
  title: string;
  versionId: string;
}

/** 发布页：全屏渲染生成的应用（iframe 沙箱 + 独立 origin） */
export default function PublishedView({ projectId, title, versionId }: Props) {
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    setOrigin(getPreviewOrigin());
  }, []);

  const src = `${origin}/api/versions/${versionId}/raw?bridge=0${PERF_CONSOLE_AVAILABLE ? '&perf=1' : ''}`;

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-white">
      <iframe
        src={src}
        title={title}
        className="h-full w-full border-0 bg-white"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
        referrerPolicy="no-referrer"
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-4">
        <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-white/15 bg-black/75 py-1.5 pl-3 pr-1.5 text-xs text-white/85 shadow-2xl backdrop-blur">
          <span className="flex items-center gap-1.5">
            <span className="grid size-4 place-items-center rounded bg-gradient-to-br from-[#8b6cff] to-[#22b8d6] text-[9px] font-bold text-white">
              N
            </span>
            Built with Nucleus
          </span>
          <Link
            href={`/project/${projectId}`}
            className="rounded-full bg-white/10 px-2.5 py-1 font-medium text-white transition hover:bg-white/20"
          >
            查看生成过程 →
          </Link>
        </div>
      </div>
    </div>
  );
}
