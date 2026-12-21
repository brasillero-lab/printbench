// The worker maps it to a non-retryable "input" failure: the same parameters fail again.
export class ValidationError extends Error {
  override name = "ValidationError"
  readonly errors: readonly string[]
  constructor(errors: readonly string[]) {
    super(errors.join(" "))
    this.errors = errors
  }
}
