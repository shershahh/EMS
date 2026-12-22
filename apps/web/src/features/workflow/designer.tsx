// Workflow designer shell over API-033 (list/create definition), 034 (draft), 035 (replace graph), 036 (validate),
// 037 (publish/retire, If-Match), 038 (simulate). There is no GET-version route in R0, so the editor holds the
// version returned by the last create-draft/save response; the graph is edited as JSON (LLD §7.2 WorkflowGraph).
import { useState } from 'react';

import { workflow, workflowAdmin, type Json, type WorkflowVersionDto } from '../../api/client.js';
import { Form, TextField, useZodForm } from '../../forms/index.js';
import { workflowDefinitionSchema } from '../../forms/schemas.js';
import { Field, Pager, Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { currentLocale, translate, useI18n } from '../../i18n/index.js';

const STARTER_GRAPH = {
  schemaVersion: 1,
  start: 'review',
  nodes: [
    {
      id: 'review',
      type: 'approval',
      approver: { rule: 'QUEUE', queue: 'HR' },
      onTimeout: 'NONE',
    },
    { id: 'done', type: 'end', outcome: 'APPROVED' },
    { id: 'rejected', type: 'end', outcome: 'REJECTED' },
  ],
  edges: [
    { from: 'review', to: 'done', when: 'APPROVE' },
    { from: 'review', to: 'rejected', when: 'REJECT' },
  ],
};

type SimDecision = { nodeId?: string; decision: 'APPROVE' | 'REJECT' };

function parseJson(label: string, text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(translate(currentLocale(), 'common.invalid_json', { label }));
  }
}

// Server rule (API-034): key = <owning module code | custom>.<snake_case>.
const DEF_HINTS = {
  key: 'custom.leave_approval',
  name: 'Leave approval',
  subjectType: 'LEAVE_REQUEST',
};

