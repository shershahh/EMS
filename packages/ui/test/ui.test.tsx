// Unit: design-system primitives (R0 LLD §12 packages/ui).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Badge, Button, Panel, cn } from '../src/index.js';

describe('@ems/ui', () => {
  it('cn merges conditional classes and lets later Tailwind utilities win', () => {
    expect(cn('px-2', Math.abs(1) === 2 && 'hidden', 'px-4')).toBe('px-4');
    expect(cn('a', undefined, ['b', { c: true, d: false }])).toBe('a b c');
  });

  it('Button defaults to type=button, keeps the global style, and applies variants on request', () => {
    const plain = renderToStaticMarkup(<Button>Go</Button>);
    expect(plain).toContain('type="button"');
    expect(plain).not.toContain('bg-');
    expect(renderToStaticMarkup(<Button type="submit">Go</Button>)).toContain('type="submit"');
    expect(renderToStaticMarkup(<Button variant="danger">Del</Button>)).toContain('bg-bad-ink');
  });

  it('Badge maps tone to the status colour tokens', () => {
    expect(renderToStaticMarkup(<Badge tone="ok">ACTIVE</Badge>)).toContain('bg-ok-bg');
    expect(renderToStaticMarkup(<Badge>X</Badge>)).toContain('bg-neutral-bg');
  });

  it('Panel is a region labelled by its heading', () => {
    const html = renderToStaticMarkup(<Panel title="Users">body</Panel>);
    const id = /<h2 id="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`aria-labelledby="${id}"`);
    expect(html).toContain('class="panel"');
  });
});
