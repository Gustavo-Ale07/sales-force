import type { PushMessage, PushReceipt, PushSender, PushTicket } from './notification-sweep.service.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';

interface ExpoEntry {
  readonly status?: string;
  readonly id?: string;
  readonly message?: string;
  readonly details?: { readonly error?: string };
}

/**
 * Expo push service adapter. No secret is involved (the recipient token is the capability); the payload is only
 * the stored title/body and the target ids. Failures of the whole request throw (the sweep retries a few times);
 * per-message results are mapped to a ticket (with its id, or the error text, never the token). Delivery is
 * confirmed later through `receipts`.
 */
export class ExpoPushSender implements PushSender {
  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly url: string = EXPO_PUSH_URL,
    private readonly receiptsUrl: string = EXPO_RECEIPTS_URL,
  ) {}

  async send(messages: readonly PushMessage[]): Promise<readonly PushTicket[]> {
    if (messages.length === 0) return [];
    const response = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(
        messages.map((message) => ({
          to: message.to,
          title: message.title,
          body: message.body,
          data: message.data,
          sound: 'default',
          priority: 'high',
          channelId: 'default',
          ttl: 3600,
        })),
      ),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`expo_push_http_${response.status}`);
    const json = (await response.json()) as { data?: ExpoEntry[] };
    const data = json.data ?? [];
    return messages.map((_, index): PushTicket => {
      const ticket = data[index];
      if (ticket?.status === 'ok') return { status: 'ok', ...(ticket.id === undefined ? {} : { id: ticket.id }) };
      return {
        status: ticket?.details?.error === 'DeviceNotRegistered' ? 'device_not_registered' : 'failed',
        ...(ticket?.message === undefined ? {} : { message: ticket.message }),
      };
    });
  }

  async receipts(ids: readonly string[]): Promise<ReadonlyMap<string, PushReceipt>> {
    const result = new Map<string, PushReceipt>();
    if (ids.length === 0) return result;
    const response = await this.fetchImpl(this.receiptsUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ids }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`expo_receipts_http_${response.status}`);
    const json = (await response.json()) as { data?: Record<string, ExpoEntry> };
    for (const [id, entry] of Object.entries(json.data ?? {})) {
      if (entry.status === 'ok') result.set(id, { status: 'ok' });
      else {
        result.set(id, {
          status: 'error',
          ...(entry.details?.error === undefined ? {} : { error: entry.details.error }),
          ...(entry.message === undefined ? {} : { message: entry.message }),
        });
      }
    }
    return result;
  }
}
