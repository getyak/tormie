import {activeTranslator} from './interface-language.mjs';
export function organizationLabel(organization) {
  const t=activeTranslator();
  if (organization?.excluded) return t('library.orgStopped');
  switch (organization?.status) {
    case 'queued': return t('library.orgQueued');
    case 'processing': return t('library.orgProcessing');
    case 'ready': return (organization.entry_count ?? organization.entries?.length) === 0 ? t('library.orgReadyEmpty') : t('library.orgReady');
    case 'needs_review': return t('library.orgNeedsReview');
    case 'failed': return t('library.orgFailed');
    default: return '';
  }
}
