import { describe, expect, it } from 'vitest';
import { serializeError } from '../../src/observability/logger.js';

describe('a query error is logged without its parameters', () => {
  it('cuts them from the message, the stack and the cause', () => {
    const inner = new Error('Failed query: select 1\nparams: contato@cliente.example');
    const error = new Error('Failed query: insert into order_email_request values ($1, $2)\nparams: 1,contato@cliente.example\n    at not-a-frame,outra@cliente.example', { cause: inner });
    const logged = JSON.stringify(serializeError(error));
    expect(logged).not.toContain('cliente.example');
    expect(logged).toContain('insert into order_email_request');
    expect(logged).toContain('params: [redacted]');
    // The frames stay.
    expect(String(serializeError(error)['stack'])).toMatch(/\n\s+at /);
  });
});
