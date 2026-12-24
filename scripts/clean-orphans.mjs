#!/usr/bin/env node
/**
 * 清理 Next dev 在 Windows 上泄漏的孤儿 PostCSS worker。
 * 背景:Windows 下 next dev 的子进程没有 Job Object 绑定,dev server 崩溃或被强杀后,
 * 这些 `.next/dev/build/postcss.js` worker 会残留(每个几 MB,实测一次上午泄漏 859 个 ≈ 5.8 GB)。
 * 只杀「命令行命中 postcss worker 且父进程已不存在」的 node.exe,绝不碰活着的 dev/start 进程。
 *   pnpm clean:orphans
 */
import { execSync } from 'node:child_process';
import os from 'node:os';

if (os.platform() !== 'win32') {
  console.log('[clean:orphans] 非 Windows 平台无此类泄漏,跳过');
  process.exit(0);
}

const ps = `
$orphans = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -match '\\.next[/\\\\]dev[/\\\\]build[/\\\\]postcss\\.js' -and
  -not (Get-Process -Id $_.ParentProcessId -ErrorAction SilentlyContinue)
}
$ids = @($orphans | ForEach-Object { $_.ProcessId })
$ids | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
Write-Output $ids.Count
`;

try {
  const out = execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { encoding: 'utf8' });
  const killed = Number(out.trim().split(/\r?\n/).pop() ?? '0');
  console.log(`[clean:orphans] 已清理孤儿 postcss worker:${Number.isFinite(killed) ? killed : '?'} 个`);
} catch (err) {
  console.error('[clean:orphans] 清理失败:', err instanceof Error ? err.message : err);
  process.exit(1);
}
