// Platform storage providers over API-064 (list, no secrets) and API-065 (capability probe, 202, platform-realm token).
import { platform, type Json } from '../api/client.js';
import { Section, Status, Table, useAction, useLoad } from '../ui.js';

export function StorageProviders() {
  const l = useLoad(() => platform.storageProviders(), []);
  const act = useAction(l.reload);
  const rows: Json[] = l.data ? (Array.isArray(l.data) ? l.data : l.data.items) : [];
  return (
    <Section title="Storage providers (API-064, API-065)">
      <Status l={l} />
      {l.data ? (
        <Table
          rows={rows}
          columns={[
            'id',
            'kind',
            'region',
            'endpoint',
            'indiaRegion',
            'wormCapable',
            'probeStatus',
            'status',
          ]}
          actions={(r) => (
            <button
              disabled={act.busy}
              onClick={() =>
                void act.run(() => platform.probeStorageProvider(String(r['id'])), 'Probe accepted')
              }
            >
              Probe
            </button>
          )}
        />
      ) : null}
      {act.note}
    </Section>
  );
}
