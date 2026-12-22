// Unit: shared UI building blocks, rendered to static markup (no DOM needed).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../src/api/client.js';
import { errText, Select, Table } from '../src/ui.js';

describe('Table', () => {
  it('renders status cells as toned badges', () => {
    const html = renderToStaticMarkup(
      <Table
        rows={[
          { id: '1', status: 'ACTIVE' },
          { id: '2', status: 'PROVISIONED' },
          { id: '3', status: 'SUSPENDED' },
          { id: '4', status: 'WEIRD' },
        ]}
        columns={['id', 'status']}
      />,
    );
    const cls = (label: string): string =>
      new RegExp(`class="([^"]*)">${label}<`).exec(html)?.[1] ?? '';
    expect(cls('ACTIVE')).toContain('bg-ok-bg');
    expect(cls('PROVISIONED')).toContain('bg-warn-bg');
    expect(cls('SUSPENDED')).toContain('bg-bad-bg');
    expect(cls('WEIRD')).toContain('bg-neutral-bg');
  });

  it('shows an empty state and serialises objects', () => {
    expect(renderToStaticMarkup(<Table rows={[]} />)).toContain('Nothing here yet.');
    expect(renderToStaticMarkup(<Table rows={[{ id: '1', meta: { a: 1 } }]} />)).toContain(
      '{&quot;a&quot;:1}',
    );
  });
});

describe('Select', () => {
  it('labels the empty option "None" and marks the current value', () => {
    const html = renderToStaticMarkup(
      <Select label="Kind" value="TEAM" options={['', 'DEPARTMENT', 'TEAM']} onChange={() => {}} />,
    );
    expect(html).toContain('>None</option>');
    expect(html).toContain('<option value="TEAM" selected');
  });
});

describe('errText', () => {
  it('joins the Problem+JSON field errors', () => {
    const e = new ApiError(422, {
      code: 'VALIDATION_FAILED',
      detail: 'Request validation failed',
      errors: [{ path: 'locale', code: 'invalid', message: 'locale must be en or hi' }],
    });
    expect(errText(e)).toBe(
      '422 VALIDATION_FAILED Request validation failed locale: locale must be en or hi',
    );
    expect(errText(new Error('boom'))).toBe('boom');
  });
});
