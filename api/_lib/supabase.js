import { createClient } from '@supabase/supabase-js';

let client;

export function supabaseAdmin() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Supabase env vars missing (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');
  }
  client = createClient(url, key, {
    db: { schema: 'fri' },
    auth: { persistSession: false },
  });
  return client;
}
