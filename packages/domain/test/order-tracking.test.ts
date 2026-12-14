import { describe, expect, it } from 'vitest';
import {
  generateTrackingCode,
  normalizeTrackingCode,
  PUBLIC_TRACKING_STEPS,
  publicTrackingOf,
  shareOrderNotification,
  TRACKING_CODE_ALPHABET,
  unbilledProducts,
  whatsappUrlOf,
  PUSH_BODY_MAX,
} from '../src/index.js';

describe('tracking code', () => {
  it('uses an alphabet without ambiguous characters and has the PLC-XXXXXX shape', () => {
    for (const bad of ['0', 'O', '1', 'I', 'L']) expect(TRACKING_CODE_ALPHABET).not.toContain(bad);
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    for (let i = 0; i < 200; i += 1) expect(generateTrackingCode(random)).toMatch(/^PLC-[2-9A-HJKMNP-Z]{6}$/);
  });

  it('is deterministic for a given random source and refuses an out-of-range random', () => {
    expect(generateTrackingCode(() => 0)).toBe('PLC-222222');
    expect(generateTrackingCode(() => TRACKING_CODE_ALPHABET.length - 1)).toBe('PLC-ZZZZZZ');
    expect(() => generateTrackingCode(() => 99)).toThrow(RangeError);
  });

  it('normalizes lower case, spaces and a missing hyphen; rejects everything else', () => {
    expect(normalizeTrackingCode('plc-ab23cd')).toBe('PLC-AB23CD');
    expect(normalizeTrackingCode('  plc ab23cd ')).toBe('PLC-AB23CD');
    expect(normalizeTrackingCode('PLCAB23CD')).toBe('PLC-AB23CD');
    expect(normalizeTrackingCode('PLC-AB23C')).toBeNull();
    expect(normalizeTrackingCode('PLC-AB23CDE')).toBeNull();
    expect(normalizeTrackingCode('XYZ-AB23CD')).toBeNull();
    expect(normalizeTrackingCode('PLC-AB23C0')).toBeNull();
    expect(normalizeTrackingCode('PLC-AB23CO')).toBeNull();
    expect(normalizeTrackingCode('')).toBeNull();
    expect(normalizeTrackingCode('PLC-'.padEnd(500, 'A'))).toBeNull();
  });
});

const at = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour));

describe('publicTrackingOf', () => {
  const states = (t: ReturnType<typeof publicTrackingOf>) => t?.steps.map((s) => s.state);

  it('has the four public steps and no "Enviado"', () => {
    expect(PUBLIC_TRACKING_STEPS.map((s) => s.label)).toEqual(['Recebido', 'Em conferência', 'Em separação', 'Faturado']);
  });

  it.each([
    ['sent_to_force', ['current', 'upcoming', 'upcoming', 'upcoming']],
    ['received', ['current', 'upcoming', 'upcoming', 'upcoming']],
    ['in_review', ['done', 'current', 'upcoming', 'upcoming']],
    ['financial_check', ['done', 'current', 'upcoming', 'upcoming']],
    ['in_dispatch', ['done', 'done', 'current', 'upcoming']],
    ['in_invoicing', ['done', 'done', 'current', 'upcoming']],
    ['invoiced', ['done', 'done', 'done', 'done']],
  ])('maps %s to the public line', (stage, expected) => {
    const t = publicTrackingOf({ currentStage: stage, events: [] });
    expect(states(t)).toEqual(expected);
    expect(t?.inAnalysis).toBe(false);
  });

  it('a quotation or an unknown stage has no public meaning', () => {
    expect(publicTrackingOf({ currentStage: 'quotation', events: [] })).toBeNull();
    expect(publicTrackingOf({ currentStage: 'whatever', events: [] })).toBeNull();
  });

  it('barred and send_error are only "em análise" on the last step reached, never named', () => {
    const events = [
      { stage: 'received', at: at(8) },
      { stage: 'in_review', at: at(9) },
      { stage: 'barred', at: at(10) },
    ];
    for (const stage of ['barred', 'send_error']) {
      const t = publicTrackingOf({ currentStage: stage, events });
      expect(t?.inAnalysis).toBe(true);
      expect(states(t)).toEqual(['done', 'current', 'upcoming', 'upcoming']);
      expect(JSON.stringify(t)).not.toMatch(/barred|barrad|send_error|erro/i);
      expect(t?.history.map((h) => h.label)).toEqual(['Recebido', 'Em conferência']);
    }
    expect(states(publicTrackingOf({ currentStage: 'send_error', events: [] }))).toEqual(['current', 'upcoming', 'upcoming', 'upcoming']);
  });

  it('history: oldest first, one entry per public step (earliest), public labels only', () => {
    const t = publicTrackingOf({
      currentStage: 'in_dispatch',
      events: [
        { stage: 'in_dispatch', at: at(12) },
        { stage: 'financial_check', at: at(11) },
        { stage: 'in_review', at: at(9) },
        { stage: 'sent_to_force', at: at(7) },
        { stage: 'received', at: at(8) },
      ],
    });
    expect(t?.history).toEqual([
      { label: 'Recebido', at: at(7) },
      { label: 'Em conferência', at: at(9) },
      { label: 'Em separação', at: at(12) },
    ]);
  });

  it('events beyond the current step (a stage that went back) are not shown', () => {
    const t = publicTrackingOf({
      currentStage: 'in_review',
      events: [
        { stage: 'received', at: at(8) },
        { stage: 'in_dispatch', at: at(9) },
        { stage: 'in_review', at: at(10) },
      ],
    });
    expect(t?.history.map((h) => h.label)).toEqual(['Recebido', 'Em conferência']);
  });
});

