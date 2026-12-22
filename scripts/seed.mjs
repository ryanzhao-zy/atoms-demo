#!/usr/bin/env node
/**
 * 生成 Gallery 种子项目（v1.0 fast 模式：规划 → 自动批准 → 构建 → probe ok）
 *   node scripts/seed.mjs          # 若已有种子则跳过
 *   node scripts/seed.mjs --force  # 追加
 */
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

const PROMPTS = [
  '做一个个人财务看板，支持多账户余额、收支流水录入、分类筛选与搜索、月度预算进度、月度收支趋势图和分类占比图，数据用 localStorage 持久化，支持导出 JSON 与重置示例数据',
  '做一个团队项目看板，支持待办、进行中、完成三列任务流转，任务可编辑标题、优先级、负责人和截止日期，支持标签筛选与关键词搜索，顶部展示各列数量与完成率进度条，数据保存在浏览器本地',
  '做一个习惯打卡与健康周报应用，支持添加喝水、运动和阅读等多个习惯，每日打卡并记录数值，展示连续天数、周目标完成进度环、近 7 天趋势柱状图和本月打卡热力图，数据保存在浏览器本地',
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
