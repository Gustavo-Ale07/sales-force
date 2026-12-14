import type { MailTransport, OutgoingMail } from './ports.js';

/** Test double: keeps what was sent, can be told to fail the next sends. Never used by the worker entry point. */
export class InMemoryMailTransport implements MailTransport {
  readonly sent: OutgoingMail[] = [];
  /** Errors thrown by the next sends, one per call, in order. */
  readonly failures: unknown[] = [];
  /** Optional pause inside `send`, to make concurrent cycles overlap in tests. */
  delayMs = 0;

  async send(mail: OutgoingMail): Promise<void> {
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    const failure = this.failures.shift();
    if (failure !== undefined) throw failure;
    this.sent.push(mail);
  }
}