describe('whatsappUrlOf', () => {
  it('builds the link from a plausible Brazilian number only', () => {
    expect(whatsappUrlOf('(11) 91234-5678')).toBe('https://wa.me/5511912345678');
    expect(whatsappUrlOf('+55 11 91234-5678')).toBe('https://wa.me/5511912345678');
    expect(whatsappUrlOf('011 3456-7890')).toBe('https://wa.me/551134567890');
    expect(whatsappUrlOf('1234')).toBeNull();
    expect(whatsappUrlOf('11 81234-5678')).toBeNull();
    expect(whatsappUrlOf('00 91234-5678')).toBeNull();
    expect(whatsappUrlOf('')).toBeNull();
    expect(whatsappUrlOf(null)).toBeNull();
  });
});

describe('unbilledProducts', () => {
  const line = (lineNo: number, productCode: number, quantity: string) => ({ lineNo, productCode, description: `Produto ${productCode}`, quantity });

  it('reports only what was not invoiced, matching by sequence', () => {
    const result = unbilledProducts(
      [line(1, 10, '10'), line(2, 20, '5'), line(3, 30, '2.5')],
      [
        { sequence: 1, productCode: 10, invoiced: '4' },
        { sequence: 2, productCode: 20, invoiced: '5' },
        { sequence: 3, productCode: 30, invoiced: '0' },
      ],
    );
    expect(result).toEqual([
      { productCode: 10, description: 'Produto 10', quantity: '6' },
      { productCode: 30, description: 'Produto 30', quantity: '2.5' },
    ]);
  });

  it('keeps two lines of the same product apart', () => {
    const result = unbilledProducts(
      [line(1, 10, '3'), line(2, 10, '3')],
      [
        { sequence: 1, productCode: 10, invoiced: '3' },
        { sequence: 2, productCode: 10, invoiced: '1' },
      ],
    );
    expect(result).toEqual([{ productCode: 10, description: 'Produto 10', quantity: '2' }]);
  });

  it('falls back to an unused item of the same product; no item means nothing invoiced', () => {
    expect(unbilledProducts([line(1, 10, '3')], [{ sequence: 7, productCode: 10, invoiced: '3' }])).toEqual([]);
    expect(unbilledProducts([line(1, 10, '3')], [])).toEqual([{ productCode: 10, description: 'Produto 10', quantity: '3' }]);
    expect(unbilledProducts([line(1, 10, '3')], [{ sequence: 1, productCode: 99, invoiced: '3' }])).toHaveLength(1);
  });

  it('never reports more invoiced than ordered as negative', () => {
    expect(unbilledProducts([line(1, 10, '3')], [{ sequence: 1, productCode: 10, invoiced: '4' }])).toEqual([]);
  });
});

describe('shareOrderNotification', () => {
  it('has the fixed title, the customer name before the phrase and the stable dedupe key', () => {
    expect(shareOrderNotification({ orderId: 'o1', customerName: 'Cliente Teste' })).toEqual({
      category: 'order',
      refType: 'order',
      refId: 'o1',
      title: 'Pedido pelo link',
      body: 'Cliente Teste enviou um pedido pelo link',
      dedupeKey: 'share_order:o1',
    });
  });

  it('clips the name, never the phrase', () => {
    const content = shareOrderNotification({ orderId: 'o1', customerName: 'N'.repeat(400) });
    expect([...content.body].length).toBeLessThanOrEqual(PUSH_BODY_MAX);
    expect(content.body.endsWith(' enviou um pedido pelo link')).toBe(true);
    expect(content.body).toContain('…');
  });
});
