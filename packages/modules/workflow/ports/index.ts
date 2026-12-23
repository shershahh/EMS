// @ems/workflow ports used by the publish-time validator (R0 LLD §11.1 rules 8-10).
// The adapters are not in S12-C2a: the condition engine (cel-js / json-logic-js with the §11.1
// sandbox and budget, TEST-035), the WorkflowActionRegistry contents and the template catalog
// (ref.notification_templates seed, OPEN-DECISION N1) arrive with their own checkpoints.

/** Rule 8: compile a condition expression against the subject's declared context schema. */
export interface ConditionCompiler {
  compile(input: {
    language: 'CEL' | 'JSONLOGIC';
    expression: string;
    subjectType: string;
  }): { ok: true } | { ok: false; message: string };
}

/** Rule 9: `action.handler` is registered in the WorkflowActionRegistry. */
export interface WorkflowActionRegistry {
  has(handler: string): boolean;
}

/** Rule 10: `notify.templateKey` exists. */
export interface TemplateKeyCatalog {
  exists(templateKey: string): Promise<boolean>;
}
