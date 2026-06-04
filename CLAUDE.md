# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Structure

This workspace contains a single Shopify app under `my-learning-app/`. All commands below should be run from that directory.

```
my-learning-app/
├── app/                      # React Router app (server + client code)
│   ├── shopify.server.js     # Shopify app config, auth exports
│   ├── db.server.js          # Prisma client singleton
│   ├── root.jsx              # App shell
│   ├── routes.js             # Flat file-based routing via @react-router/fs-routes
│   └── routes/               # All route modules (file-based)
├── extensions/
│   └── checkout-ui/          # Checkout UI extension (Preact + @shopify/ui-extensions)
├── prisma/
│   └── schema.prisma         # SQLite DB, Session model only
└── shopify.app.toml          # App config, scopes, webhooks, metafield/metaobject defs
```

## Commands

All commands run from `my-learning-app/`:

```bash
npm run dev          # Start local dev via Shopify CLI (tunnels, env vars, auth)
npm run build        # Production build (react-router build)
npm run start        # Serve production build
npm run setup        # prisma generate + prisma migrate deploy (run after DB changes)
npm run lint         # ESLint
npm run typecheck    # react-router typegen + tsc --noEmit
npm run deploy       # Deploy app config + build to Shopify
npm run graphql-codegen  # Regenerate GraphQL types from Admin API schema
```

Node version requirement: `>=20.19 <22 || >=22.12`

## Architecture

**Framework:** React Router v7 (SSR) with Vite. Routes use flat file naming (`app._index.jsx`, `app.additional.jsx`) resolved by `@react-router/fs-routes`.

**Authentication:** Every `app/*` route calls `await authenticate.admin(request)` (from `app/shopify.server.js`) in its loader/action. This handles OAuth, session validation, and token refresh. Do not use `redirect` from react-router in embedded routes — use the one returned by `authenticate.admin`.

**Shopify Admin API:** Call via `admin.graphql(...)` on the object returned from `authenticate.admin(request)`. Uses Admin API version `October25`.

**Session storage:** Prisma + SQLite (`prisma/dev.sqlite`). The `Session` model is managed by `@shopify/shopify-app-session-storage-prisma` — do not manually modify it. After schema changes, run `npm run setup`.

**UI components:** Polaris web components (`<s-page>`, `<s-button>`, `<s-section>`, etc.) — not React Polaris. Navigation uses `<s-link>` not `<a>` tags.

**Checkout UI Extension** (`extensions/checkout-ui/`): Built with Preact and `@shopify/ui-extensions` targeting `purchase.checkout.block.render`. Has storefront API access and reads the `$app:requestedFreeGift` metafield. Configured in `shopify.extension.toml`.

**Webhooks:** Declared in `shopify.app.toml` (app-specific, not shop-specific). Handled at `/webhooks/app/uninstalled` and `/webhooks/app/scopes_update`. Prefer toml-declared webhooks over `registerWebhooks` in `afterAuth`.

**Custom data:** App scopes include `write_metaobjects` and `write_metaobject_definitions`. The `$app:demo_info` product metafield and `$app:example` metaobject type are defined in `shopify.app.toml` and auto-synced on deploy.

**Vite HMR:** Configured to work with Shopify CLI's cloudflare tunnel. The `HOST` env var is remapped to `SHOPIFY_APP_URL` at startup.

## Key Gotchas

- Embedded app navigation must use `<s-link>` (Polaris web component) or `Link` from react-router — never `<a>`.
- `redirect` in embedded routes must come from `authenticate.admin`, not from react-router.
- Webhooks registered via `afterAuth` are shop-specific and won't auto-update; use toml declarations instead.
- The Prisma client is a singleton in development (`global.prismaGlobal`) to survive HMR reloads.
- GraphQL codegen targets the Shopify Admin API by default (see `.graphqlrc.js`); update it for Storefront API queries.
