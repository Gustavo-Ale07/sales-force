/**
 * Public order tracking ("acompanhamento"): the code the customer receives and the public timeline. Pure and deterministic;
 * randomness is injected. Nothing here knows a price, an address, a customer document or an internal reason: the public
 * line shows only four steps, and every internal problem (`barred`, `send_error`) is reduced to a flag "in analysis".
 */

export const TRACKING_CODE_PREFIX = 'PLC';
/** No 0/O, 1/I/L: a code read aloud or typed from a printout is never ambiguous. */
export const TRACKING_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const TRACKING_CODE_LENGTH = 6;

/** `random(n)` must return a uniformly distributed integer in `[0, n)` (the server injects a CSPRNG). */
export function generateTrackingCode(random: (exclusiveMax: number) => number): string {
  let suffix = '';
  for (let index = 0; index < TRACKING_CODE_LENGTH; index += 1) {
    const position = random(TRACKING_CODE_ALPHABET.length);
    if (!Number.isInteger(position) || position < 0 || position >= TRACKING_CODE_ALPHABET.length) {
      throw new RangeError('random() must return an integer inside the alphabet');
    }
    suffix += TRACKING_CODE_ALPHABET.charAt(position);
  }
  return `${TRACKING_CODE_PREFIX}-${suffix}`;
}

const NON_ALNUM = /[^A-Za-z0-9]/g;

/**
 * Canonical `PLC-XXXXXX` of what a person typed (lower case, spaces, missing hyphen accepted); `null` when it cannot be a
 * code (wrong prefix, length or a character outside the alphabet).
 */
export function normalizeTrackingCode(input: string): string | null {
  if (input.length > 40) return null;
  const compact = input.replace(NON_ALNUM, '').toUpperCase();
  if (compact.length !== TRACKING_CODE_PREFIX.length + TRACKING_CODE_LENGTH || !compact.startsWith(TRACKING_CODE_PREFIX)) return null;
  const suffix = compact.slice(TRACKING_CODE_PREFIX.length);
  for (const char of suffix) if (!TRACKING_CODE_ALPHABET.includes(char)) return null;
  return `${TRACKING_CODE_PREFIX}-${suffix}`;
}

/**
 * `https://wa.me/55<digits>` of a Brazilian phone (10 or 11 digits with the area code, optionally with the 55 country code and
 * a leading 0); `null` when the number is absent or not plausible. The raw phone never travels in another form.
 */
export function whatsappUrlOf(phone: string | null | undefined): string | null {
  if (phone === null || phone === undefined) return null;
  let digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length !== 10 && digits.length !== 11) return null;
  // Area code 11..99; an 11-digit number is a mobile (9 after the area code).
  if (!/^[1-9][1-9]/.test(digits)) return null;
  if (digits.length === 11 && digits[2] !== '9') return null;
  return `https://wa.me/55${digits}`;
}

export type PublicTrackingKey = 'received' | 'review' | 'separation' | 'invoiced';
export type PublicTrackingState = 'done' | 'current' | 'upcoming';

/** The public line ends at "Faturado": there is no reliable departure signal in the ERP, so "Enviado" does not exist. */
export const PUBLIC_TRACKING_STEPS: readonly { readonly key: PublicTrackingKey; readonly label: string }[] = [
  { key: 'received', label: 'Recebido' },
  { key: 'review', label: 'Em conferência' },
  { key: 'separation', label: 'Em separação' },
  { key: 'invoiced', label: 'Faturado' },
];

const STAGE_STEP: Readonly<Record<string, number>> = {
  sent_to_force: 0,
  received: 0,
  in_review: 1,
  financial_check: 1,
  in_dispatch: 2,
  in_invoicing: 2,
  invoiced: 3,
};

/** Internal states that are only ever shown as "em análise" (no reason, no detail). */
const PROBLEM_STAGES: ReadonlySet<string> = new Set(['barred', 'send_error']);

export interface TrackingStageEvent {
  readonly stage: string;
  readonly at: Date;
}

export interface PublicTrackingStep {
  readonly key: PublicTrackingKey;
  readonly label: string;
  readonly state: PublicTrackingState;
}

export interface PublicTrackingHistoryEntry {
  readonly label: string;
  readonly at: Date;
}

export interface PublicTracking {
  readonly steps: readonly PublicTrackingStep[];
  readonly inAnalysis: boolean;
  /** Oldest first, one entry per public step (its earliest event). Never an internal name. */
  readonly history: readonly PublicTrackingHistoryEntry[];
}

/** Public step index of an internal stage; `null` for a problem stage or a stage the public line does not show (quotation). */
export function publicStepIndexOf(stage: string): number | null {
  return STAGE_STEP[stage] ?? null;
}

/**
 * The public timeline of an order. `currentStage` is the stored stage; `events` the recorded stage changes (may be empty or
 * incomplete: no history is back-filled). A problem stage marks the last step the order reached as "em análise". `null` when
 * the stage has no public meaning at all (an unknown stage, a quotation, a problem with no known step to mark).
 */
export function publicTrackingOf(input: { readonly currentStage: string; readonly events: readonly TrackingStageEvent[] }): PublicTracking | null {
  const inAnalysis = PROBLEM_STAGES.has(input.currentStage);
  const reached = input.events.flatMap((event) => {
    const index = STAGE_STEP[event.stage];
    return index === undefined ? [] : [index];
  });
  let current: number;
  if (inAnalysis) {
    // The step the order was at when the problem appeared; none known = the first.
    current = reached.length === 0 ? 0 : Math.max(...reached);
  } else {
    const index = STAGE_STEP[input.currentStage];
    if (index === undefined) return null;
    current = index;
  }
  const last = PUBLIC_TRACKING_STEPS.length - 1;
  const steps = PUBLIC_TRACKING_STEPS.map((step, index): PublicTrackingStep => {
    let state: PublicTrackingState = index < current ? 'done' : index === current ? 'current' : 'upcoming';
    // The final step, once reached, is complete (nothing comes after it).
    if (!inAnalysis && index === last && current === last) state = 'done';
    return { key: step.key, label: step.label, state };
  });
  const earliest = new Map<number, Date>();
  for (const event of input.events) {
    const index = STAGE_STEP[event.stage];
    if (index === undefined || index > current) continue;
    const known = earliest.get(index);
    if (known === undefined || event.at.getTime() < known.getTime()) earliest.set(index, event.at);
  }
  const history = [...earliest.entries()]
    .map(([index, at]) => ({ label: PUBLIC_TRACKING_STEPS[index]?.label ?? '', at }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  return { steps, inAnalysis, history };
}
