import { fail } from '../store.mjs';
import { feedbackInput } from './contract.mjs';
import { FeedbackStore } from './store.mjs';
import { LinearFeedback } from './linear.mjs';

export class FeedbackService {
  constructor({ store, config, fetchImpl = fetch, linear = null }) {
    this.config = config; this.local = new FeedbackStore(store, config.project);
    this.linear = linear || new LinearFeedback(config, fetchImpl); this.queue = Promise.resolve();
  }
  async handle(user, raw, { key, surface = 'api', api = false, scopes = [] } = {}) {
    const input = feedbackInput(raw);
    const required = input.action === 'feedback_check' ? 'feedback:read' : 'feedback:write';
    if (api && !scopes.includes(required)) fail(403, 'scope_denied', 'This token does not allow that feedback action.');
    if (input.context_ref && api && !scopes.includes('records:read')) fail(403, 'scope_denied', 'Local record references require records:read.');
    if (input.action === 'feedback_draft') return this.local.draft(user, input, key, { version: this.config.version, surface });
    if (input.action === 'feedback_check') return this.serial(async () => {
      this.local.limit(user, 'check', 60);
      const subject = this.local.subject(input.subject), count = this.local.count(input.subject), counts = this.local.counts(input.subject);
      const delivery = counts.pending_count ? 'pending' : subject ? 'filed' : 'not_filed';
      if (!this.linear.configured) return { subject: input.subject, status: 'unknown', count, ...counts, delivery, availability: 'unavailable' };
      const issue = await this.linear.find(input.subject, subject?.issue_id, subject?.kind === 'positive-feedback');
      const status = !issue ? 'unknown' : subject?.kind === 'positive-feedback' ? 'logged' : issue.state.type === 'completed' ? 'fixed' : issue.state.type === 'canceled' ? 'closed' : 'open';
      return { subject: input.subject, status, count: subject ? count : null, ...counts, availability: 'current', needs_human: !!issue?.labels.nodes.some(label => /^(?:Needs Human|need human)$/i.test(label.name)), delivery };
    });
    let payload;
    if (input.draft_id) {
      payload = this.local.ownedDraft(user, input.draft_id);
      if (payload.context_ref && api && !scopes.includes('records:read')) fail(403, 'scope_denied', 'Filing a source-linked draft requires records:read.');
    } else {
      if (api) fail(403, 'feedback_draft_required', 'Agent tokens must draft first and obtain confirmation of the exact summary.');
      const { action, confirmed_summary, ...report } = input;
      payload = { ...report, context_ref: report.context_ref || null, project: this.config.project, version: this.config.version, surface };
    }
    if (input.confirmed_summary !== payload.summary) fail(409, 'feedback_confirmation_mismatch', 'Confirm the exact public summary before filing.');
    if (!this.linear.configured) fail(503, 'feedback_not_configured', 'Feedback delivery is not configured for this project. Your draft remains local.');
    const accepted = this.local.accept(user, input, key, payload);
    return this.serial(async () => {
      const blocked = new Set(); let ownFailure;
      for (const pending of this.local.pending().filter(item => this.local.report(item.id).subject === payload.subject)) {
        const report = this.local.report(pending.id), subject = this.local.subject(report.subject);
        if (blocked.has(report.subject)) continue;
        try {
          const result = await this.linear.file(report, subject);
          this.local.mapped(report.subject, result.id); this.local.delivered(report.id);
        } catch (error) {
          blocked.add(report.subject);
          if (report.subject === payload.subject) ownFailure = error;
        }
      }
      const report = this.local.report(accepted.report_id);
      if (report.status !== 'filed') { if (ownFailure) throw ownFailure; fail(503, 'feedback_delivery_unavailable', 'Feedback delivery is pending. Retry the same submission.', true); }
      return { filed: report.status === 'filed', subject: report.subject, count: this.local.count(report.subject), deduped: accepted.deduped, delivery: report.status };
    });
  }
  serial(work) { const next = this.queue.then(work); this.queue = next.catch(() => {}); return next; }
}
