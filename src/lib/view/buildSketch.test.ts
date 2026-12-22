import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKETCH_MILESTONES, extractSketch, type SketchMilestoneId } from './buildSketch.ts';

test('extractSketch: 空文本 → 无里程碑，处于响应态', () => {
  const view = extractSketch('');
  assert.equal(view.chars, 0);
  assert.equal(view.bytes, 0);
  assert.equal(view.lines, 0);
  assert.equal(view.controls, 0);
  assert.deepEqual(view.milestones, []);
  assert.equal(view.nextMilestone?.id, 'doc');
  assert.equal(view.phaseLabel, '正在响应…');
  assert.equal(extractSketch('   ').phaseLabel, '正在响应…');
});

test('extractSketch: 半截 HTML 只点亮已出现的里程碑，且顺序固定', () => {
  const head = '<!doctype html>\n<html>\n<head>\n<style>body{color:red}</style>';
  const view = extractSketch(head);
  assert.deepEqual(
    view.milestones.map((m) => m.id),
    ['doc', 'style'],
  );
  assert.equal(view.nextMilestone?.id, 'structure');
  assert.equal(view.phaseLabel, '正在补样式细节…');
  assert.equal(view.lines, 4);
});

test('extractSketch: 完整文档 → 全部里程碑 + 真实控件计数 + 收尾态', () => {
  const html = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head><style>.a{}</style></head>',
    '<body>',
    '<header>hi</header>',
    '<input id="i" /><button>加</button><button>删</button>',
    '<script>localStorage.setItem("k","v");</script>',
    '</body>',
    '</html>',
  ].join('\n');
  const view = extractSketch(html);
  assert.deepEqual(
    view.milestones.map((m) => m.id),
    SKETCH_MILESTONES.map((m) => m.id),
  );
  assert.equal(view.milestones.length, 7);
  assert.equal(view.nextMilestone, null);
  assert.equal(view.controls, 3);
  assert.equal(view.lines, 9);
  assert.equal(view.phaseLabel, '正在收尾…');
});

test('extractSketch: 里程碑只增不减；bytes 按 UTF-8 计算', () => {
  const snapshots = [
    '<!doctype html>',
    '<!doctype html><html><head><style>.x{}</style></head>',
    '<!doctype html><html><head><style>.x{}</style></head><body><button>你好</button></body>',
    '<!doctype html><html><head><style>.x{}</style></head><body><button>你好</button><script>localStorage.x=1</script></body></html>',
  ];
  let prevCount = 0;
  let prevIds = new Set<string>();
  for (const snap of snapshots) {
    const view = extractSketch(snap);
    const ids = view.milestones.map((m) => m.id);
    assert.ok(view.milestones.length >= prevCount, '里程碑数量不应减少');
    for (const id of prevIds) assert.ok(ids.includes(id as SketchMilestoneId), `已出现的里程碑 ${id} 不应消失`);
    prevCount = view.milestones.length;
    prevIds = new Set(ids);
  }
  const chinese = '<p>你好</p>';
  const view = extractSketch(chinese);
  assert.equal(view.chars, chinese.length);
  assert.equal(view.bytes, Buffer.byteLength(chinese, 'utf8'));
  assert.ok(view.bytes > view.chars);
});
