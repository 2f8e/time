/** Every error the engine throws on purpose. `code` is stable and documented in docs/API.md. */
export class PlanfileError extends Error {
  constructor(code, message, info) {
    super(message || code)
    this.name = 'PlanfileError'
    this.code = code
    if (info !== undefined) this.info = info
  }
}
