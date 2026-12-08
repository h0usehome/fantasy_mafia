import { createClient } from '@supabase/supabase-js';
import { api } from './api.ts';

export function realtime(account: { url: string; key: string }, userId: string, onConnect: () => void,
  offline: () => void, sync: () => Promise<void>) {
  let disposed = false;
  const client = createClient(account.url, account.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  let channel: ReturnType<typeof client.channel> | undefined;
  let expires = 0;
  const start = async () => {
    const token = await api<{ access: string; expires: number }>('realtime-token');
    if (disposed) return;
    expires = token.expires;
    await client.realtime.setAuth(token.access);
    if (disposed || channel) return;
    channel = client.channel('fantasy-' + userId).on('postgres_changes', {
      event: '*', schema: 'public', table: 'fantasy_signals', filter: 'user_id=eq.' + userId,
    }, () => { void sync(); }).subscribe(status => {
      if (status === 'SUBSCRIBED') onConnect();
      else if (status !== 'CLOSED' || !disposed) offline();
    });
  };
  void start().catch(offline);
  const timer = window.setInterval(() => {
    if (expires - Date.now() < 90_000 || !channel) void start().catch(offline);
  }, 15_000);
  return () => { disposed = true; window.clearInterval(timer); void client.removeAllChannels(); };
}
