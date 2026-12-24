import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSandboxRun, sandboxFixHints } from './report.ts';
import { sandboxProfile, sandboxStatus, verifyArtifact } from './index.ts';
import type { SandboxObservation } from './types.ts';

function obs(overrides: Partial<SandboxObservation> = {}): SandboxObservation {
  return {
    engine: 'playwright',
    runtime: 'chromium',
    durationMs: 1200,
    loaded: true,
    consoleErrors: [],
    pageErrors: [],
    blockedRequests: [],
    longTasks: { count: 0, maxMs: 0 },
    viewports: [
      {
        width: 390,
        height: 844,
        overflowX: 0,
        buttons: 4,
        inputs: 1,
        clicksTested: 2,
        clicksChanged: 2,
        textLength: 260,
        shotBytes: 20480,
        shotHash: 'abc123def456',
      },
    ],
    ...overrides,
  };
}

const codes = (v: ReturnType<typeof evaluateSandboxRun>) => v.issues.map((i) => `${i.severity}:${i.code}`);

test('evaluateSandboxRun: 干净执行结论为通过且权威，附证据摘要', () => {
  const v = evaluateSandboxRun(obs());
  assert.equal(v.ok, true);
  assert.equal(v.authoritative, true);
  assert.equal(v.verifiedBy, 'server');
  assert.deepEqual(v.issues, []);
  assert.equal(v.evidence.shots.length, 1);
  assert.equal(v.evidence.shots[0].hash, 'abc123def456');
});

test('evaluateSandboxRun: 出站请求 / 页面异常 / 空白页判 blocker', () => {
  const v = evaluateSandboxRun(
    obs({ blockedRequests: ['https://cdn.example.com/react.js'], pageErrors: ['TypeError: x is undefined'] }),
  );
  assert.equal(v.ok, false);
  assert.ok(codes(v).includes('blocker:EGRESS_ATTEMPT'));
  assert.ok(codes(v).includes('blocker:SANDBOX_PAGE_ERROR'));

  const blank = evaluateSandboxRun(
    obs({ viewports: [{ ...obs().viewports[0], textLength: 3, clicksTested: 0, clicksChanged: 0 }] }),
  );
  assert.ok(codes(blank).includes('blocker:SANDBOX_BLANK_PAGE'));
});

test('evaluateSandboxRun: 横向溢出与长任务分级', () => {
  const overflow = evaluateSandboxRun(obs({ viewports: [{ ...obs().viewports[0], overflowX: 48 }] }));
  assert.ok(codes(overflow).includes('blocker:LAYOUT_OVERFLOW'));
  // 2px 内属测量噪声
  assert.equal(evaluateSandboxRun(obs({ viewports: [{ ...obs().viewports[0], overflowX: 2 }] })).ok, true);

  const hang = evaluateSandboxRun(obs({ longTasks: { count: 3, maxMs: 2600 } }));
  assert.ok(codes(hang).includes('blocker:SANDBOX_HANG'), JSON.stringify(codes(hang)));
  const mild = evaluateSandboxRun(obs({ longTasks: { count: 1, maxMs: 260 } }));
  assert.deepEqual(codes(mild), ['warning:SANDBOX_HANG']);
});

test('evaluateSandboxRun: 点击无反应只在试过 ≥2 个控件时才算 blocker', () => {
  const two = evaluateSandboxRun(obs({ viewports: [{ ...obs().viewports[0], clicksTested: 2, clicksChanged: 0 }] }));
  assert.ok(codes(two).includes('blocker:NO_INTERACTION_EFFECT'));

  const one = evaluateSandboxRun(obs({ viewports: [{ ...obs().viewports[0], clicksTested: 1, clicksChanged: 0 }] }));
  assert.deepEqual(codes(one), ['warning:NO_INTERACTION_EFFECT']);

  const none = evaluateSandboxRun(obs({ viewports: [{ ...obs().viewports[0], clicksTested: 0, clicksChanged: 0 }] }));
  assert.deepEqual(codes(none), ['warning:NO_INTERACTION_EFFECT']);
});

test('evaluateSandboxRun: 未加载成功判 blocker；mock 引擎永不权威', () => {
  const notLoaded = evaluateSandboxRun(obs({ loaded: false }));
  assert.ok(codes(notLoaded).includes('blocker:SANDBOX_LOAD_FAILED'));

  const mocked = evaluateSandboxRun(obs({ engine: 'mock', degraded: '未找到浏览器' }));
  assert.equal(mocked.authoritative, false);
  assert.equal(mocked.verifiedBy, 'mock');
});

test('sandboxFixHints: 只给 blocker 出指引', () => {
  const hints = sandboxFixHints([
    { code: 'EGRESS_ATTEMPT', severity: 'blocker', message: 'x' },
    { code: 'NO_INTERACTION_EFFECT', severity: 'blocker', message: 'y' },
    { code: 'SANDBOX_HANG', severity: 'warning', message: 'z' },
  ]);
  assert.match(hints, /EGRESS_ATTEMPT/);
  assert.match(hints, /NO_INTERACTION_EFFECT/);
  assert.ok(!hints.includes('[SANDBOX_HANG]'), 'warning 不应产出修复指引');
});

test('verifyArtifact: 默认走 mock 引擎且不作权威结论', async () => {
  const prev = process.env.SANDBOX_DRIVER;
  delete process.env.SANDBOX_DRIVER;
  try {
    const html =
      '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><button id="a">加</button><input id="b"><script>document.getElementById("a").addEventListener("click",()=>{});</script></body></html>';
    const v = await verifyArtifact(html, sandboxProfile());
    assert.equal(v.engine, 'mock');
    assert.equal(v.authoritative, false);
    assert.equal(v.ok, true);
    assert.equal(sandboxStatus().engine, 'mock');
  } finally {
    if (prev !== undefined) process.env.SANDBOX_DRIVER = prev;
  }
});

test('verifyArtifact: SANDBOX_VERIFY=0 时结论为「未验收」而非通过', async () => {
  const prev = process.env.SANDBOX_VERIFY;
  process.env.SANDBOX_VERIFY = '0';
  try {
    const v = await verifyArtifact('<!doctype html><html><body><button>x</button><script>1</script></body></html>');
    assert.equal(v.verifiedBy, 'none');
    assert.equal(v.authoritative, false);
    assert.match(v.degraded ?? '', /已关闭/);
  } finally {
    if (prev === undefined) delete process.env.SANDBOX_VERIFY;
    else process.env.SANDBOX_VERIFY = prev;
  }
});
