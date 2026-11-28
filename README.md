
# AnimePulse ⚡

Automated **anime news Discord bot**. It fetches anime news from RSS feeds every 60 minutes, uses Google Gemini to decide whether each article is really anime news, writes an **English** and a **Hinglish** (Hindi in Roman script + English) summary, and posts one rich embed per article to your Discord channel — 24/7, without duplicates.

---

## 1. Features

- Hourly fetch cycle (Asia/Kolkata), plus an initial scan right after startup
- Modular news sources stored in PostgreSQL; add / update / enable / disable / remove at runtime with `/sources`
- Feeds are **verified (fetched + parsed) before being enabled**; broken feeds are skipped gracefully and auto-disabled after 20 consecutive failures
- Google Gemini API with structured JSON output, re-validated with Zod; relevance filter, category, importance, headline, EN + Hinglish summaries, tags
- Prompt-injection hardening (article text is treated as untrusted data; links / mass-mentions are stripped from AI output)
- One embed per article (purple/blue theme), thumbnail/image, source link, category, importance, timestamp
- Duplicate prevention: normalized URL + SHA-256 hash (unique in DB) **and** a unique `(article, guild, channel)` publish record
- Multi-server ready (settings are per guild), Discord slash commands with permission checks
- DB-backed distributed lock (no overlapping cycles, even with several instances), job recovery after crashes, exponential backoff retries
- Pino structured logging with secret redaction, `/health` endpoint, graceful shutdown
- Docker + Docker Compose (app, PostgreSQL with persistent volume + health checks, one-shot migrations)

## 2. Technology stack

TypeScript (strict) · Node.js 24+ · discord.js 14 · PostgreSQL · Prisma 7 (`@prisma/adapter-pg`) · Google Gen AI SDK (`@google/genai`) · rss-parser · node-cron · Zod 4 · Pino · Vitest · Docker

## 3. Architecture

```text
node-cron (hourly, Asia/Kolkata)  ──►  runCycle()  ──►  [DB lock: ProcessingJob.lockKey]
                                         │
        1. ingestion/fetcher    RSS ► normalize ► insert (unique urlHash) ► status DISCOVERED
        2. pipeline/process-news  claim (compare-and-set) ► Gemini ► Zod ► relevance filter ► READY / REJECTED
                                   errors ► retry with exponential backoff ► FAILED after MAX_ARTICLE_RETRIES
        3. pipeline/publish-news  reserve PublishedNews(PENDING) ► claim SENDING ► Discord ► PUBLISHED
```

| Folder | Purpose |
|---|---|
| `src/config` | Zod-validated environment, candidate source list |
| `src/ingestion` | `NewsSourceAdapter` interface, RSS adapter, normalizer, source manager, fetcher |
| `src/ai` | Gemini client, structured schema, summarizer + prompts, relevance/sanitizing |
| `src/pipeline` | AI processing, publishing, eligibility rules, the full cycle |
| `src/bot` | Discord client, embeds, publisher, slash commands |
| `src/scheduler` | Cron schedule + in-process overlap guard |
| `src/services` | DB lock, settings, article store, health server |
| `prisma/` | Schema + SQL migrations |

**Adding a non-RSS news API later:** implement `NewsSourceAdapter` (`src/ingestion/types.ts`), register it in `adapters` in `src/ingestion/fetcher.ts` under a new `SourceType`, and add that type to the Prisma enum.

### Reliability model (and its honest limits)

A Discord message and a database commit can't be one atomic transaction. AnimePulse uses a recoverable state machine:

`PENDING → SENDING → PUBLISHED` (or back to `PENDING`/`FAILED`)

