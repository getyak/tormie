// Consumer context limits are independent of the backend model context budget.
// These projections never mutate originals or return imported active markup.
export const MAX_TOOL_BYTES = 32 * 1024;
export class OutputBudgetError extends Error {
  constructor() { super('Tormie result exceeds the 32 KiB tool budget. Reduce the requested limit, or read a note in smaller chunks using offset and max_chars.'); }
}
export function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { data } };
}
export function boundedResult(data) {
  const result = toolResult(data);
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_TOOL_BYTES) throw new OutputBudgetError();
  return result;
}
// Read-only retries shrink the actual API page, preserving its opaque cursor.
export async function adaptivePage(read, project, args, cap) {
  let limit = Math.min(args.limit || cap, cap);
  for (;;) {
    const data = project(await read({ ...args, limit }), limit);
    try { boundedResult(data); return data; }
    catch (error) {
      if (!(error instanceof OutputBudgetError) || limit === 1) throw error;
      limit = Math.max(1, Math.floor(limit / 2));
    }
  }
}
