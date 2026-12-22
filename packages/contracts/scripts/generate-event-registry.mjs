// Generates the registry seed migration and the v1 compatibility baseline from the built Zod catalog.
//   pnpm --filter @ems/contracts generate
// Review the diff: any change to 0014 or the baseline is a contract change (R0 LLD §9.1).
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

import { REGISTRY_DOWN_SQL, registryRows, registrySeedSql } from '../dist/index.js';

const migrations = new URL('../../db/migrations/', import.meta.url);
writeFileSync(fileURLToPath(new URL('0014_event_registry.sql', migrations)), registrySeedSql());
writeFileSync(
  fileURLToPath(new URL('0014_event_registry.down.sql', migrations)),
  REGISTRY_DOWN_SQL,
);

const baseline = Object.fromEntries(
  registryRows().map((r) => [`${r.eventType}.v${String(r.eventVersion)}`, r.jsonSchema]),
);
writeFileSync(
  fileURLToPath(new URL('../test/baseline/event-registry.v1.json', import.meta.url)),
  JSON.stringify(baseline, null, 2) + '\n',
);
process.stdout.write(
  'generated 0014_event_registry.sql, .down.sql and test/baseline/event-registry.v1.json\n',
);