- The unique key `(articleId, guildId, channelId)` makes double-publishing impossible at the database level.
- A row moves to `SENDING` with a compare-and-set update **before** calling Discord.
- If the process crashes while `SENDING`, the outcome is ambiguous. On the next cycle/startup the bot scans the channel's **last 50 messages** for an embed with that article URL: found → marked `PUBLISHED`; not found → re-queued.
- **Limitation:** if the message is older than the last 50 messages, or the bot lacks *Read Message History*, a rare duplicate post is possible after a crash in that exact window. An article is never silently lost.
- Cycle lock: `ProcessingJob.lockKey` is UNIQUE; the holder renews a 5-minute lease every minute. A crashed holder's lease expires and another instance (or the restarted one) takes over.
- Discord retries on rate limits are handled by discord.js; the bot also spaces posts ~1.5 s apart. Gemini API errors are handled by the SDK and article-level exponential backoff.

## 4. Prerequisites

- Node.js **24+** and npm
- PostgreSQL 14+ (or Docker)
- A Discord application + bot token
- A Google Gemini API key from Google AI Studio
- Docker Desktop / Docker Engine (only for the Docker setups)

## 5. Values you must enter manually

You configure **all** credentials yourself in `.env` (never committed, never printed in logs).

| Variable | Required | What to put |
|---|---|---|
| `DISCORD_TOKEN` | ✅ | Bot token (Developer Portal → Bot → Reset Token) |
| `DISCORD_CLIENT_ID` | ✅ | Application ID (General Information) |
| `DISCORD_GUILD_ID` | recommended | Your server ID (instant command registration + initial channel) |
| `DISCORD_NEWS_CHANNEL_ID` | optional | Channel ID for news (or use `/setchannel`) |
| `GEMINI_API_KEY` | ✅ | Your Google Gemini API key |
| `GEMINI_MODEL` | optional | Model name; default = `gemini-2.5-flash`. Must support structured JSON output |
| `DATABASE_URL` | ✅ (non-Docker) | `postgresql://USER:PASSWORD@localhost:5432/animepulse?schema=public` |
| `POSTGRES_PASSWORD` | ✅ (Docker) | A strong password for the bundled database |

To copy IDs: Discord → Settings → Advanced → enable **Developer Mode**, then right-click a server/channel → *Copy ID*.

If the app starts with something missing it exits immediately and lists every missing/invalid variable.

## 6. Discord Developer Portal setup

1. <https://discord.com/developers/applications> → **New Application** → name it *AnimePulse*.
2. **Bot** tab → *Reset Token* → copy it into `DISCORD_TOKEN`.
3. Leave **all Privileged Gateway Intents OFF.** AnimePulse only uses the `Guilds` intent (no Message Content intent).
4. Copy the **Application ID** into `DISCORD_CLIENT_ID`.

## 7. Invite the bot

Open (replace `YOUR_CLIENT_ID`):

```text
https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&scope=bot%20applications.commands&permissions=84992
```

`84992` = View Channels + Send Messages + Embed Links + Read Message History. In the news channel make sure the bot role has all four.

The bot never needs Administrator, and it never pings anyone (`allowedMentions` is empty everywhere).

## 8. Google Gemini configuration

Create an API key at <https://aistudio.google.com/apikey> and put it in `GEMINI_API_KEY`. Optionally set `GEMINI_MODEL`.

The default model is `gemini-2.5-flash`. Cost and usage depend on the selected model, API tier and applicable quotas.

Cost control knobs: `MAX_AI_PER_CYCLE` (default 25 articles/cycle) and `MAX_ARTICLE_AGE_HOURS` (default 48; older items are never sent to the AI).

## 9. Windows local development

```powershell
# 1. Install Node 24+ (https://nodejs.org) and PostgreSQL (https://www.postgresql.org/download/windows/)
#    or run only the database in Docker:
#    docker run -d --name animepulse-db -e POSTGRES_USER=animepulse -e POSTGRES_PASSWORD=choose-a-password -e POSTGRES_DB=animepulse -p 5432:5432 postgres:16-alpine

cd AnimePulse
copy .env.example .env          # then edit .env in your editor and fill in your values
npm install
npm run prisma:generate         # generates the Prisma client
npx prisma migrate deploy       # creates the tables
npm run commands:register       # registers slash commands (instant if DISCORD_GUILD_ID is set)
npm run sources:seed            # adds candidate feeds; only feeds that verify are enabled
npm run dev                     # starts the bot with auto-reload
```

