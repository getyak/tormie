export class RunFailure extends Error {
  constructor(code, message, retryable = false) { super(message); Object.assign(this, { code, retryable }); }
}
export const failure = (code, message, retryable = false) => new RunFailure(code, message, retryable);
