# Share-safe package

This zip has been sanitized for public sharing:

- No real API keys / tokens are included.
- Only `.env.example` files remain; create your own `.env` locally (gitignored).
- Compiled `apps/api/dist` output was removed to avoid distributing stale embedded defaults.

## Quick start (local)

1) Copy env examples

```bash
cp .env.example .env
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

2) Fill at least these required values

- `apps/api/.env`: `DATABASE_URL`, `AUTH_SECRET` (and optionally `ADMIN_TOKEN`)
- `.env`: any API keys you plan to use (all are optional except DB/auth if you run API)

3) Then build/run per each app's README.
