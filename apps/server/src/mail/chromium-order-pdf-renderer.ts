import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import puppeteer from 'puppeteer-core';
import type { Logger } from '../observability/logger.js';
import { NoOrderPdfRenderer, type OrderPdfRenderer } from './ports.js';

/** Where the `runtime-worker` image installs Chromium (deploy/Dockerfile.server). */
export const DEFAULT_CHROMIUM_PATH = '/usr/bin/chromium';
/** Whole budget of one PDF: launch, load and print. */
const PDF_TIMEOUT_MS = 30_000;

/** The slice of puppeteer the adapter uses; tests inject a fake browser. */
export interface PdfPage {
  setJavaScriptEnabled(enabled: boolean): Promise<void>;
  setRequestInterception(enabled: boolean): Promise<void>;
  on(event: 'request', handler: (request: PdfRequest) => void): unknown;
  setContent(html: string, options: { waitUntil: 'load' }): Promise<void>;
  pdf(options: { format: 'A4'; printBackground: boolean; preferCSSPageSize: boolean }): Promise<Uint8Array>;
}
export interface PdfRequest {
  url(): string;
  abort(): Promise<void>;
  continue(): Promise<void>;
}
export interface PdfBrowser {
  newPage(): Promise<PdfPage>;
  close(): Promise<void>;
}
export type LaunchBrowser = (options: { executablePath: string; args: string[] }) => Promise<PdfBrowser>;

const launchWithPuppeteer: LaunchBrowser = async (options) =>
  (await puppeteer.launch({
    executablePath: options.executablePath,
    args: options.args,
    headless: true,
    timeout: PDF_TIMEOUT_MS,
    // The container root file system is read-only and `node`'s home is not writable: Chromium (crashpad, profile) needs a writable HOME.
    // Nothing else of the worker's environment (database URL, SMTP password, Sankhya credentials) is handed to the browser process.
    env: chromiumEnvironment(process.env),
  })) as unknown as PdfBrowser;

/** The only variables the browser process receives. Pure, so a test can prove that no secret of the worker reaches it. */
export function chromiumEnvironment(source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = { HOME: tmpdir(), LANG: 'C.UTF-8' };
  if (source['PATH'] !== undefined) env['PATH'] = source['PATH'];
  return env;
}

/**
 * Prints the order document (the very HTML the app and the site print) to PDF with headless Chromium. One browser per call, always
 * closed. The page runs no JavaScript and every network request is refused (the HTML is self-contained: the logo is a data URI or
 * text), so the browser only ever renders trusted markup from the domain template. Any failure returns `null` (the e-mail goes
 * without the attachment) and logs the error class only: never the HTML or customer data.
 */
export class ChromiumOrderPdfRenderer implements OrderPdfRenderer {
  constructor(
    private readonly options: {
      readonly executablePath: string;
      readonly logger: Pick<Logger, 'warn'>;
      readonly launch?: LaunchBrowser;
      readonly timeoutMs?: number;
    },
  ) {}

  /** Tail of the chain of renders: each one starts only when the previous has finished (browser closed), never two at once. */
  private queue: Promise<unknown> = Promise.resolve();

  render(html: string): Promise<Buffer | null> {
    const result = this.queue.then(() => this.renderOne(html));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async renderOne(html: string): Promise<Buffer | null> {
    let browser: PdfBrowser | null = null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const launch = this.options.launch ?? launchWithPuppeteer;
      const work = (async (): Promise<Buffer> => {
        browser = await launch({
          executablePath: this.options.executablePath,
          // `--no-sandbox`: the container runs as the unprivileged `node` user without the capabilities Chromium's sandbox needs
          // (user namespaces), and the page executes no JavaScript and reaches no network. `/dev/shm` is small in containers.
          args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-crash-reporter'],
        });
        const page = await browser.newPage();
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        page.on('request', (request) => {
          // Only inline (data:) resources; the document itself is injected with setContent, not fetched.
          void (request.url().startsWith('data:') ? request.continue() : request.abort()).catch(() => undefined);
        });
        await page.setContent(html, { waitUntil: 'load' });
        // The template declares `@page { size: A4 landscape; margin: 12mm }`: the CSS size wins, like in the app's print.
        const bytes = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
        return Buffer.from(bytes);
      })();
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('order PDF timed out')), this.options.timeoutMs ?? PDF_TIMEOUT_MS);
      });
      work.catch(() => undefined); // a late failure after the timeout must not become an unhandled rejection
      return await Promise.race([work, timeout]);
    } catch (error) {
      this.options.logger.warn({ errorName: error instanceof Error ? error.name : 'unknown' }, 'order PDF generation failed; the e-mail goes without it');
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      const open = browser as PdfBrowser | null;
      if (open !== null) await open.close().catch(() => undefined);
    }
  }
}

/**
 * Picks the PDF adapter of the worker: Chromium when e-mail is on and the executable exists, else the no-op one (the e-mails go
 * without the PDF). Never throws: a missing browser must not stop the worker.
 */
export function createOrderPdfRenderer(options: {
  readonly mailEnabled: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly logger: Pick<Logger, 'warn' | 'info'>;
  readonly exists?: (path: string) => boolean;
}): OrderPdfRenderer {
  if (!options.mailEnabled) return new NoOrderPdfRenderer();
  const configured = options.env['MAIL_PDF_CHROMIUM_PATH']?.trim();
  const executablePath = configured === undefined || configured === '' ? DEFAULT_CHROMIUM_PATH : configured;
  if (!(options.exists ?? existsSync)(executablePath)) {
    options.logger.info({ executablePath }, 'Chromium not found; customer e-mails go without the order PDF');
    return new NoOrderPdfRenderer();
  }
  return new ChromiumOrderPdfRenderer({ executablePath, logger: options.logger });
}
