import { z } from 'zod';
import { fail } from '../store.mjs';

export const feedbackKinds = ['broken-behavior', 'missing-capability', 'missing-integration', 'positive-feedback'];
export const subjectSchema = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(64);
const summarySchema = z.string().min(5).max(240).refine(value => value === value.trim() && !/[\r\n\t\x00-\x1f<>@`]|https?:|www\.|(?:tm[ks]_|lin_api_|sk-|Bearer\s)|(?:\+?\d[\d ().-]{7,}\d)/i.test(value));
const localRef = z.string().regex(/^tormie:record:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:v[1-9][0-9]{0,8}$/);
export const reportShape = { kind: z.enum(feedbackKinds), subject: subjectSchema, summary: summarySchema, context_ref: localRef.nullable().optional() };
const draft = z.object({ action: z.literal('feedback_draft'), ...reportShape }).strict();
const fileDraft = z.object({ action: z.literal('feedback_file'), draft_id: z.string().uuid(), confirmed_summary: summarySchema }).strict();
const fileDirect = z.object({ action: z.literal('feedback_file'), ...reportShape, confirmed_summary: summarySchema }).strict();
const check = z.object({ action: z.literal('feedback_check'), subject: subjectSchema }).strict();
export const feedbackSchema = z.union([draft, fileDraft, fileDirect, check]);
export function feedbackInput(input) {
  const result = feedbackSchema.safeParse(input);
  if (!result.success) fail(400, 'invalid_feedback', 'Use a subject slug and one short public sentence without personal details, links or credentials.');
  return result.data;
}
export const kindLabel = kind => kind === 'broken-behavior' ? 'Bug' : 'Feature';
