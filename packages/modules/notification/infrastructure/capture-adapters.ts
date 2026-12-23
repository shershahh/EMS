// Local capture adapters for development and tests (no AWS / SMTP relay needed, CLAUDE.md "Environment
// constraints"). They record what would be sent and report SENT. Never bind them in production.
import type {
  EmailMessage,
  EmailPort,
  PushTarget,
  SendOutcome,
  WebPushPort,
} from '../ports/index.js';

export class CaptureEmailPort implements EmailPort {
  readonly sent: EmailMessage[] = [];
  /** Optional scripted answer per call (default SENT) to exercise retry / permanent paths locally. */
  constructor(private readonly script?: (m: EmailMessage) => SendOutcome | undefined) {}

  send(message: EmailMessage): Promise<SendOutcome> {
    const scripted = this.script?.(message);
    if (scripted) return Promise.resolve(scripted);
    this.sent.push(message);
    return Promise.resolve({
      kind: 'SENT',
      provider: 'capture',
      messageId: message.idempotencyKey,
    });
  }
}

export interface CapturedPush {
  target: PushTarget;
  payload: string;
  idempotencyKey: string;
  urgent: boolean;
}

export class CaptureWebPushPort implements WebPushPort {
  readonly sent: CapturedPush[] = [];
  constructor(private readonly script?: (t: PushTarget) => SendOutcome | undefined) {}

  send(
    target: PushTarget,
    payload: string,
    opts: { idempotencyKey: string; urgent: boolean },
  ): Promise<SendOutcome> {
    const scripted = this.script?.(target);
    if (scripted) return Promise.resolve(scripted);
    this.sent.push({ target, payload, ...opts });
    return Promise.resolve({ kind: 'SENT', provider: 'capture', messageId: opts.idempotencyKey });
  }
}
