/** A refusal that says what to do next. The message never repeats a value from the input. */
export class Problem extends Error {
  readonly code: string;
  readonly nextStep: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: string, message: string, nextStep: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'Problem';
    this.code = code;
    this.nextStep = nextStep;
    this.details = details;
  }

  toJSON(): Record<string, unknown> {
    return { code: this.code, message: this.message, nextStep: this.nextStep, ...this.details };
  }
}
