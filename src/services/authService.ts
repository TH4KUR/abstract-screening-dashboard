import { isLocalSandboxActive, localSandbox } from '../testing/localSandbox';
import { VerifyAccessResponse } from '../types/api';
import { getSupabaseClient, invokeEdgeFunction } from './supabaseClient';

const LOCAL_SIGNED_OUT_KEY = 'local_test_signed_out';

export function isLocalTestSignedOut(): boolean {
  return sessionStorage.getItem(LOCAL_SIGNED_OUT_KEY) === 'true';
}

export function setLocalTestSignedOut(val: boolean): void {
  if (val) sessionStorage.setItem(LOCAL_SIGNED_OUT_KEY, 'true');
  else sessionStorage.removeItem(LOCAL_SIGNED_OUT_KEY);
}

export async function signInWithGoogleOAuth(): Promise<void> {
  if (isLocalSandboxActive()) {
    setLocalTestSignedOut(false);
    window.location.reload();
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });
  if (error) throw new Error(error.message);
}

export async function signOutUser(): Promise<void> {
  if (isLocalSandboxActive()) {
    setLocalTestSignedOut(true);
    return;
  }
  const supabase = getSupabaseClient();
  await supabase.auth.signOut();
}

export async function verifyAuthorisedAccess(): Promise<VerifyAccessResponse> {
  if (isLocalSandboxActive()) {
    return localSandbox.verifyAccess();
  }
  return await invokeEdgeFunction<VerifyAccessResponse>('verify-access', {});
}

