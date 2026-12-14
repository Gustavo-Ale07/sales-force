import { describe, expect, it, vi } from 'vitest';
import {
  ChromiumOrderPdfRenderer,
  chromiumEnvironment,
  createOrderPdfRenderer,
  DEFAULT_CHROMIUM_PATH,
  type LaunchBrowser,
  type PdfPage,
  type PdfRequest,
} from '../../src/mail/chromium-order-pdf-renderer.js';
import { NoOrderPdfRenderer } from '../../src/mail/ports.js';

const HTML = '<html><body>pedido sintetico</body></html>';

function fakeBrowser(over: { pdf?: () => Promise<Uint8Array>; setContent?: () => Promise<void> } = {}) {
  const calls: string[] = [];
  let requestHandler: ((request: PdfRequest) => void) | null = null;
  const page: PdfPage = {
    setJavaScriptEnabled: async (enabled) => void calls.push(`js:${enabled}`),
    setRequestInterception: async (enabled) => void calls.push(`intercept:${enabled}`),
    on: (_event, handler) => {
      requestHandler = handler;
    },
    setContent: async (html, options) => {
      calls.push(`content:${html}:${options.waitUntil}`);
      await over.setContent?.();
    },
    pdf: async (options) => {
      calls.push(`pdf:${JSON.stringify(options)}`);
      return over.pdf === undefined ? new Uint8Array([37, 80, 68, 70]) : over.pdf();
    },
  };
  const close = vi.fn(async () => undefined);
  const launch: LaunchBrowser = vi.fn(async () => ({ newPage: async () => page, close }));
  return { launch, close, calls, handler: () => requestHandler };
}

const logger = () => ({ warn: vi.fn(), info: vi.fn() });

describe('ChromiumOrderPdfRenderer', () => {
  it('renders one PDF at a time: concurrent calls queue, never two browsers open together, a failure does not block the next', async () => {
    let open = 0;
    let maxOpen = 0;
    const order: string[] = [];
    let failFirst = true;
    let launched = 0;
    const launch: LaunchBrowser = async () => {
      open += 1;
      maxOpen = Math.max(maxOpen, open);
      launched += 1;
      const id = `b${launched}`;
      order.push(`start:${id}`);
      return {
        newPage: async () => ({
          setJavaScriptEnabled: async () => undefined,
          setRequestInterception: async () => undefined,
          on: () => undefined,
          setContent: async () => {
            await new Promise((resolve) => setTimeout(resolve, 15));
            if (failFirst) {
              failFirst = false;
              throw new Error('boom');
            }
          },
          pdf: async () => new Uint8Array([37, 80, 68, 70]),
        }),
        close: async () => {
          open -= 1;
          order.push(`end:${id}`);
        },
      };
    };
    const renderer = new ChromiumOrderPdfRenderer({ executablePath: '/x', logger: logger(), launch });
    const results = await Promise.all([renderer.render('a'), renderer.render('b'), renderer.render('c')]);
    expect(maxOpen).toBe(1);
    expect(order).toEqual(['start:b1', 'end:b1', 'start:b2', 'end:b2', 'start:b3', 'end:b3']);
    expect(results.map((r) => r !== null)).toEqual([false, true, true]);
  });

  it('prints the HTML with JavaScript off, network blocked, A4, background and CSS page size; closes the browser', async () => {
    const fake = fakeBrowser();
    const result = await new ChromiumOrderPdfRenderer({ executablePath: '/usr/bin/chromium', logger: logger(), launch: fake.launch }).render(HTML);
    expect(result?.subarray(0, 4).toString()).toBe('%PDF');
    expect(fake.calls).toEqual([
      'js:false',
      'intercept:true',
      `content:${HTML}:load`,
      'pdf:{"format":"A4","printBackground":true,"preferCSSPageSize":true}',
    ]);
    expect(fake.launch).toHaveBeenCalledWith(expect.objectContaining({ executablePath: '/usr/bin/chromium', args: expect.arrayContaining(['--disable-gpu', '--disable-dev-shm-usage']) }));
    expect(fake.close).toHaveBeenCalledTimes(1);

    const abort = vi.fn(async () => undefined);
    const proceed = vi.fn(async () => undefined);
    fake.handler()?.({ url: () => 'https://example.com/x.png', abort, continue: proceed });
    fake.handler()?.({ url: () => 'data:image/png;base64,AAAA', abort, continue: proceed });
    expect(abort).toHaveBeenCalledTimes(1);
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('a failure returns null, logs only the error class and still closes the browser', async () => {
    const fake = fakeBrowser({ pdf: async () => Promise.reject(new TypeError('boom with customer name Fulano')) });
    const log = logger();
    expect(await new ChromiumOrderPdfRenderer({ executablePath: '/x', logger: log, launch: fake.launch }).render(HTML)).toBeNull();
    expect(fake.close).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(log.warn.mock.calls);
    expect(logged).toContain('TypeError');
    expect(logged).not.toContain('Fulano');
    expect(logged).not.toContain('pedido sintetico');
  });

  it('a launch failure returns null without trying to close', async () => {
    const log = logger();
    const launch: LaunchBrowser = async () => Promise.reject(new Error('no browser'));
    expect(await new ChromiumOrderPdfRenderer({ executablePath: '/x', logger: log, launch }).render(HTML)).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('a hung page hits the timeout, returns null and closes the browser', async () => {
    const fake = fakeBrowser({ setContent: () => new Promise<void>(() => undefined) });
    const result = await new ChromiumOrderPdfRenderer({ executablePath: '/x', logger: logger(), launch: fake.launch, timeoutMs: 20 }).render(HTML);
    expect(result).toBeNull();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });
});

describe('createOrderPdfRenderer', () => {
  it('uses Chromium when e-mail is on and the executable exists (default path or MAIL_PDF_CHROMIUM_PATH)', () => {
    const seen: string[] = [];
    const exists = (path: string) => (seen.push(path), true);
    expect(chromiumEnvironment({ PATH: '/usr/bin', DATABASE_URL: 'x', MAIL_SMTP_PASSWORD: 'y', SANKHYA_X_TOKEN: 'z' })).toEqual({
      HOME: expect.any(String),
      LANG: 'C.UTF-8',
      PATH: '/usr/bin',
    });
    expect(createOrderPdfRenderer({ mailEnabled: true, env: {}, logger: logger(), exists })).toBeInstanceOf(ChromiumOrderPdfRenderer);
    expect(createOrderPdfRenderer({ mailEnabled: true, env: { MAIL_PDF_CHROMIUM_PATH: '/opt/chrome' }, logger: logger(), exists })).toBeInstanceOf(ChromiumOrderPdfRenderer);
    expect(seen).toEqual([DEFAULT_CHROMIUM_PATH, '/opt/chrome']);
  });

  it('falls back to no PDF with an info when the executable is missing, and when e-mail is off', () => {
    const log = logger();
    expect(createOrderPdfRenderer({ mailEnabled: true, env: {}, logger: log, exists: () => false })).toBeInstanceOf(NoOrderPdfRenderer);
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(createOrderPdfRenderer({ mailEnabled: false, env: {}, logger: log, exists: () => true })).toBeInstanceOf(NoOrderPdfRenderer);
  });
});
