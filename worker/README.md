# H Tools Sync Worker

Cloudflare Worker for manual, one-click synchronization between H Tools and the repository's sync document.

## Deployment

GitHub Actions deploys the Worker when files under `worker/` or its deployment workflow change. The workflow requires these GitHub repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `SYNC_GITHUB_TOKEN`

The GitHub token should have only the repository Contents permissions needed to read and update `data/sync.json`. The deployment workflow stores it in Cloudflare Worker Secrets as `GITHUB_TOKEN`.

## Configuration

The Worker configuration is in `wrangler.toml`. It currently targets:

- Repository: `47tsai/h`
- Branch: `main`
- File: `data/sync.json`
- Allowed browser origin: `https://h.chi.qzz.io`

Set the GitHub repository variable `PUBLIC_SYNC_WORKER_URL` to the deployed Worker origin, without a trailing slash or `/api/sync`. The Pages workflow uses it when building the site.

Write authorization uses Chi Auth (OAuth + PKCE in the frontend). Before merging/deploying this change, in order:

1. Register an OAuth client for h in Chi Auth with redirect URI `https://h.chi.qzz.io/` and allowed origin `https://h.chi.qzz.io`.
2. Put the issued public client_id in `worker/wrangler.toml` (`CHI_AUTH_CLIENT_ID`) and in the GitHub repository variable `PUBLIC_CHI_AUTH_CLIENT_ID`.
3. Only then merge. Merging deploys the Worker; with an empty client_id the Worker fails closed (503 `AUTH_NOT_CONFIGURED`) and sync stays disabled until configured. Local tools are unaffected.

## Data and access

The sync document is stored in this repository. This repository is public, so the contents of `data/sync.json` can be read by anyone. Do not sync sensitive or private information.

Sync writes require a Chi Auth bearer token. The Worker verifies it server-to-server against Chi Auth userinfo and only accepts the site owner (`sub = chi-owner`) with an audience matching this site's client_id. Missing/invalid tokens get 401, an unreachable Chi Auth gets 502, and an unconfigured client_id gets 503 (fail closed, never unauthenticated writes). Origin checks and rate limiting remain as defense in depth. Reads stay public because the document lives in this public repository.

## Local development

From the repository root:

```sh
npm install
npm run dev
```

The Worker can be deployed manually with Wrangler from the `worker/` directory if Wrangler is configured for the target Cloudflare account.
