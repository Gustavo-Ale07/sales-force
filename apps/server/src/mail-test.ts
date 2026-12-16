import { parseMailSettings } from './config/mail-env.js';
import { planDelivery } from './mail/delivery-plan.js';
import { classifyMailFailure } from './mail/mail-errors.js';
import { isValidMailAddress } from './mail/recipients.js';
import { SmtpMailTransport } from './mail/smtp-mail-transport.js';

/**
 * Operator tool: `node dist/mail-test.js <address>` inside the worker container sends one test message with the `MAIL_*`
 * configuration. It prints ONLY `OK` or the error class (never the address, the settings or a provider message). It does not touch
 * the database and does not turn sending on.
 */
async function main(): Promise<string> {
  const address = process.argv[2]?.trim().toLowerCase() ?? '';
  if (!isValidMailAddress(address)) return 'invalid_address';
  const { settings, problems } = parseMailSettings(process.env);
  if (settings === null) return problems.length === 0 ? 'mail_off' : 'invalid_config';
  const plan = planDelivery({ recipients: [address], replyTo: null, redirectAllTo: settings.redirectAllTo });
  const text = 'Mensagem de teste do envio de e-mail. Nenhuma ação é necessária.';
  try {
    await new SmtpMailTransport(settings.smtp).send({
      from: { name: settings.fromName, address: settings.fromAddress },
      to: plan.to,
      replyTo: null,
      subject: `${plan.subjectPrefix}Teste de envio`,
      html: `<p>${text}</p>`,
      text,
      attachments: [],
    });
  } catch (error) {
    return classifyMailFailure(error).errorClass;
  }
  return 'OK';
}

const result = await main();
process.stdout.write(`${result}\n`);
process.exitCode = result === 'OK' ? 0 : 1;
