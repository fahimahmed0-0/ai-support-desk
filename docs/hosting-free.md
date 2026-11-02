# Free hosting, step by step

Costs nothing. Good for demos and showing clients, not for paying customers (see the
limits at the end).

| Part                     | Host                 | Address you get                         |
| ------------------------ | -------------------- | --------------------------------------- |
| Database                 | Neon (free)          | a `postgresql://…` connection string    |
| API (server)             | Render (free)        | `https://support-desk-api.onrender.com` |
| Dashboard (login, chats) | Vercel (Hobby, free) | `https://<name>.vercel.app`             |
| Chat widget              | Vercel (Hobby, free) | `https://<name>-widget.vercel.app`      |

Never paste the database string or API keys into chats, issues or code. They go only into
the Render and Vercel settings pages.

## 1. Database (Neon)

1. Create a project in **AWS Asia Pacific 1 (Singapore)**, Postgres only.
2. **Connect** → turn **Connection pooling off** → copy the connection string. Keep it private.

## 2. Code on GitHub

Create an empty repository on GitHub (no README), then in this folder:

```
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

`.env` is never uploaded (it is in `.gitignore`).

## 3. API (Render)

1. Render → **New** → **Blueprint** → pick the repository. It reads `render.yaml`.
2. It asks for the values marked `sync: false`. For now fill in:
   - `DATABASE_URL`: the Neon string
   - `GEMINI_API_KEY`: your Gemini key
   - `API_URL`: `https://support-desk-api.onrender.com` (the address Render shows; change it if Render added letters)
   - `APP_URL`, `BETTER_AUTH_URL`, `WIDGET_URL`: put `https://example.com` for now; you fix them in step 6.
3. Deploy. The first start takes a few minutes (it installs, sets up the database and loads the demo businesses).
4. Open `https://<api>.onrender.com/ready`. It should say ready.

## 4. Widget (Vercel)

1. Vercel → **Add New** → **Project** → the repository.
2. **Root Directory:** `apps/widget`. Framework: **Vite**. Build command: `pnpm build`. Output: `dist`.
3. Deploy, and note the address (the widget URL).

## 5. Dashboard (Vercel)

1. In `apps/dashboard/vercel.json`, replace `YOUR-API.onrender.com` with your Render address, commit and push.
2. Vercel → **Add New** → **Project** → the same repository again.
3. **Root Directory:** `apps/dashboard`. Framework: **Vite**.
4. **Environment Variables:** `VITE_DEMO_EMAIL=guest@demo.example.com`, `VITE_DEMO_PASSWORD=guest-demo-password`. Leave `VITE_API_URL` unset: the dashboard reaches the API through its own address (`/api`), so logins work on the free domains.
5. Deploy, and note the address (the dashboard URL).

## 6. Connect them

In Render → the service → **Environment**, set:

- `APP_URL` and `BETTER_AUTH_URL`: the dashboard URL
- `WIDGET_URL`: the widget URL

Save (Render restarts the API). If the demo was already loaded before this step, run
**Manual Deploy** once more; the nightly reset also picks up the new addresses.

## 7. Try it

Open the dashboard URL → **Try the demo, no sign-up needed** → **Add to your website** →
**Open the test page**. That dashboard URL is the link you send to clients.

## Free-plan limits

- **Sleeps after 15 minutes without visits.** The next visit waits about a minute. If the
  first login fails, wait a moment and try again.
- **Uploaded files are lost when the server restarts.** The demo data and typed answers are
  kept (they live in the database).
- **No emails** unless you add a free Resend key (`RESEND_API_KEY`, `EMAIL_FROM`); until
  then, emails are printed in the Render logs, which only you can see.
- **Gemini's free tier** has daily limits, and Google may use free-tier chats to improve its
  models: demo data only.
- Vercel's Hobby plan is for non-commercial use. For paying customers, use paid plans.
