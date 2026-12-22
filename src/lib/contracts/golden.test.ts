import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBlueprint, parsePlan, parseTriage, validatePlanInput } from './validate.ts';
import { validateHtmlStatic } from '../verify.ts';
import {
  GOLDEN_FIXTURES_VERSION,
  blueprintFixtures,
  planEditFixtures,
  planFixtures,
  triageFixtures,
  verifyBaseHtml,
  verifyFixtures,
} from './golden-fixtures.ts';

test(`[golden:CONTRACT-00] fixtures 版本 = ${GOLDEN_FIXTURES_VERSION}`, () => {
  assert.equal(GOLDEN_FIXTURES_VERSION, 1);
});

for (const f of triageFixtures) {
  test(`[golden:${f.id}] Triage 解析`, () => {
    const triage = parseTriage(f.input);
    assert.equal(triage.complexity, f.expect.complexity);
    assert.deepEqual(
      triage.roles.map((r) => r.id),
      f.expect.roles,
    );
    assert.deepEqual(
      triage.skipped.map((r) => r.id),
      f.expect.skipped,
    );
    assert.equal(triage.summary, f.expect.summary);
  });
}

for (const f of planFixtures) {
  test(`[golden:${f.id}] Plan 解析`, () => {
    const plan = parsePlan(f.input, f.prompt);
    assert.equal(plan.title, f.expect.title);
    assert.equal(plan.summary, f.expect.summary);
    assert.deepEqual(plan.features, f.expect.features);
    assert.deepEqual(plan.interactions ?? [], f.expect.interactions);
  });
}

for (const f of blueprintFixtures) {
  test(`[golden:${f.id}] Blueprint 解析`, () => {
    const bp = parseBlueprint(f.input);
    if (f.expect === null) {
      assert.equal(bp, null);
      return;
    }
    assert.ok(bp);
    assert.deepEqual(
      { pages: bp.pages, dataModel: bp.dataModel, interactions: bp.interactions, techNotes: bp.techNotes },
      f.expect,
    );
  });
}

for (const f of planEditFixtures) {
  test(`[golden:${f.id}] 计划编辑输入校验`, () => {
    assert.deepEqual(validatePlanInput(f.input), f.expect);
  });
}

for (const f of verifyFixtures) {
  test(`[golden:${f.id}] 产物契约校验`, () => {
    let html = f.html !== undefined ? f.html.replace('{{base}}', verifyBaseHtml) : verifyBaseHtml;
    if (f.stripScript) html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
    if (f.padBody) html = html.replace('</body>', `${'x'.repeat(f.padBody)}</body>`);
    for (const r of f.replace ?? []) {
      assert.ok(html.includes(r.from), `${f.id}: fixture replace target not found: ${r.from}`);
      html = html.split(r.from).join(r.to);
    }
    const { report, html: normalized } = validateHtmlStatic(html);
    assert.equal(report.stage, 'static');
    assert.equal(report.ok, f.expect.ok, `${f.id}: ok`);
    assert.deepEqual(
      report.issues.map((i) => ({ code: i.code, severity: i.severity })),
      f.expect.issues,
      `${f.id}: issues`,
    );
    if (f.expect.htmlIsNull) {
      assert.equal(normalized, null);
    } else {
      assert.ok(normalized, `${f.id}: normalized html`);
    }
    for (const token of f.expect.normalizedIncludes ?? []) {
      assert.ok(normalized?.includes(token), `${f.id}: normalized html missing ${token}`);
    }
  });
}
