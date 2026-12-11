# QA login: inject a tester session into a local build

> **Gotcha — shell env overrides `.env.local`.** If your shell has `SUPABASE_URL`,
> `SUPABASE_ANON_KEY`, or `SUPABASE_SERVICE_ROLE_KEY` exported (left over from an
> earlier task), Next.js reads those and they **win** over `.env.local`, so the app
> silently talks to the wrong project. Unset them when starting the dev server:
> ```bash
> env -u SUPABASE_URL -u SUPABASE_ANON_KEY -u SUPABASE_SERVICE_ROLE_KEY npx next dev -p <port>
> ```
> (`next dev` alone is not enough — the exported vars take precedence.)

`browser_vault` is origin-locked to production and local worktrees point Supabase at
a dead `localhost:54321`. Mint a real session cookie for the single tester account
and inject it — no password, no form.
## 1. Mint
```bash
node scripts/qa-login.mjs --env /home/mdion/Always-Scheming-Terminal/.env.local \
  --out /tmp/qa-session-cookies.json --port 3005
```
Uses the prod service-role key to magic-link **tester@always-scheming.com** only;
prints cookie names + expiry + out path (never token values). File is `0600`.
## 2. Apply + verify
Start the local build (`next dev -p 3005`, env copied from the primary checkout
`.env.local`), then on the browser/CDP session:
```js
// CDP: Network.setCookies({ cookies: JSON.parse(fs.readFileSync('/tmp/qa-session-cookies.json','utf8')) })
// Playwright: await context.addCookies(JSON.parse(fs.readFileSync('/tmp/qa-session-cookies.json','utf8')))
```
Load `http://localhost:3005/profile`: success = it renders and does **not** redirect
to `/auth/login`. `/admin` should also render (tester is admin). Cookies are
host-only, path `/`, `sameSite=Lax`, `secure=false`.
## 3. Refresh
Tokens are short-lived; middleware refreshes per request. If the session dies
mid-run, re-run step 1 and re-inject.
