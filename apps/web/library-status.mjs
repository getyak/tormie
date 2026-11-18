export function organizationLabel(organization) {
  if (organization?.excluded) return 'Agent access stopped.';
  switch (organization?.status) {
    case 'queued': return 'Library organization queued.';
    case 'processing': return 'Organizing for your Library.';
    case 'ready': return organization.entry_count === 0 || organization.entries?.length === 0 ? 'No Library entries found.' : 'Organized in your Library.';
    case 'needs_review': return 'Library organization needs review.';
    case 'failed': return 'Library organization could not finish.';
    default: return '';
  }
}
