import {historyQueryPlan,historyTextMatch} from '../packages/conversation-tools/contract.mjs';
import {aliasQueryPlan} from './card-search.mjs';

// Curated Memory matching uses the shared conversation query plan: a literal
// phrase first, otherwise every meaningful term. Unambiguous People aliases
// may resolve to their canonical name when the caller supplies the directory.
export function searchCuratedMemory(items, query, {aliasDirectory = []} = {}) {
  const plan = historyQueryPlan(query);
  const alias = aliasDirectory.length ? aliasQueryPlan(query, aliasDirectory) : null;
  const aliasPlan = alias ? historyQueryPlan(alias.alternate) : null;
  return items.filter(item => {
    const value = String(item?.title ?? '') + '\n' + String(item?.text ?? '');
    return Boolean(historyTextMatch(value, plan)) || Boolean(aliasPlan && historyTextMatch(value, aliasPlan));
  });
}
