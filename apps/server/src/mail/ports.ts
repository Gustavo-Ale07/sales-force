/** What an outgoing e-mail carries once built. Recipients are real addresses: never log or audit this object. */
export interface OutgoingMail {
  /** `Name <address>`-free parts: the transport formats the header. */
  readonly from: { readonly name: string; readonly address: string };
  readonly to: readonly string[];
  readonly replyTo: string | null;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly attachments: readonly { readonly filename: string; readonly content: Buffer; readonly contentType: string }[];
}

/** Port to the SMTP relay. Throws on failure; the error shape is classified by `classifyMailFailure`. */
export interface MailTransport {
  send(mail: OutgoingMail): Promise<void>;
}

/**
 * Port to the PDF engine. The order document is HTML (domain `renderOrderHtml`); the server has no PDF engine yet, so the default
 * adapter returns `null` and the e-mail goes out without the attachment. A real adapter must return a PDF or throw.
 */
export interface OrderPdfRenderer {
  render(html: string): Promise<Buffer | null>;
}

/** Wired when e-mail is OFF (no SMTP host): the dispatcher never calls it; if it ever did, nothing could leave the process. */
export class DisabledMailTransport implements MailTransport {
  async send(): Promise<void> {
    throw new Error('customer e-mail is not configured');
  }
}

/** Default adapter: no PDF engine installed. */
export class NoOrderPdfRenderer implements OrderPdfRenderer {
  async render(): Promise<Buffer | null> {
    return null;
  }
}
