export interface HealthOptions {
  /** Technical failures in a row, of one kind of request, that pause a provider. Declines and refused requests do not count. */
  failureThreshold?: number;
  /** How long it stays paused before one request is let through to test it. */
  cooldownMs?: number;
}

export interface ProviderHealth {
  state: 'closed' | 'open' | 'half_open';
  consecutiveFailures: number;
  latencyMs: number | undefined;
}

interface Entry {
  /** In a row, for each operation: a search that works says nothing about payments that do not. */
  failures: Map<string, number>;
  openedAt: number | undefined;
  /** What failed when it was paused. Only that, or a payment that was created, shows that it is over. */
  cause: string | undefined;
  /** When the one test request left. */
  probing: number | undefined;
  latencyMs: number | undefined;
}

/** A circuit breaker and a moving average of latency for each provider, in this process only. */
export class HealthTracker {
  readonly #entries = new Map<string, Entry>();
  readonly #threshold: number;
  readonly #cooldownMs: number;
  readonly #now: () => number;

  constructor(options: HealthOptions, now: () => number) {
    this.#threshold = options.failureThreshold ?? 5;
    this.#cooldownMs = options.cooldownMs ?? 30_000;
    this.#now = now;
  }

  #entry(provider: string): Entry {
    let entry = this.#entries.get(provider);
    if (!entry) this.#entries.set(provider, (entry = { failures: new Map(), openedAt: undefined, cause: undefined, probing: undefined, latencyMs: undefined }));
    return entry;
  }

  /** Whether a payment may go to the provider now. Does not change anything. */
  isAvailable(provider: string): boolean {
    const { openedAt, probing } = this.#entry(provider);
    const over = (since: number) => this.#now() - since >= this.#cooldownMs;
    // A test that never came back does not hold the place for ever.
    return openedAt === undefined || (over(openedAt) && (probing === undefined || over(probing)));
  }

  /**
   * Call just before a payment is sent. `test`: the provider was paused, and this is the one payment that tries it.
   * `no`: it is paused, or somebody else is trying it at this moment. Asking and taking is one step.
   */
  claim(provider: string): 'yes' | 'test' | 'no' {
    const entry = this.#entry(provider);
    if (!this.isAvailable(provider)) return 'no';
    if (entry.openedAt === undefined) return 'yes';
    entry.probing = this.#now();
    return 'test';
  }

  success(provider: string, durationMs: number, operation = 'create'): void {
    const entry = this.#entry(provider);
    if (operation === 'create') entry.failures.clear(); else entry.failures.delete(operation);
    if (operation === 'create' || operation === entry.cause) entry.openedAt = entry.cause = entry.probing = undefined;
    entry.latencyMs = entry.latencyMs === undefined ? durationMs : entry.latencyMs * 0.8 + durationMs * 0.2;
  }

  failure(provider: string, operation = 'create'): void {
    const entry = this.#entry(provider);
    const failures = (entry.failures.get(operation) ?? 0) + 1;
    entry.failures.set(operation, failures);
    const tested = operation === 'create' && entry.probing !== undefined;
    // One that is paused already is not paused for longer by whoever still asks.
    if (tested || (entry.openedAt === undefined && failures >= this.#threshold)) { entry.openedAt = this.#now(); entry.cause = operation; }
    if (operation === 'create') entry.probing = undefined;
  }

  latencyMs(provider: string): number | undefined {
    return this.#entry(provider).latencyMs;
  }

  snapshot(provider: string): ProviderHealth {
    const { openedAt, failures, latencyMs } = this.#entry(provider);
    const state = openedAt === undefined ? 'closed' : this.#now() - openedAt >= this.#cooldownMs ? 'half_open' : 'open';
    return { state, consecutiveFailures: Math.max(0, ...failures.values()), latencyMs };
  }
}
