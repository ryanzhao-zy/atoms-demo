import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOtlpPayload, isApmEnabled, normalizeTraceId, startSpan, withSpan } from './apm.ts';

test('[infra:APM-01] OTLP payload：traceId 复用 runId、属性类型与状态映射', () => {
  const payload = buildOtlpPayload(
    {
      name: 'llm.chat',
      traceId: '123e4567-e89b-12d3-a456-426614174000',
      spanId: '0123456789abcdef',
      startTimeMs: 1_700_000_000_000,
      endTimeMs: 1_700_000_001_500,
      attributes: {
        project_id: 'p1',
        run_id: '123e4567-e89b-12d3-a456-426614174000',
        prompt_tokens: 120,
        cost_est: 0.0123,
        aborted: false,
        skipped: undefined,
      },
      status: 'error',
      errorMessage: 'boom',
    },
    'nucleus-test',
  );
  const resource = payload.resourceSpans[0];
  assert.deepEqual(resource.resource.attributes[0], { key: 'service.name', value: { stringValue: 'nucleus-test' } });
  const span = resource.scopeSpans[0].spans[0];
  assert.equal(span.traceId, '123e4567e89b12d3a456426614174000');
  assert.equal(span.spanId, '0123456789abcdef');
  assert.equal(span.name, 'llm.chat');
  assert.equal(span.startTimeUnixNano, String(BigInt(1_700_000_000_000) * 1_000_000n));
  assert.equal(span.endTimeUnixNano, String(BigInt(1_700_000_001_500) * 1_000_000n));
  assert.deepEqual(span.status, { code: 2, message: 'boom' });
  const attrMap = Object.fromEntries(
    (span.attributes as Array<{ key: string; value: Record<string, unknown> }>).map((a) => [a.key, a.value]),
  );
  assert.deepEqual(attrMap.project_id, { stringValue: 'p1' });
  assert.deepEqual(attrMap.prompt_tokens, { intValue: '120' });
  assert.deepEqual(attrMap.cost_est, { doubleValue: 0.0123 });
  assert.deepEqual(attrMap.aborted, { boolValue: false });
  assert.equal(attrMap.skipped, undefined, 'undefined 属性不导出');
  assert.deepEqual(attrMap['nucleus.status'], { stringValue: 'error' });
  assert.deepEqual(attrMap['nucleus.error_message'], { stringValue: 'boom' });
});

test('[infra:APM-02] normalizeTraceId 与开关 / 无副作用 no-op', async () => {
  assert.equal(normalizeTraceId('AbCdEf0123456789AbCdEf0123456789'), 'abcdef0123456789abcdef0123456789');
  assert.equal(normalizeTraceId('my-run-id'), normalizeTraceId('my-run-id'));
  assert.match(normalizeTraceId('my-run-id'), /^[0-9a-f]{32}$/);
  assert.match(normalizeTraceId(), /^[0-9a-f]{32}$/);

  const prev = process.env.APM_OTLP_ENDPOINT;
  delete process.env.APM_OTLP_ENDPOINT;
  try {
    assert.equal(isApmEnabled(), false);
    const span = startSpan('noop', { a: 1 });
    span.set({ b: 2 });
    span.end();
    span.fail(new Error('x'));
    assert.equal(await withSpan('noop-with', {}, async () => 42), 42);
    await assert.rejects(() => withSpan('noop-err', {}, async () => Promise.reject(new Error('fail'))), /fail/);
  } finally {
    if (prev !== undefined) process.env.APM_OTLP_ENDPOINT = prev;
  }
});
