// SMTP `EmailPort` adapter over `node:net` / `node:tls` (R0 LLD §11.2 `EmailPort`; vendor OPEN-R0-03 stays
// open: any SMTP relay works, SES SMTP included). No third-party dependency.
//   * transport: `implicit` TLS (465), `starttls` (587) or `none` (local relay / MailHog-style capture);
//   * AUTH PLAIN when credentials are configured (credentials come from the secret store, never source);
//   * outcome mapping (LLD §11.2 Retry): 5xx on MAIL/RCPT/DATA or after DATA → PERMANENT (invalid address,
//     rejected content); 4xx, connection errors and timeouts → TRANSIENT; 421/450/451/452 are 4xx by RFC.
//   * `Message-ID` is derived from the idempotency key so a re-send after a crash is recognisable.
// [DERIVED, CONF-IMPL-R0-S11-05] SMTP is chosen because the LLD fixes only the port, not the vendor.
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

import type { EmailMessage, EmailPort, SendOutcome } from '../ports/index.js';

export interface SmtpConfig {
  host: string;
  port: number;
  security: 'implicit' | 'starttls' | 'none';
  auth?: { user: string; password: string };
  /** Envelope / header From address. */
  fromAddress: string;
  /** Name used in EHLO and the Message-ID domain. Default `localhost`. */
  heloName?: string;
  timeoutMs?: number;
  /** TLS verification stays on; override only to pin a private CA. */
  tlsOptions?: tls.ConnectionOptions;
}

class SmtpReplyError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const hasCtl = (s: string) => /[\r\n\0]/.test(s);
const ADDRESS = /^[^\s@<>]+@[^\s@<>]+$/;

/** One SMTP session over a socket: reads CRLF-terminated (multi-line) replies. */
class Session {
  private buf = '';
  private waiter: ((r: { code: number; text: string }) => void) | null = null;
  private failure: Error | null = null;
  private fail: ((e: Error) => void) | null = null;
  private readonly queue: { code: number; text: string }[] = [];

  constructor(
    private socket: net.Socket,
    private readonly timeoutMs: number,
  ) {
    this.attach();
  }

  private attach(): void {
    this.socket.setTimeout(this.timeoutMs);
    this.socket.on('data', (d: Buffer) => {
      this.buf += d.toString('latin1');
      this.drain();
    });
    const onErr = (e: Error) => {
      this.failure = e;
      this.fail?.(e);
    };
    this.socket.on('error', onErr);
    this.socket.on('timeout', () => onErr(new Error('SMTP timeout')));
    this.socket.on('close', () => onErr(new Error('SMTP connection closed')));
  }

  private drain(): void {
    for (;;) {
      const lines = this.buf.split('\r\n');
      // A complete reply ends with a line "NNN text" (a space after the code).
      let end = -1;
      for (let i = 0; i < lines.length - 1; i++)
        if (/^\d{3} |^\d{3}$/.test(lines[i]!)) {
          end = i;
          break;
        }
      if (end < 0) return;
      const used = lines.slice(0, end + 1);
      this.buf = lines.slice(end + 1).join('\r\n');
      const reply = {
        code: Number(used[0]!.slice(0, 3)),
        text: used.map((l) => l.slice(4)).join('\n'),
      };
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        this.fail = null;
        w(reply);
      } else this.queue.push(reply);
    }
  }

  read(): Promise<{ code: number; text: string }> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiter = resolve;
      this.fail = reject;
    });
  }

  async expect(ok: readonly number[]): Promise<string> {
    const r = await this.read();
    if (!ok.includes(r.code)) throw new SmtpReplyError(r.code, r.text);
    return r.text;
  }

  async cmd(line: string, ok: readonly number[]): Promise<string> {
    this.write(`${line}\r\n`);
    return this.expect(ok);
  }

  write(data: string): void {
    this.socket.write(data, 'latin1');
  }

  upgrade(options: tls.ConnectionOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.removeAllListeners();
      const secure = tls.connect({ ...options, socket: this.socket }, () => resolve());
      secure.once('error', reject);
      this.socket = secure;
      this.buf = '';
      this.attach();
    });
  }

  end(): void {
    this.socket.destroy();
  }
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const wrap76 = (s: string) => s.replace(/(.{76})/g, '$1\r\n');

