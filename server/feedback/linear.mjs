import { fail } from '../store.mjs';
import { kindLabel } from './contract.mjs';
import { feedbackID } from './store.mjs';

const fields = 'id title team { id } project { id } state { id name type } labels(first:100) { nodes { id name } }';
export class LinearFeedback {
  constructor(config, fetchImpl = fetch) { this.config = config; this.fetch = fetchImpl; }
  get configured() { return !!(this.config.key && this.config.team_id && this.config.project_id && this.config.workspace_id); }
  async query(query, variables = {}) {
    let response, payload;
    try {
      response = await this.fetch('https://api.linear.app/graphql', { method: 'POST', redirect: 'error', headers: { Authorization: this.config.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(this.config.timeout_ms || 30000) });
      // Never log or reflect Linear bodies: their errors may echo private inputs.
      const text = await response.text(); if (text.length > 1048576) throw new Error(); payload = JSON.parse(text);
    } catch { fail(503, 'feedback_delivery_unavailable', 'Feedback delivery could not be confirmed. Retry the same submission.', true); }
    if (!response.ok || payload.errors?.length || !payload.data) fail(503, 'feedback_delivery_unavailable', 'Feedback delivery could not be confirmed. Retry the same submission.', true);
    return payload.data;
  }
  async metadata() {
    if (!this.configured) fail(503, 'feedback_not_configured', 'Feedback delivery is not configured for this project.');
    const data = await this.query(`query FeedbackDestination($project:String!,$team:String!){ organization { id } project(id:$project) { id name teams { nodes { id } } } team(id:$team) { id states { nodes { id name type } } } }`, { project: this.config.project_id, team: this.config.team_id });
    if (data.organization?.id !== this.config.workspace_id || data.project?.id !== this.config.project_id || data.project.name !== 'Tormie' || !data.project.teams.nodes.some(x => x.id === this.config.team_id) || data.team?.id !== this.config.team_id) fail(503, 'feedback_destination_mismatch', 'Feedback destination does not match this project.');
    return { states: data.team.states.nodes };
  }
  async labels() {
    const labels = []; let cursor = null, pages = 0;
    do {
      const data = await this.query('query FeedbackLabels($cursor:String){ issueLabels(first:100,after:$cursor) { nodes { id name retiredAt archivedAt team { id } } pageInfo { hasNextPage endCursor } } }', { cursor });
      labels.push(...data.issueLabels.nodes.filter(x => !x.retiredAt && !x.archivedAt && (!x.team || x.team.id === this.config.team_id)));
      cursor = data.issueLabels.pageInfo.hasNextPage ? data.issueLabels.pageInfo.endCursor : null;
      if (++pages > 10 || (data.issueLabels.pageInfo.hasNextPage && !cursor)) fail(503, 'feedback_labels_unavailable', 'Feedback label configuration needs review.');
    } while (cursor);
    return labels;
  }
  assertIssue(issue) {
    if (issue.team?.id !== this.config.team_id || issue.project?.id !== this.config.project_id) fail(503, 'feedback_destination_mismatch', 'The feedback issue belongs to a different project.');
    return issue;
  }
  title(subject, praise = false) { return praise ? '[Praise] Tormie feedback' : `[FB:${subject}] `; }
  async find(subject, mapped, praise = false, verifiedMetadata = null) {
    if (!verifiedMetadata) await this.metadata();
    const data = await this.query(`query FeedbackIssue($project:ID!,$prefix:String!){ issues(first:2,includeArchived:true,filter:{project:{id:{eq:$project}},title:{startsWith:$prefix}}) { nodes { ${fields} } } }`, { project: this.config.project_id, prefix: this.title(subject, praise) });
    const nodes = data.issues.nodes;
    if (nodes.length > 1) fail(503, 'feedback_duplicate_subject', 'Multiple feedback issues match this subject. A human must reconcile them.');
    if (nodes[0]) return this.assertIssue(nodes[0]);
    // Mapping and deterministic ID survive a later human title edit.
    const id = mapped || feedbackID(this.config.project_id, praise ? ':praise-log' : subject);
    const byID = await this.query(`query FeedbackIssueID($id:ID!){ issues(first:1,includeArchived:true,filter:{id:{eq:$id}}){ nodes { ${fields} } } }`, { id });
    return byID.issues.nodes[0] ? this.assertIssue(byID.issues.nodes[0]) : null;
  }
  async file(report, subject) {
    const metadata = await this.metadata(), labels = await this.labels();
    const label = name => labels.find(x => x.name.toLowerCase() === name.toLowerCase());
    const requireLabel = name => { const value = label(name); if (!value) fail(503, 'feedback_labels_unavailable', 'Feedback labels need configuration before delivery.'); return value.id; };
    const praise = report.payload.kind === 'positive-feedback';
    let issue = await this.find(report.subject, subject.issue_id, praise, metadata);
    if (!issue) {
      const state = metadata.states.find(x => x.type === (praise ? 'completed' : 'backlog'));
      if (!state) fail(503, 'feedback_states_unavailable', 'Feedback workflow states need configuration.');
      const id = feedbackID(this.config.project_id, praise ? ':praise-log' : report.subject);
      const input = { id, teamId: this.config.team_id, projectId: this.config.project_id, title: praise ? this.title('', true) : this.title(report.subject) + report.payload.summary, description: praise ? 'Public positive feedback. This completed log is not implementation work.' : `Public product feedback. Count is recorded by the report comments. Source context remains in the project-local database.`, stateId: state.id, labelIds: [requireLabel('Feedback'), ...(praise ? [] : [requireLabel(kindLabel(report.payload.kind))])] };
      const result = await this.query(`mutation FeedbackCreate($input:IssueCreateInput!){ issueCreate(input:$input){ success issue { ${fields} } } }`, { input });
      if (!result.issueCreate?.success || result.issueCreate.issue?.id !== id) fail(503, 'feedback_delivery_unavailable', 'Feedback creation could not be confirmed. Retry the same submission.', true);
      issue = this.assertIssue(result.issueCreate.issue);
    }
    const existing = await this.query('query FeedbackComment($id:ID!){comments(first:1,filter:{id:{eq:$id}}){nodes{id}}}', { id: report.id });
    if (existing.comments.nodes.length) return { id: issue.id };
    if (praise) {
      const favoriteID = feedbackID(this.config.project_id, ':praise-favorite');
      let favorite = false, cursor = null, pages = 0;
      do {
        const data = await this.query('query FeedbackFavorite($cursor:String){ favorites(first:100,after:$cursor){nodes{id issue{id}} pageInfo{hasNextPage endCursor}} }', { cursor });
        favorite ||= data.favorites.nodes.some(x => x.id === favoriteID || x.issue?.id === issue.id);
        cursor = data.favorites.pageInfo.hasNextPage ? data.favorites.pageInfo.endCursor : null;
        if (++pages > 10 || (data.favorites.pageInfo.hasNextPage && !cursor)) fail(503, 'feedback_favorites_unavailable', 'Praise log favorites need review.');
      } while (cursor && !favorite);
      if (!favorite) {
        const result = await this.query('mutation FeedbackFavoriteCreate($input:FavoriteCreateInput!){favoriteCreate(input:$input){success}}', { input: { id: favoriteID, issueId: issue.id } });
        if (!result.favoriteCreate?.success) fail(503, 'feedback_delivery_unavailable', 'The praise log favorite could not be confirmed.', true);
      }
    } else {
      const names = issue.labels.nodes.map(x => x.name.toLowerCase());
      const human = names.some(x => ['needs human', 'need human'].includes(x)) || this.config.human_subjects.includes(report.subject) || kindLabel(subject.kind) !== kindLabel(report.payload.kind);
      const completed = issue.state.type === 'completed';
      const reopen = completed && subject.kind === 'broken-behavior' && report.payload.kind === 'broken-behavior';
      const eligible = (['backlog', 'unstarted', 'started'].includes(issue.state.type) || reopen) && report.ordinal >= this.config.threshold;
      const ready = label('AI Ready');
      const addedLabelIds = [], removedLabelIds = [];
      if (human || (eligible && !ready)) {
        addedLabelIds.push(requireLabel('Needs Human'));
        for (const existing of issue.labels.nodes) if (existing.name.toLowerCase() === 'ai ready') removedLabelIds.push(existing.id);
      } else if (eligible && ready) addedLabelIds.push(ready.id);
      let stateId;
      if (reopen || (eligible && ready && !human && issue.state.type === 'backlog')) { stateId = metadata.states.find(x => x.type === 'unstarted')?.id; if (!stateId) fail(503, 'feedback_states_unavailable', 'No open state is configured for regressions.'); }
      if (addedLabelIds.length || removedLabelIds.length || stateId) {
        const updated = await this.query('mutation FeedbackUpdate($id:String!,$input:IssueUpdateInput!){issueUpdate(id:$id,input:$input){success}}', { id: issue.id, input: { ...(stateId ? { stateId } : {}), addedLabelIds, removedLabelIds } });
        if (!updated.issueUpdate?.success) fail(503, 'feedback_delivery_unavailable', 'Feedback routing could not be confirmed. Retry the same submission.', true);
      }
    }
    if (!existing.comments.nodes.length) {
      const body = `+1, n=${report.ordinal}\n\n${report.payload.summary}\n\nSubject: ${report.subject}\nVersion: ${report.payload.version}\nSurface: ${report.payload.surface}\nKind: ${report.payload.kind}`;
      const result = await this.query('mutation FeedbackCommentCreate($input:CommentCreateInput!){commentCreate(input:$input){success comment{id}}}', { input: { id: report.id, issueId: issue.id, body } });
      if (!result.commentCreate?.success || result.commentCreate.comment?.id !== report.id) fail(503, 'feedback_delivery_unavailable', 'Feedback comment could not be confirmed. Retry the same submission.', true);
    }
    return { id: issue.id };
  }
}
