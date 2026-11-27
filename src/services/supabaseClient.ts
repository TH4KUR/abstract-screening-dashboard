import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { ENV, isSupabaseConfigured } from '../config/env';

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Supabase environment variables (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY) are not configured.',
    );
  }
  if (!client) {
    client = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}

export class EdgeFunctionError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'EdgeFunctionError';
    this.status = status;
    this.code = code;
  }
}

export async function invokeEdgeFunction<T>(
  functionName: string,
  body?: unknown,
): Promise<T> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke(functionName, {
    body: body as Record<string, unknown> | FormData | undefined,
  });

  if (error) {
    // Attempt to parse JSON error message, HTTP status, and error code from FunctionsHttpError context
    let message = error.message || `Request to ${functionName} failed`;
    let status: number | undefined;
    let code: string | undefined;
    try {
      const ctx = (error as unknown as { context?: Response }).context;
      if (ctx) {
        status = ctx.status;
        const parsed = await ctx.json();
        if (parsed?.error) message = parsed.error;
        if (typeof parsed?.code === 'string') code = parsed.code;
      }
    } catch {
      // Fallback to default message
    }
    throw new EdgeFunctionError(message, status, code);
  }

  return data as T;
}

