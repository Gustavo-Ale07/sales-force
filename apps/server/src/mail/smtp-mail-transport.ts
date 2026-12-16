import { createTransport, type Transporter } from 'nodemailer';
import type { MailSettings } from '../config/mail-env.js';
import type { MailTransport, OutgoingMail } from './ports.js';

/** SMTP adapter (nodemailer). Credentials come only from the worker environment (STACK-2). */
export class SmtpMailTransport implements MailTransport {
  private readonly transporter: Transporter;

  constructor(settings: MailSettings['smtp']) {
    this.transporter = createTransport({
      host: settings.host,
      port: settings.port,
      name: settings.name,
      secure: settings.security === 'tls',
      requireTLS: settings.security === 'starttls',
      ignoreTLS: settings.security === 'none',
      // The certificate and the host name are always verified (also the Node default; stated so it cannot drift).
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      auth: settings.user === null ? undefined : { user: settings.user, pass: settings.password ?? '' },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      // One message per call: no connection pool state to leak between cycles.
      pool: false,
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    await this.transporter.sendMail({
      from: { name: mail.from.name, address: mail.from.address },
      to: [...mail.to],
      ...(mail.replyTo === null ? {} : { replyTo: mail.replyTo }),
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: mail.attachments.map((file) => ({ filename: file.filename, content: file.content, contentType: file.contentType })),
    });
  }
}
