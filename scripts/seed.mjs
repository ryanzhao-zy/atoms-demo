#!/usr/bin/env node
/**
 * 生成 Gallery 种子项目（走真实流水线：本地 Mock 或线上配置的模型）。
 *   node scripts/seed.mjs
 *   BASE_URL=http://localhost:3000 node scripts/seed.mjs
 */
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

const PROMPTS = [
  '做一个极简待办清单，支持分类、状态筛选和进度统计',
  '做一个番茄钟专注计时器，25 分钟专注加 5 分钟休息，记录今天完成了几个番茄',
  '做一个极简记账本，记录每天的收支并按分类统计本月支出',
];

async function createSeed(prompt) {
  const res = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, seed: true }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let project = null;
  let version = null;
  let error = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, sep);
      buf = buf.slice(sep + 2);
      for (const line of frame.split('\n')) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const ev = JSON.parse(t.slice(5).trim());
        if (ev.type === 'project') project = ev.project;
        else if (ev.type === 'version') version = ev.version;
        else if (ev.type === 'error') error = ev.message;
      }
    }
  }
  return { project, version, error };
}

const before = await (await fetch(`${BASE}/api/projects`)).json();
if (before.seeds.length > 0 && !process.argv.includes('--force')) {
  console.log(`已存在 ${before.seeds.length} 个种子项目，跳过（加 --force 可继续追加）`);
  process.exit(0);
}

for (const prompt of PROMPTS) {
  const t0 = Date.now();
  const { project, version, error } = await createSeed(prompt);
  if (error || !version) {
    console.error(`✗ 失败: ${prompt} → ${error || 'no version'}`);
    process.exitCode = 1;
    continue;
  }
  console.log(`✓ ${project?.title || '(untitled)'} · v${version.number} · ${((Date.now() - t0) / 1000).toFixed(1)}s → /p/${project?.slug}`);
}