If PostgreSQL is installed natively, create the database first:

`psql -U postgres -c "CREATE DATABASE animepulse;"` and set `DATABASE_URL` accordingly.

## 10. Database migrations

| Situation | Command |
|---|---|
| Production / Docker / first setup (applies committed migrations only) | `npx prisma migrate deploy` (`npm run db:migrate:deploy`) |
| Development, after you change `prisma/schema.prisma` | `npm run db:migrate:dev` |
| Validate schema | `npm run prisma:validate` |

The production start path **never** runs `migrate dev`. In Docker, a one-shot `migrate` service runs `migrate deploy` before the app starts.

> Note: the initial migration SQL (`prisma/migrations/20261128000000_init`) was written to match `schema.prisma` and was applied to a real PostgreSQL 16 and exercised by the integration tests, but it was not produced by `prisma migrate dev` (the Prisma schema engine could not be downloaded in the build sandbox). After your first setup, run `npx prisma migrate dev` once; it should report the database is in sync. If it proposes changes, accept the generated migration.

## 11. Run locally (production-style)

```bash
npm run build      # prisma generate + TypeScript compile
npm start           # node dist/src/index.js
```

## 12. Run with Docker (local or VPS)

```bash
cp .env.example .env     # fill in DISCORD_*, GEMINI_*, POSTGRES_PASSWORD (DATABASE_URL is overridden for you)
docker compose up -d --build
docker compose logs -f app
```

Register the slash commands once (needs Node 24+ on any machine that has your `.env`; it only talks to Discord, not the database):

```bash
npm install && npm run prisma:generate
npm run commands:register
```

On first startup, if the `NewsSource` table is empty, the app seeds the candidate feeds itself (verified before enabling). Manage them afterwards with `/sources`.

Services: `postgres` (named volume `postgres_data`, health-checked, not exposed), `migrate` (one-shot), `app` (restart: unless-stopped, Docker `HEALTHCHECK` on `/health`).

## 13. Slash commands

Register with `npm run commands:register` (REST API; guild scope if `DISCORD_GUILD_ID` is set, otherwise global — global can take up to an hour).

| Command | Who | What it does |
|---|---|---|
| `/news [count] [refresh]` | everyone (`refresh` needs Manage Server) | Shows recent processed news; `refresh:true` runs a cycle now |
| `/status` | everyone | Discord latency, DB, scheduler (next/last run), channel & pause state |
| `/setchannel channel` | Manage Server | Sets the news channel after checking bot permissions |
| `/sources list|add|update|enable|disable|remove` | Manage Server | Manage feeds; add/update/enable verify the feed first |
| `/pause`, `/resume` | Manage Server | Pause/resume automatic publishing for this server |
| `/stats` | everyone | Published totals, top categories, pipeline counts |
| `/test` | Manage Server | Sends a test embed to the configured channel and reports permission problems |

Admin commands are hidden from non-admins by Discord **and** re-checked in code. All inputs are validated (lengths, URL scheme).

Note: news sources are shared across all servers the bot is in; anyone with Manage Server can change them. If you invite the bot to servers you don't control, restrict `/sources` via Server Settings → Integrations.

## 14. News source configuration

`src/config/sources.ts` lists *candidate* feeds (Anime News Network, MyAnimeList News, Crunchyroll News, Anime UK News, Tokyo Otaku Mode).

They come from the publishers' feed pages / public feed directories, but **I could not fetch them live from the build sandbox (no internet)**, so none were verified there.

That's why they are never enabled blindly: `npm run sources:seed` (and first startup) fetch and parse each feed on **your** machine and enable only those that return valid items. Failed ones stay disabled with the error shown in `/sources list`.

Add your own: `/sources add name:"My Feed" url:https://example.com/feed.xml`.

## 15. Health check

`GET http://localhost:3000/health` → `200 {"status":"ok","discord":true,"database":true}` or `503` when degraded. Change the port with `HEALTH_PORT`.

