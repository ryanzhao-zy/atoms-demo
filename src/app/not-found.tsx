import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="text-5xl">✦</div>
      <h1 className="text-xl font-semibold">页面不存在</h1>
      <p className="max-w-sm text-sm text-muted">这个链接可能已经失效，或者项目已被删除。</p>
      <Link
        href="/"
        className="mt-2 rounded-xl border border-line-2 bg-panel-2 px-4 py-2 text-sm text-ink transition hover:bg-panel-3"
      >
        回到首页
      </Link>
    </div>
  );
}
