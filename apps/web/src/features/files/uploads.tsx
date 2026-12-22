// File uploads (API-047..049). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { files } from '../../api/client.js';
import { Field, Section, useAction } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

async function sha256Hex(b: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await b.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function Uploads() {
  const { t } = useI18n();
  const [purpose, setPurpose] = useState('');
  const [file, setFile] = useState<File>();
  const [log, setLog] = useState<string[]>([]);
  const act = useAction();
  const add = (s: string) => setLog((x) => [...x, s]);
  const upload = async () => {
    if (!file) return;
    setLog([]);
    const type = file.type || 'application/octet-stream';
    const init = await files.initiate({
      purpose,
      fileName: file.name,
      contentType: type,
      size: file.size,
      sha256: await sha256Hex(file),
    });
    add(`initiated ${init.data.objectId}`);
    const u = init.data.upload;
    if (u.method === 'PUT' && u.url.startsWith('http')) {
      // Provider presigned URL (public class): the browser uploads directly with the headers the API returned.
      const r = await fetch(u.url, { method: 'PUT', headers: u.headers ?? {}, body: file });
      if (!r.ok) throw new Error(`presigned upload failed: ${r.status}`);
      add('uploaded to provider');
    } else {
      await files.putContent(init.data.objectId, file, type);
      add('uploaded via API-048');
    }
    const done = await files.complete(init.data.objectId);
    add(`complete: ${JSON.stringify(done.data)}`);
  };
  return (
    <Section title={t('tenant.file_upload_test_api')}>
      <Field
        label={t('tenant.purpose')}
        value={purpose}
        placeholder={'org.entity_document'}
        onChange={setPurpose}
      />
      <input
        type="file"
        aria-label={t('tenant.file')}
        onChange={(e) => setFile(e.target.files?.[0])}
      />
      <button
        disabled={act.busy || !file || !purpose}
        onClick={() => void act.run(upload, t('msg.upload_flow_finished'))}
      >
        {t('tenant.upload')}
      </button>
      {act.note}
      <pre>{log.join('\n')}</pre>
    </Section>
  );
}