export function WorkflowDesigner() {
  const { t } = useI18n();
  const [cursor, setCursor] = useState<string>();
  const l = useLoad('workflow.definitions', () => workflow.definitions({ cursor }), [cursor]);
  const act = useAction(l.reload);
  const form = useZodForm(workflowDefinitionSchema, { key: '', name: '', subjectType: '' });

  const [versionId, setVersionId] = useState('');
  const [etagVersion, setEtagVersion] = useState('');
  const [status, setStatus] = useState('');
  const [graph, setGraph] = useState(JSON.stringify(STARTER_GRAPH, null, 2));
  const [report, setReport] = useState<unknown>();
  const [simCtx, setSimCtx] = useState('{}');
  const [simDecisions, setSimDecisions] = useState('[]');
  const [simOut, setSimOut] = useState<unknown>();
  const ed = useAction();

  const adopt = (v: WorkflowVersionDto): void => {
    setVersionId(v.id);
    setEtagVersion(String(v.version));
    setStatus(`v${v.versionNo} ${v.status}`);
    // A fresh draft comes back with an empty graph; keep the starter template instead of wiping it.
    const nodes = (v.graph as { nodes?: unknown } | null)?.nodes;
    if (Array.isArray(nodes) && nodes.length > 0) setGraph(JSON.stringify(v.graph, null, 2));
    if (v.validationReport) setReport(v.validationReport);
  };
  const needVersion = (): string => {
    if (!versionId) throw new Error(t('msg.enter_or_create_a_version_id_first'));
    return versionId;
  };
  const needEtag = (): number => {
    const n = Number(etagVersion);
    if (!Number.isInteger(n) || n < 1) throw new Error(t('msg.if_match_version_is_required'));
    return n;
  };

  return (
    <>
      <Section title={t('workflowdesigner.workflow_definitions')}>
        <Status l={l} />
        {l.data ? (
          <>
            <Table
              rows={l.data.items}
              columns={[
                'id',
                'key',
                'name',
                'subjectType',
                'ownerModule',
                'latestVersionNo',
                'publishedVersionId',
              ]}
              actions={(r) => (
                <button
                  disabled={ed.busy}
                  onClick={() =>
                    void ed.run(async () => {
                      const res = await workflowAdmin.createDraft(String(r['id']));
                      adopt(res.data);
                      l.reload();
                    }, t('msg.draft_created'))
                  }
                >
                  {t('workflowdesigner.new_draft')}
                </button>
              )}
            />
            <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
          </>
        ) : null}
        <h3>{t('workflowdesigner.create_definition')}</h3>
        <Form
          form={form}
          onValid={(def) => act.run(() => workflowAdmin.createDefinition(def), t('msg.created'))}
        >
          {(['key', 'name', 'subjectType'] as const).map((k) => (
            <TextField key={k} form={form} name={k} label={k} placeholder={DEF_HINTS[k]} />
          ))}
          <button type="submit" disabled={act.busy}>
            {t('common.create')}
          </button>
        </Form>
        {act.note}
      </Section>

      <Section title={t('workflowdesigner.draft_editor_api_035')}>
        <Field label={t('workflowdesigner.version_id')} value={versionId} onChange={setVersionId} />
        <Field
          label={t('workflowdesigner.if_match_version_from')}
          value={etagVersion}
          onChange={setEtagVersion}
        />
        {status ? <p className="muted">{status}</p> : null}
        <textarea
          aria-label={t('workflowdesigner.graph_json')}
          rows={18}
          value={graph}
          onChange={(e) => setGraph(e.target.value)}
        />
        <p>
          <button
            disabled={ed.busy}
            onClick={() =>
              void ed.run(async () => {
                const res = await workflowAdmin.replaceGraph(
                  needVersion(),
                  parseJson('Graph', graph),
                );
                adopt(res.data);
              }, t('msg.graph_saved'))
            }
          >
            {t('workflowdesigner.save_graph')}
          </button>{' '}
          <button
            disabled={ed.busy}
            onClick={() =>
              void ed.run(async () => {
                setReport((await workflowAdmin.validate(needVersion())).data);
              }, t('msg.validated'))
            }
          >
            {t('workflowdesigner.validate')}
          </button>{' '}
          <button
            disabled={ed.busy}
            onClick={() =>
              void ed.run(async () => {
                adopt((await workflowAdmin.publish(needVersion(), needEtag())).data);
                l.reload();
              }, t('msg.published'))
            }
          >
            {t('common.publish')}
          </button>{' '}
          <button
            disabled={ed.busy}
            onClick={() =>
              void ed.run(async () => {
                adopt((await workflowAdmin.retire(needVersion(), needEtag())).data);
                l.reload();
              }, t('msg.retired'))
            }
          >
            {t('workflowdesigner.retire')}
          </button>
        </p>
        {ed.note}
        {report !== undefined ? (
          <>
            <h3>{t('workflowdesigner.validation_report')}</h3>
            <pre>{JSON.stringify(report, null, 2)}</pre>
          </>
        ) : null}
        <h3>{t('workflowdesigner.simulate_dry_run_no')}</h3>
        <label className="field">
          <span>{t('workflowdesigner.context_json_object')}</span>
          <textarea rows={4} value={simCtx} onChange={(e) => setSimCtx(e.target.value)} />
        </label>
        <label className="field">
          <span>
            decisions (JSON array of {'{'}nodeId?, decision: APPROVE|REJECT{'}'})
          </span>
          <textarea
            rows={3}
            value={simDecisions}
            onChange={(e) => setSimDecisions(e.target.value)}
          />
        </label>
        <button
          disabled={ed.busy}
          onClick={() =>
            void ed.run(async () => {
              const context = parseJson('Context', simCtx) as Json;
              const decisions = parseJson('Decisions', simDecisions) as SimDecision[];
              const res = await workflowAdmin.simulate(needVersion(), { context, decisions });
              setSimOut(res.data);
            }, t('msg.simulated'))
          }
        >
          {t('workflowdesigner.simulate')}
        </button>
        {simOut !== undefined ? <pre>{JSON.stringify(simOut, null, 2)}</pre> : null}
      </Section>
    </>
  );
}
