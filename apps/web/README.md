# @application-bot/web

Frontend of the BDFD AI website (**https://bdfd-ai.com**): Next.js (App Router), all client-rendered
against the API (`apps/api`) on the same origin. The edge Caddy (`deploy/vps/edge/Caddyfile`) sends
`/api/*` to the API and everything else here.

## Pages

| Route                | What                                                                                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                  | Signed out: landing page with “Sign in with Discord” (`/api/auth/login`) and the `?login_error=` messages. Signed in: a new chat                                                                                                    |
| `/c/:id`             | A chat: streamed answers (status, stop), model picker, saved code attached with @, code blocks with Copy/Save (name and trigger), wiki sources, thumbs up/down on answers, chats imported from Discord                              |
| `/code`, `/code/:id` | Saved code: Import command (name, trigger, code), versions and revert, the code in an editor (changing it shows Save as a new version / Discard), rename by clicking the title, trigger, simulate, trash (restore, delete for good) |
| `/tools`             | Any BDScript in the editor, checked as you type, and simulate                                                                                                                                                                       |
| `/admin/*`           | Admin pages: Overview, Settings, Roles, Accounts, Admins, Feedback (rated answers to review), Audit log; each tab needs its scopes (see `apps/api/README.md`)                                                                       |
| `/terms`, `/privacy` | Public legal pages                                                                                                                                                                                                                  |

- `src/components/session.tsx` loads `/api/me` and shows the sign-in, no-access or maintenance screen (`gate.tsx`) instead of the app.
- The chat (`chat-view.tsx`) lives in the `(chat)` **layout**, not a page, so a new chat keeps streaming when its URL changes from `/` to `/c/:id`.
- The chat list in the sidebar (`shell.tsx`) groups pinned chats first. Answer ratings are `components/feedback.tsx`; the import and save dialogs are `import-code.tsx` and `SaveCodeModal` in `chat-view.tsx`.
- `src/lib/api.ts` is the API client, including the server-sent-events reader for answers. `src/lib/types.ts` mirrors the API's response shapes: change both together.
- **SEO:** search engines only see the public pages: `/` (the landing page, rendered on the server when there is no `bdfd_session` cookie, see `(app)/layout.tsx`), `/terms` and `/privacy`. Everything else in `(app)` is `noindex` and disallowed in `robots.ts`. Site-wide metadata, Open Graph tags and schema.org data are in `app/layout.tsx` (texts in `src/lib/site.ts`); also `sitemap.ts`, `manifest.ts`, `opengraph-image.tsx` (link previews) and `apple-icon.tsx`. Add new public pages to `sitemap.ts`.
- **Discord link previews:** every page shows a custom card in Discord (a [component embed](https://docs.discord.com/developers/link-previews/component-embeds)): the home card on `/` and the app's other pages, its own card on `/terms` and `/privacy`. The cards are in `src/lib/discord-embed.ts`, served at `/discord-embed/<page>` and linked by `<EmbedLink>` (`(app)/layout.tsx`, `LegalPage`); Discord falls back to the Open Graph tags. `discord-embed.test.ts` checks Discord's limits (an invalid card shows no preview at all), for these cards and the bot's GitHub Pages cards in `docs/`. The card logo is `/logo/<hash>.png`, a hash of `lib/logo.ts`, because Discord keeps card images cached by URL. Discord caches previews for about 30 minutes: test a change by sharing the URL with a new query (`?v=2`), or with the [Embed Debugger](https://discord.com/developers/embeds). The last `theme-color` tag (the logo purple) is the accent color Discord uses.
- **BDScript code:** `lib/bdscript-highlight.ts` colors BDScript (functions, condition/control functions, `$c[]` comments, brackets, `;`, escapes, numbers, operators) for chat code blocks (`markdown.tsx`) and the editor (`components/bdscript-editor.tsx`: a transparent textarea over the highlighted code, line numbers, wavy underlines and hover messages for errors). `useAutoCheck` (`code-tools.tsx`) checks code with `/api/check` on its own, debounced while typing, and caches results by code (memory + localStorage, one day), so the same code is never checked twice. There is no manual Check button.
- Styles are one plain stylesheet, `src/app/globals.css` (dark by default, light with the system setting).
- The web app's dependencies stay in `apps/web/node_modules` (`installConfig.hoistingLimits`), so the bot and API images don't carry Next.js.

## Run

```sh
yarn build:web                       # from the repo root
cd apps/web && yarn dev             # dev server on :3000, /api proxied to API_ORIGIN (default http://127.0.0.1:3001)
```

In development `next.config.ts` rewrites `/api/*` to `API_ORIGIN`; in production Caddy does it. The Discord
login only works where `PUBLIC_URL` (the API's) matches the browser's origin.

Docker (repo root): `docker compose -f docker-compose.infra.yml --profile web up -d api web` on the VPS.
Non-members get a “Join the BDFD server” button with the official invite; build argument `NEXT_PUBLIC_DISCORD_INVITE` overrides the link.
