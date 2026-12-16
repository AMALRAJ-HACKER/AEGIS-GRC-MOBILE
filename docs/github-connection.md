# GitHub connection on Expo Go

Use a dedicated GitHub App and disposable repositories for Supabase staging `uyfzdczotlsggptqljzl`. No Expo redirect scheme is needed. AEGIS opens the system browser, GitHub redirects to Supabase, and AEGIS checks the server again when you return.

## Who does what

The AEGIS owner registers the GitHub App once. Customers sign in on GitHub, select repositories and approve access. Customers never supply app credentials, personal tokens or passwords to AEGIS.

In Expo Go, open **Settings → Integrations → Connect GitHub** as an admin. If setup is incomplete, the card has a [prefilled GitHub registration form](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters) and a link to the staging secret manager. Use an existing registration if available. For a new app, choose a unique name and enter the staging homepage. The private registration is for testing with the owner's repositories. Installation on other customer accounts requires an app that allows those accounts to install it.

| Supabase Edge Function secret name | GitHub App settings |
| --- | --- |
| `GITHUB_APP_ID` | Numeric App ID on the General page |
| `GITHUB_APP_SLUG` | The portion of the public app URL after `/apps/` |
| `GITHUB_APP_CLIENT_ID` | Client ID on the General page |
| `GITHUB_APP_CLIENT_SECRET` | Client secret from this app's OAuth settings |
| `GITHUB_APP_PRIVATE_KEY` | The app's RSA signing key from the approved secret manager |

Use the [staging Edge Function secrets page](https://supabase.com/dashboard/project/uyfzdczotlsggptqljzl/functions/secrets) for values. Never paste secrets into Expo, source code, terminal history or chat. Once complete, return to AEGIS and tap **Connect GitHub** again.

## Configure staging

1. Register a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) owned by the test account. Limit installation to that account for a private test. Use the approved staging homepage. Disable webhooks for this flow.
2. Set both the **Setup URL** and the **Callback URL** to `https://uyfzdczotlsggptqljzl.supabase.co/functions/v1/github-callback`. Enable **Redirect on update**. Leave **Request user authorization (OAuth) during installation** off. AEGIS starts a separate [user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) with PKCE after GitHub returns the installation. GitHub may ask for a second approval.
3. Set the following permissions to **Read-only**. Leave all others disabled.

| Permission | Use |
| --- | --- |
| Repository metadata | List selected repositories, read the default branch name and [branch rules](https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch) |
| Repository contents | Read [branch metadata](https://docs.github.com/en/rest/branches/branches#get-a-branch). This permission also grants access to code. AEGIS does not request file contents. |
| Repository administration | Read [classic protection and required reviews](https://docs.github.com/en/rest/branches/branch-protection#get-branch-protection) |
| Organization members | Verify the signed-in user's [organization owner role](https://docs.github.com/en/rest/orgs/members#get-an-organization-membership-for-the-authenticated-user) for organization installations |

4. Provision `GITHUB_APP_SLUG`, `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_PRIVATE_KEY` in the **staging Edge Function secret manager** through the approved secret-handling process. The slug is the segment following `/apps/` on GitHub. The signing key can be RSA PEM or PKCS#8. Keep credentials out of files, Expo, command arguments, screenshots, logs and chat. Do not record callback query strings, authorization headers or token exchange bodies.
5. Confirm the project ID and inspect the staging migration history before applying `0017_github_connections.sql`. It depends on the earlier scheduled scans and membership protections through `0016`. The local tree contains duplicate version numbers for 0003 and 0015. Avoid a blanket migration push. Legacy schedules are disabled until verified.
6. Deploy `github-connection`, `github-callback` and `run-scheduled-scans` with the explicit staging project reference and the settings in `supabase/config.toml`. The connection function checks the signed-in user and active membership. The callback consumes one-time state. The runner checks the scheduler credential or an active admin session. Confirm the database scheduler endpoint points to **staging** and its existing scheduler credential matches `SCHEDULER_SECRET` before enabling daily scans. The existing job needs pg_cron and pg_net, runs at 06:00 UTC and handles up to 50 due repositories per invocation.
7. Start Expo Go with the approved staging build environment. Verify the target is staging before signing in. The GitHub card is disabled for other hosted projects. The backend also supports local testing on loopback. A physical phone cannot reach a computer's loopback address.

## Manual checks

1. Sign in as an AEGIS organization admin. Open **Settings → Integrations → GitHub**. Select **Connect GitHub**, sign in as the GitHub account or organization owner, choose **Only select repositories**, select a test repository and approve. Complete any additional GitHub authorization prompt.
2. Verify the plain browser message **Successfully connected**. Close the browser and return to Expo Go. Check that **Connected**, the correct account and only the approved repository appear. Relaunch the app and verify the same connection. A successful connection alone should create no evidence.
3. Select **Run checks** with daily scans off. Verify the latest GitHub results, evidence and check time. Compare protection and reviews with GitHub. Missing organization 2FA data, including a personal account, must remain **Unknown**. The three checks can produce four control mappings.
4. Enable the daily switch. After a scheduled run, confirm the check time and evidence changed. Disable it again. Manual checks must still work.
5. Change repository access in GitHub. Return to AEGIS and use **Refresh status**, then **Sync repositories** as the owner. Approval is required for new targets. Removed repositories must be unavailable. Opening GitHub settings directly can lead to an unverified callback because there is no AEGIS request.
6. Verify a non-admin cannot link, scan, schedule or disconnect. Try linking the same installation to another test organization. It must fail without exposing the first organization's data.
7. Disconnect in AEGIS. Confirm linked schedules are gone and prior evidence remains. Uninstall the staging app in GitHub to revoke the grant. Repeat setup and close the browser early, deny authorization, or wait over 15 minutes. Each attempt must leave the account unconnected. Start again to invalidate a previous unfinished attempt.
8. Uninstall the GitHub App while linked. Refresh status and confirm AEGIS no longer reports a verified connection. Disconnect in AEGIS to clean up. Remove the disposable repositories when finished.

The server verifies [installation ownership](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url) and the user's accessible repositories. It retains the account, installation and repository identifiers, names, connecting admin, timestamps and schedule settings. OAuth and installation tokens remain in memory. One installation can link to one AEGIS organization, and each organization can link one installation.
