# Akanksha_AI

React (Vite) chat frontend + Node.js (Express) backend that talks to Claude and to the Akanksha MySQL database.

## Run
```bash
npm run dev
```
- Client: http://localhost:5173
- Server: http://localhost:5000
  - `GET /api/health` – server up
  - `GET /api/health/db` – MySQL connection check
  - `GET /api/chat/databases` – databases these credentials can see, with table counts
  - `GET /api/chat/tables?db=NAME` – tables and columns for one database
  - `POST /api/modules/export/docx` – turns an answer's Markdown into a Word document
  - `GET /api/modules` – which modules loaded and the tools they provide
  - `/api/modules/auth/*` – me, google, dev, logout, users, rules
  - `GET /api/modules/admin/summary?days=30` – admin page data
  - `GET|POST /api/modules/admin/settings` – editable settings (quotas, effort, limits)
  - `GET /api/modules/quota/me` – the signed-in user's prompt allowance
  - `GET|POST|DELETE /api/modules/glossary` – metric definitions per database
  - `POST /api/modules/learned/feedback` – thumbs up/down on an answer; up stores the question and SQL as an example
  - `GET /api/modules/learned?db=` and `/preview?db=&q=` – stored examples and what Claude would be shown for a question
  - `GET /api/modules/voice/me`, `POST /api/modules/voice/transcribe` – ask by voice: the recording goes to ElevenLabs and comes back as text for the chat box
  - `POST /api/chat` – streams a Claude reply as Server-Sent Events; body carries `database` and Claude can call a read-only `run_sql` tool against it

