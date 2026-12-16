import { appJwt, callback, failure, verifyLink, type LinkStore } from '../_shared/githubApp.ts';
import { githubServer } from '../_shared/githubServer.ts';

Deno.serve(async req => {
  if (req.method !== 'GET') return failure();
  try {
    const { db, config, configured } = githubServer();
    if (!configured) return failure();
    const requests = () => db.from('github_link_requests');
    const store: LinkStore = {
      async advance(hash, next, installation) {
        const { data, error } = await requests().update({ state_hash: next, installation_id: installation })
          .eq('state_hash', hash).is('installation_id', null).gt('expires_at', new Date().toISOString())
          .select('id').maybeSingle();
        return !error && !!data;
      },
      async claim(hash) {
        const { data, error } = await requests().update({ state_hash: null })
          .eq('state_hash', hash).not('installation_id', 'is', null).gt('expires_at', new Date().toISOString())
          .select('id,installation_id').maybeSingle();
        if (error) throw error;
        return data;
      },
      async cancel(hash) {
        const { error } = await requests().delete().eq('state_hash', hash);
        if (error) throw error;
      },
      async finish(id, account, repos) {
        const { error } = await db.rpc('finish_github_link', {
          p_request: id, p_account: account.id, p_login: account.login, p_type: account.type, p_repos: repos,
        });
        if (error) throw error;
      },
    };
    return await callback(new URL(req.url).searchParams, config, store,
      async (installation, code, state) => verifyLink(config, await appJwt(config), installation, code, state));
  } catch {
    return failure();
  }
});