export class SmtpEmailAdapter implements EmailPort {
  constructor(private readonly cfg: SmtpConfig) {
    if (!ADDRESS.test(cfg.fromAddress) || hasCtl(cfg.fromAddress))
      throw new TypeError('SmtpConfig.fromAddress must be an e-mail address');
  }

  async send(m: EmailMessage): Promise<SendOutcome> {
    if (
      !ADDRESS.test(m.to) ||
      hasCtl(m.to) ||
      hasCtl(m.subject) ||
      (m.replyTo && !ADDRESS.test(m.replyTo))
    )
      return { kind: 'PERMANENT', reason: 'INVALID_MESSAGE' };
    if (m.fromName && hasCtl(m.fromName)) return { kind: 'PERMANENT', reason: 'INVALID_MESSAGE' };
    const helo = this.cfg.heloName ?? 'localhost';
    const messageId = `<${m.idempotencyKey.replace(/[^A-Za-z0-9._-]/g, '.')}.${randomUUID()}@${helo}>`;
    const headers = [
      `From: ${m.fromName ? `=?UTF-8?B?${b64(m.fromName)}?= ` : ''}<${this.cfg.fromAddress}>`,
      `To: <${m.to}>`,
      ...(m.replyTo ? [`Reply-To: <${m.replyTo}>`] : []),
      `Subject: =?UTF-8?B?${b64(m.subject)}?=`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${messageId}`,
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: base64',
    ];
    const data = `${headers.join('\r\n')}\r\n\r\n${wrap76(b64(m.html))}\r\n.\r\n`;

    const timeoutMs = this.cfg.timeoutMs ?? 15_000;
    let session: Session | undefined;
    try {
      const socket =
        this.cfg.security === 'implicit'
          ? await new Promise<net.Socket>((resolve, reject) => {
              const s = tls.connect(
                {
                  host: this.cfg.host,
                  port: this.cfg.port,
                  servername: this.cfg.host,
                  ...this.cfg.tlsOptions,
                },
                () => resolve(s),
              );
              s.once('error', reject);
            })
          : await new Promise<net.Socket>((resolve, reject) => {
              const s = net.connect({ host: this.cfg.host, port: this.cfg.port }, () => resolve(s));
              s.once('error', reject);
            });
      socket.removeAllListeners('error');
      session = new Session(socket, timeoutMs);
      await session.expect([220]);
      await session.cmd(`EHLO ${helo}`, [250]);
      if (this.cfg.security === 'starttls') {
        await session.cmd('STARTTLS', [220]);
        await session.upgrade({
          host: this.cfg.host,
          servername: this.cfg.host,
          ...this.cfg.tlsOptions,
        });
        await session.cmd(`EHLO ${helo}`, [250]);
      }
      if (this.cfg.auth) {
        const token = Buffer.from(`\0${this.cfg.auth.user}\0${this.cfg.auth.password}`).toString(
          'base64',
        );
        await session.cmd(`AUTH PLAIN ${token}`, [235]);
      }
      await session.cmd(`MAIL FROM:<${this.cfg.fromAddress}>`, [250]);
      await session.cmd(`RCPT TO:<${m.to}>`, [250, 251]);
      await session.cmd('DATA', [354]);
      session.write(data);
      const accepted = await session.expect([250]);
      session.write('QUIT\r\n');
      return {
        kind: 'SENT',
        provider: 'smtp',
        messageId: /queued as (\S+)/i.exec(accepted)?.[1] ?? messageId,
      };
    } catch (e) {
      if (e instanceof SmtpReplyError)
        // Reply text is provider output: keep only the code in the stored reason (no address echo).
        return e.code >= 500 && e.code !== 535
          ? { kind: 'PERMANENT', reason: `SMTP_${e.code}` }
          : { kind: 'TRANSIENT', reason: `SMTP_${e.code}` };
      return { kind: 'TRANSIENT', reason: 'SMTP_CONNECTION' };
    } finally {
      session?.end();
    }
  }
}
