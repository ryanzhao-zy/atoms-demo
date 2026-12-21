#!/usr/bin/env node
/**
 * 生成 Gallery 种子项目（v1.0 fast 模式：规划 → 自动批准 → 构建 → probe ok）
 *   node scripts/seed.mjs          # 若已有种子则跳过
 *   node scripts/seed.mjs --force  # 追加
 */
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

const PROMPTS = [
  '做一个极简待办清单，支持分类、状态筛选和进度统计',
  '做一个番茄钟专注计时器，25 分钟专注加 5 分钟休息，记录今天完成了几个番茄',
  '做一个极简记账本，记录每天的收支并按分类统计本月支出',
];

async function readSSE(res) {
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const events = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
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
        if (t.startsWith('data:')) events.push(JSON.parse(t.slice(5).trim()));
      }
    }
  }
  return events;
}

async function createSeed(prompt) {
  const t0 = Date.now();
  const events = await readSSE(
    await fetch(`${BASE}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, mode: 'fast', seed: true }),
    }),
  );
  let project = null;
  let error = null;
  for (const ev of events) {
    if (ev.type === 'project') project = ev.project;
    if (ev.type === 'error') error = ev.message;
  }
  if (!project) return { error: error || 'no project event' };
  let probeReq = [...events].reverse().find((e) => e.type === 'probe_request');
  let lastError = error;
  for (let attempt = 0; attempt < 3 && probeReq; attempt++) {
    const probeEvents = await readSSE(
      await fetch(`${BASE}/api/projects/${project.id}/probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId: probeReq.versionId, ok: true, issues: [] }),
      }),
    );
    lastError = probeEvents.find((e) => e.type === 'error')?.message ?? null;
    if (probeEvents.some((e) => e.type === 'done' && e.status === 'ready')) {
      return { project, seconds: (Date.now() - t0) / 1000, error: null };
    }
    probeReq = probeEvents.find((e) => e.type === 'probe_request');
  }
  return { project, error: lastError || 'probe not finished' };
}

const before = await (await fetch(`${BASE}/api/projects`)).json();
if (before.seeds.length > 0 && !process.argv.includes('--force')) {
  console.log(`已存在 ${before.seeds.length} 个种子项目，跳过（--force 追加）`);
  process.exit(0);
}

for (const prompt of PROMPTS) {
  const res = await createSeed(prompt);
  if (res.error || !res.project) {
    console.error(`✗ 失败: ${prompt} → ${res.error}`);
    process.exitCode = 1;
    continue;
  }
  console.log(`✓ ${res.project.title} · ${res.seconds.toFixed(1)}s → /p/${res.project.slug}`);
}
