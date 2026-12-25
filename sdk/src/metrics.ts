import type { TraceEvent } from './types.ts';

const BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

/**
 * Counts and durations of provider calls, in the text format that Prometheus, Grafana Agent, Datadog and the
 * OpenTelemetry collector read. Pass `onTrace` to `Payments` and serve `text()`.
 */
export function createMetrics(): { onTrace(event: TraceEvent): void; text(): string } {
  const calls = new Map<string, number>();
  const durations = new Map<string, { buckets: number[]; sum: number; count: number }>();
  return {
    onTrace({ provider, operation, ok, errorCode, durationMs }) {
      // Ids of providers and operations come from code, never from a request, so the number of series is small.
      const labels = `provider="${provider}",operation="${operation}"`;
      const outcome = `${labels},result="${ok ? 'ok' : errorCode ?? 'error'}"`;
      calls.set(outcome, (calls.get(outcome) ?? 0) + 1);
      const seconds = durationMs / 1000;
      const entry = durations.get(labels) ?? { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
      BUCKETS.forEach((bound, index) => { if (seconds <= bound) entry.buckets[index]! += 1; });
      entry.sum += seconds;
      entry.count += 1;
      durations.set(labels, entry);
    },
    text: () => [
      '# HELP bridrail_provider_calls_total Calls to providers. result="ambiguous_outcome" needs a person.', '# TYPE bridrail_provider_calls_total counter',
      ...[...calls].map(([labels, count]) => `bridrail_provider_calls_total{${labels}} ${count}`),
      '# HELP bridrail_provider_call_seconds How long providers take to answer.', '# TYPE bridrail_provider_call_seconds histogram',
      ...[...durations].flatMap(([labels, { buckets, sum, count }]) => [
        ...buckets.map((value, index) => `bridrail_provider_call_seconds_bucket{${labels},le="${BUCKETS[index]}"} ${value}`),
        `bridrail_provider_call_seconds_bucket{${labels},le="+Inf"} ${count}`, `bridrail_provider_call_seconds_sum{${labels}} ${sum}`, `bridrail_provider_call_seconds_count{${labels}} ${count}`,
      ]), '',
    ].join('\n'),
  };
}
