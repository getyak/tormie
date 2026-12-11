import { ApiError } from '../cli/client.mjs';
import { boundedResult, OutputBudgetError } from './output.mjs';

export function operationError(error, { readOnly = true, structured = true } = {}) {
  const api = error instanceof ApiError;
  const budget = error instanceof OutputBudgetError;
  const retryable = api && (error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500 || error.code === 'invalid_response');
  const data = { error: {
    code: api ? error.code : budget ? 'output_budget_exceeded' : 'operation_failed',
    http_status: api ? error.status : null,
    retryable,
    // An error is never evidence that a write did not commit. A transport can
    // lose the response after the service has durably stored its receipt.
    write_outcome: readOnly ? 'not_applicable' : 'unknown',
    next_action: budget ? 'reduce_limit_or_read_chunks'
      : retryable ? (readOnly ? 'retry_read' : 'retry_same_input_and_key')
        : api && error.code === 'version_conflict' && !readOnly ? 'read_current_note_and_review_new_edit' : 'check_scope_identity_and_input',
    message: api || budget ? error.message : 'Tormie operation failed. Verify scope, identifiers and input; no private details are logged.',
  } };
  const result = boundedResult(data);
  // A concrete output schema describes successful data only. Strict MCP clients
  // reject an error envelope delivered as structured content, which turns an
  // ordinary tool failure into a protocol error, so those failures travel as
  // text content and never claim the tool's success shape.
  return structured ? { ...result, isError: true } : { isError: true, content: result.content };
}