## Sign-in and roles
Everyone signs in. With `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` set (the same Google OAuth app as Alumni Connect and Tether; copy both from Alumni Connect's `server/.env`), that is Google sign-in limited to `AUTH_ALLOWED_DOMAIN` accounts. The callback `<CLIENT_URL>/api/modules/auth/google/callback` (locally `http://localhost:5173/api/modules/auth/google/callback`, or set `GOOGLE_CALLBACK_URL`) must be added under Authorised redirect URIs on that OAuth client. Without them, `AUTH_MODE=dev` shows a development sign-in that accepts any address on that domain with no password: fine on a laptop, never on a server.

Chats are stored on the server per user. Roles are `admin`, `analyst`, `viewer`. Emails in `SUPER_ADMIN_EMAILS` are super admins who manage users and access rules from the **Admin** page (sidebar). Access rules decide which databases and tables analysts and viewers can see; the database list, the table list (`/api/chat/tables`), Claude's schema prompt and the query runner all respect them, so a restricted user cannot even ask about hidden data. The money databases (`Budget`, `Finance`, `pazy`) also follow each person's Finance access in Kaleidoscope, admins included: without it they are not offered, and a profile limited to some projects sees only those projects' rows (`src/financeAccess.js`).

Each role has a prompt allowance per day and per hour (0 = unlimited), set on the Admin page under **Prompt limits per role**; users see what they have left under their name, and a prompt past the limit is refused with a message. Days reset at midnight India time. A super admin can also give one person their own limit in the Users table (blank = role limit, 0 = unlimited); this needs migration `003_user_quota.sql`.

The Admin page has sections picked from a side menu: Overview, People, Limits & credits, Data access, Knowledge, Accuracy, Usage detail, Questions (super admins only) and Settings. Its settings are grouped into Prompt limits, Credits, Model, Answers, Learning, Alerts, Voice, Launch film and Nightly review. The Admin page also has **Tables the model may query** (tick the tables per database that Claude may see and use; applies to everyone), **Table notes**, **Confirmed findings** (thumbs-up answers, searchable) and column-level access rules. Each person has **Preferences** under Settings (the gear in the header): answer style and notes the assistant keeps in mind, and for admins a default database.

The Admin page also shows spend and tokens per day, cost per person, thumbs-up rate, cache hit rate, slowest and failed queries, and the learned-query approval queue.

## Secrets
All secrets live in the root `.env` (git-ignored). The server loads it with `dotenv` and `.env` values override any injected environment variables.

| Key | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API key |
| `CLAUDE_MODEL` | Optional. The model when routing is off, and for analysis questions when `router.analysis_model` is empty. The example files set `claude-sonnet-5-5`; left out, `app_settings.default_model` is used (seeded `claude-opus-5-5`) |
| `DB_HOST` `DB_USER` `DB_PASSWORD` `DB_PORT` | MySQL connection |
| `DB_NAME` | Database selected by default; admins can pick any database they can see in the header, everyone else always gets Auto |
| `AI_DB_NAME` | The app's own database for chats, token usage, learned queries and settings. Hidden from the selector. |
| `PORT` | Express port (default 5000) |
| `CLIENT_URL` | Allowed CORS origin |
| `AUTH_MODE` `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET` `GOOGLE_CALLBACK_URL` `AUTH_ALLOWED_DOMAIN` `SUPER_ADMIN_EMAILS` | Sign-in configuration (see above) |
| `JWT_SECRET` | Signs session cookies |
| `ELEVENLABS_API_KEY` | Optional. ElevenLabs Speech-to-Text for asking by voice; without it the microphone is not shown |

Copy `.env.example` to `.env` on a fresh machine and fill in the values.

## App database
The app keeps its own tables in `AI_DB_NAME` (default `AI`), separate from the data it answers questions about. Schema lives in `server/migrations/*.sql` and is applied with:
```bash
npm run migrate --prefix server
```
The runner records applied files in `schema_migrations`, so it is safe to re-run. Add a new numbered file for every change.

## What happens to a question
1. The router (a tiny Haiku call) labels it lookup, aggregate or analysis. Lookups are answered by Haiku, aggregates and analysis by Sonnet; each tier's model is a setting, so Opus can be put back on analysis from the Admin page. While routing is on, admins see a header pill with the lookup and analysis models, "Auto · Haiku 5.5 → Sonnet 5.5". Every answer says which model answered, how it was routed, the effort, and the time taken; admins also see the cost. The Admin page's "By model" table shows answers, cost per answer and latency per model.
2. If the same person asked the exact same question on the same database recently, the earlier answer is reused at no cost.
3. The prompt is built from modules: schema of the tables the admin allowed (1 h cached), glossary, the user's preferences, closest confirmed examples, a summary of the earlier conversation if it is long, then the last turns.
4. Claude runs read-only SQL through `run_sql`; results come back as CSV, trimmed and capped, with totals when cut.
5. The answer streams to the browser and is stored with the chat; usage and queries are logged per user.

## Modules
Every AI capability is a folder in `server/src/modules/<name>/` exporting `{ name, order, tools, prompt(ctx), hooks, routes }`. The registry assembles the prompt and tool list, routes tool calls, and runs hooks. The client renders a module's tool steps through `client/src/modules/index.jsx`. Disable a module with `app_settings` key `module.<name>.enabled = 0`.

## Structure
```
client/   React UI (src/App.jsx is the chat screen)
server/   Express API
  src/index.js        entry, loads .env, loads modules, mounts routes
  src/registry.js     module registry: prompt blocks, tools, hooks, routes
  src/modules/sql/    schema prompt + run_sql tool (logs sql_runs)
  src/modules/export/ Markdown to .docx export (marked + docx)
  src/modules/usage/  logs every Claude call to api_requests with cost
  src/modules/glossary/ metric definitions in the prompt + CRUD routes
  src/modules/learned/  feedback, learned question/SQL examples
  src/modules/auth/     sign-in, sessions, users, access rules
  src/modules/admin/    usage and quality summary + settings for the Admin page
  src/modules/quota/    prompt limits per role
  src/modules/chats/    server-side chats, summaries, answer reuse
  src/modules/router/   cheap classifier that picks the model per question
  src/modules/newchat/  "New chat" button when a question belongs to another database
  src/modules/memory/   user preferences and table notes
  src/access.js         role visibility of databases and tables
  src/appDb.js        app-database helpers and cached app_settings
  src/db.js           one MySQL pool per database (mysql2), database list
  src/schema.js       per-database schema cache and read-only SQL runner
  src/routes/chat.js  databases, tables and the Claude streaming loop
  migrations/         app schema (AI database), applied by scripts/migrate.mjs
client/src/modules/   per-module step renderers and message actions
```
Chats are stored on the server, per person, in the AI database (`conversations` and `messages`, through `src/modules/chats/`). The browser keeps only small things, such as which chat was open and an admin's database choice.

## How data questions work
- On first request the server loads every table and column from `information_schema` and puts the schema in the (prompt-cached) system prompt.
- Claude reads data with one tool, `run_sql`, which only allows single SELECT/SHOW/DESCRIBE statements, runs in a read-only transaction with a 20s limit, and returns at most 200 rows (`max_rows_per_query`). Three more tools let it ask the person for a missing detail (`ask_user`), note which records the answer covers (`note_coverage`) and send a question to a new chat on other data (`suggest_new_chat`).
- The database for a new chat is picked from the question (**Auto**, `src/modules/autodb/`). Only admins see the database dropdown in the header; choosing a database there starts a new chat. In Auto mode each follow-up is checked again, and a question clearly about other data moves the chat to that database, with a line in the answer saying so. Each request still sees one schema, and earlier turns go back to the model as answer text only, so schemas never mix.
- The sidebar has New chat, What can I ask?, Team board, My Files, Artifacts, a Search chats box (it looks through the titles of your latest 300 chats) and your 15 most recent chats under Today, Yesterday, Last 7 days, Last 30 days and Older. There is no table list any more; the API still accepts `tables` to focus on, but the UI sends none. The ↻ button beside the admin's database dropdown re-reads `.env`, reconnects if the DB settings changed, and reloads the database list and the schema from `information_schema`.
- While Claude works, the answer area shows a rotating classroom-themed status line (`client/src/modules/steps.jsx`) instead of a list of queries. Once the answer is in, the queries fold into one line ("Ran 3 queries · 120 ms") that expands to the SQL and row counts.
- Under every prompt: how long ago it was sent, a tick that becomes a double tick once answered, Copy, and Retry (asks the same question again).
- Every answer has 👍 / 👎. A thumbs up saves the question and the SQL that answered it; later questions on the same database get the closest confirmed examples in the prompt, so Claude copies a proven query instead of exploring.
- The **Glossary** on the Admin page holds agreed definitions (for one database or all). They go into every prompt so terms like "active student" always mean the same thing.
- **Charts for free (off by default).** Turn on *Answers → Charts in answers* in Admin settings. When on and a query result has a label or date column plus numbers, the server attaches a compact chart spec to that step and the answer shows a chart card (bars, rows, line or pie, switchable, hideable). Claude is never asked to draw anything, so prompts and answers cost exactly the same tokens as before.
- Under every finished answer, five icon buttons (Word, Excel, Slides, Web page, PDF) open a preview of that file made from the answer. ✎ Redesign changes it in a short chat; Download saves it and keeps a copy in **My Files** (web pages are kept in **Artifacts**). Nothing is made until a button is clicked.

## CI/CD and deployment

Every pull request to `main` runs CI on GitHub (client lint and build, server syntax check,
migrations on an empty MySQL, a smoke test of the running server). A merge to `main` then deploys
through a self-hosted runner on the app server, once that runner is installed and the repository
variable `DEPLOY_ENABLED` is `true`. Setup, the manual deploy and troubleshooting are in
[docs/DEPLOY.md](docs/DEPLOY.md); the deploy script, PM2 definition, nginx block and environment
template are in `deploy/`.

```bash
npm run check --prefix server    # every server file parses
npm run smoke --prefix server    # starts the server and checks health, auth refusals, the page
```

### Nightly answer review

Every night at 1:30 am (India time) Prism checks the previous day's answers (migration 019): automatic checks
(failed queries, empty answers, known rule breaks, figures not in the query results), then a model reads each
answer against its own query results and the rules. Answers it thinks are wrong go into Admin > Accuracy >
Reported answers; the day's mistakes become suggested rules in Admin > Accuracy > Nightly review, which change
nothing until a super admin approves them. About a cent per answer. A summary is emailed after each night's run
(to `review.email_to`, default vivek.singh@akanksha.org) when the `.env` has `SMTP_SERVER`, `SMTP_PORT`,
`SMTP_USERNAME` and `SMTP_PASSWORD`.

```bash
npm run review --prefix server -- --date 2026-12-09 --limit 10 --dry   # try it: prints findings, saves nothing
```

### Wrong-answer reports

A thumbs down asks what was wrong (a short list of reasons and "what should it have said?"), and a super
admin can mark any answer wrong from Admin > Questions. Both land in Admin > Accuracy > Reported answers
(migration 018), where a super admin writes the right answer and a reference SELECT, tests it, and adds the
question to the eval set. `npm run eval` then asks those questions too (cases `report-<id>`, tag `reported`;
`--no-saved` to leave them out).

### Grounding check

After each answer the server looks for every figure Prism wrote in the query results it actually got
(`server/src/numberCheck.js`, no model call, no cost). A figure it cannot find, such as a total added up
by hand or a misread value, is listed in a small note under the answer so the reader checks it. Years,
dates and whole numbers up to 12 are not checked. Setting `numbers.check` (Admin > Settings > Answers):
`everyone` (default), `admins`, `off`. Tests: `node server/src/numberCheck.test.mjs`.

It is a deterministic output guardrail. Other names for the same idea:

- **Faithfulness check** or **attribution check**: does every claim trace back to a source?
- **Hallucination detection**: catching figures the model made up.
- **Numeric fact verification**: the same idea limited to numbers, which is what Prism's check does.

### Answer accuracy (eval set)

`server/eval/cases.json` holds test questions with a reference SELECT that works out the right answer
from the live data. `npm run eval` asks each one through the real chat pipeline and checks the answer
(figures, tables used, whether it asked first, declined, or kept private data out). Model calls are paid,
about $0.05 a question; results go to `eval_runs` / `eval_results` (migration 015, Admin > Accuracy) and
to `server/eval/reports/`.

```bash
npm run eval --prefix server -- --reference-only        # free: checks every reference query still runs
npm run eval --prefix server                            # all cases, models chosen by the router
npm run eval --prefix server -- --tag raz --repeat 3    # one topic, each question 3 times
npm run eval --prefix server -- --case staff-attrition-2025 --model claude-sonnet-5-5 --effort low --label "try low effort"
node server/eval/score.test.mjs                         # the scoring rules themselves
```
