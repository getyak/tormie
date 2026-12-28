// Regenerate after changing an API shape with node scripts/cli-page-catalog.mjs.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {pageTools} from '../packages/knowledge/page-tools.mjs';

export const destination = new URL('../packages/cli-rs/src/knowledge/pages.json', import.meta.url);

export function pageCatalog() {
  return Object.fromEntries(pageTools.map(({action, name, input, readOnly, scopes, description}) => {
    const schema = z.toJSONSchema(input, {target: 'draft-07'});
    delete schema.$schema;
    for (const field of Object.values(schema.properties)) {
      if (field.type === 'integer' && field.exclusiveMinimum === 0) {
        delete field.exclusiveMinimum;
        field.minimum = 1;
      }
    }
    return [action, {
      description, tool: name, effect: readOnly ? 'read' : 'write',
      required_scopes: scopes, input_schema: schema,
    }];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeFile(destination, JSON.stringify(pageCatalog(), null, 2) + '\n');
}
