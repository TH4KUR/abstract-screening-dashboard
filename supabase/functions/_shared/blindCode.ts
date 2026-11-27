import { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/**
 * Generates a cryptographically secure 5-character uppercase alphanumeric blind code
 * using rejection sampling to eliminate modulo bias.
 */
export function generateFiveCharCode(): string {
  const maxValid = 256 - (256 % ALPHANUMERIC.length); // 252
  const chars: string[] = [];

  while (chars.length < 5) {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < maxValid) {
        chars.push(ALPHANUMERIC[byte % ALPHANUMERIC.length]);
        if (chars.length === 5) break;
      }
    }
  }
  return chars.join('');
}

export async function generateUniqueEventBlindCode(
  adminClient: SupabaseClient,
  eventId: string,
  maxAttempts = 15,
): Promise<string> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = generateFiveCharCode();
    const { data } = await adminClient
      .from('submissions')
      .select('id')
      .eq('event_id', eventId)
      .eq('blind_code', candidate)
      .maybeSingle();

    if (!data) {
      return candidate;
    }
  }
  throw new Error('Unable to generate collision-free blind code after maximum attempts');
}