## 16. Linux VPS deployment

```bash
# Ubuntu example
sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
git clone <your-repo> animepulse && cd animepulse   # or upload & unzip AnimePulse.zip
cp .env.example .env && nano .env                  # fill in secrets; chmod 600 .env
docker compose up -d --build
docker compose logs -f app
```

Updating: `git pull && docker compose up -d --build` (migrations run automatically via `migrate deploy`).

Backups: `docker compose exec postgres pg_dump -U animepulse animepulse > backup.sql`.

Without Docker: install Node 24 + PostgreSQL, run steps from §9/§11, and use systemd or `pm2 start dist/src/index.js --name animepulse`.

## 17. Logging

Pino JSON logs in production (pretty in development). Logged: startup, Discord connection, each feed fetch, discovered/duplicate articles, AI accept/reject results, published/failed posts, scheduler runs, DB/lock errors. Tokens, API keys and DB URLs are redacted.

Set `LOG_LEVEL=debug` for per-article detail.

## 18. Testing

```bash
npm test                      # unit tests, no credentials needed (Discord/network are mocked or not used)
npm run typecheck
# Optional real-database integration tests (use a throwaway DB; its rows get deleted):
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/animepulse_test npm test
```

Covered: URL normalization, duplicate detection, RSS parsing, AI output validation, prompt-injection guards, relevance filtering, publishing eligibility, cron configuration, backoff, env validation, embed layout, AI-processing state transitions (in-memory store) and — with a DB — locking, unique publish records, retries and crash recovery.

## 19. Troubleshooting

| Symptom | Fix |
|---|---|
| App exits listing missing variables | Fill those keys in `.env` (empty values count as missing) |
| `Cannot connect to PostgreSQL` | Check `DATABASE_URL`, that Postgres is running, and that you ran `npx prisma migrate deploy` |
| `Cannot find module .../generated/prisma` | Run `npm run prisma:generate` |
| Slash commands don't appear | Run `npm run commands:register`; set `DISCORD_GUILD_ID` for instant updates; re-invite with `applications.commands` scope |
| `/test` says missing permissions | Give the bot View Channel, Send Messages, Embed Links (+ Read Message History) in that channel |
| Nothing is posted | `/status` (paused? channel set?), `/sources list` (any enabled?), check logs for AI/Discord errors; `MIN_IMPORTANCE`/`MIN_AI_CONFIDENCE` may be filtering |
| A source shows an error | Feed URL changed or blocks bots; fix with `/sources update`, or set `USER_AGENT` |
| Gemini errors / 429 | Check API key, model name, quota and applicable API limits; failed articles retry automatically with backoff |
| `Used disallowed intents` | Don't enable intents in code; AnimePulse needs none beyond Guilds |
| Prisma engine download fails behind a proxy | Allow `binaries.prisma.sh` for the `prisma` CLI (needed for migrate/generate only) |

## 20. Security considerations

- Secrets live only in `.env` / environment (git- and docker-ignored). Nothing is hardcoded; `.env.example` has empty values.
- Env values are never echoed in validation errors; log output redacts tokens/keys/DB URLs.
- Article text is untrusted: delimited and labeled for the model, never used to take actions, and AI output is schema-validated, stripped of links and mass-mentions, and never trusted for the article URL (the original feed URL is always used).
- `allowedMentions: { parse: [] }` is set on the client and every message.
- Only the `Guilds` intent; admin commands require Manage Server; the DB port is not published by Compose; the container runs as non-root.
- Use a strong `POSTGRES_PASSWORD`, `chmod 600 .env`, keep the host patched, and rotate tokens if they ever leak.

## 21. Known limitations

- Candidate feed URLs are unverified until you seed them (see §14).
- Hinglish quality depends on the Gemini model you choose.
- The AI only sees the feed's title/description (not the full article page), so summaries are intentionally conservative.
- Crash-window duplicate risk described in §3.

## License

MIT — see `LICENSE`.