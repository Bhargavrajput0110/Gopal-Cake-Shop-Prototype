import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl) {
  console.warn("Missing NEXT_PUBLIC_SUPABASE_URL");
}
if (!supabaseAnonKey) {
  console.warn("Missing NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

const finalUrl = supabaseUrl as string;
const finalKey = supabaseAnonKey as string;

// Client for public/browser usage (subject to RLS)
export const supabase = createClient(finalUrl, finalKey);

// Admin client for server-side API routes only (never instantiate a 2nd GoTrueClient in the browser)
export const supabaseAdmin: SupabaseClient<any, 'public', any> =
  typeof window === 'undefined'
    ? createClient(finalUrl, supabaseServiceKey || finalKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      })
    : supabase;
