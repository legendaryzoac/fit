# fit — training & recovery tracker

**Live:** [fit.zackwithers.com](https://fit.zackwithers.com) — tap **"Explore the
live demo"** on the login screen to walk through the whole product on synthetic
data. No account needed.

`fit` is a personal replacement for the WHOOP app. It pairs recovery
dashboards (HRV, resting heart rate, sleep), fed by the WHOOP API, with the
training half that consumer apps rarely do well: an offline-capable gym
logger, an interval timer for speed and cardio work, analytics that connect
training load to recovery, and an AI coach that plans the day with you.

It is invite-only (a handful of friends) and built to run on AWS always-free
tiers for effectively **$0/month**.

## Contents

- [Features](#features)
- [How the coach works](#how-the-coach-works)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Development](#development)
- [Deploying](#deploying)
- [Cost](#cost)
- [Milestones](#milestones)

## Features

### Coach

The home screen greets you and asks one short question — *"Which wall
today?"* — then works out the answer with you. The coach can:

- plan the day: session, warm-up, cool-down and wind-down;
- reshape that plan when you are short on time, run down, or working around
  an injury;
- train you without a block: ask for a workout on whatever day suits you and
  it composes one from the muscles that are rested (about 48 hours since
  they were last trained) and short of their week, your focus muscles first;
- build a second lift on a day one is already logged, when you ask for it
  (chest in the morning, legs at night): never the same muscles twice in a
  day, and the card carries the caveats that come with a double day;
- build multi-week training blocks by talking them through, with cardio
  days (steady runs, tempo, intervals, sprints) laid out around the lifting;
- iterate on a plan with you: after proposing a block it offers likely
  tweaks, and any new fact (a trip, a race, an injury, a lift that hurts)
  sends the block back revised. Changes to the running block keep its start
  date and logged weeks, so progression carries on.

It runs on the cheapest current Claude model. What makes it trustworthy is
that it only *proposes*: every plan and block is checked by the progression
engine (volume landmarks, the per-session cap, the exercise catalog) before
you see it, and a block it builds opens in the same editor as one you lay out
by hand. See [How the coach works](#how-the-coach-works).

### Recovery

Daily HRV, resting HR and recovery trends plotted against rolling baselines,
plus sleep-stage breakdowns and sleep performance, all ingested from WHOOP.

### Workout logger

- **Active sessions in the RP style** — check off each set; empty rows show a
  "ghost" of last time's numbers, and checking an empty row means "same as
  last time". Previous sets autofill.
- **Set and rest timing** — the session bar shows two clocks: the current
  set or rest, and total time. Ticking a set off starts rest; *Start set*
  ends it. Each exercise has a rest target (longer for heavy barbell lifts)
  that beeps and buzzes when reached. Each set keeps its own time and the
  rest before it. It is off by default: *Settings → Set and rest timing*
  turns it on, timer splits included; *Rest alerts* turns off just the
  beep and buzz.
- **Templates** — save and reuse session layouts.
- **Offline-first** — drafts live in localStorage and survive a dead phone
  battery mid-workout; writes are local-first and replay through an offline
  queue when the connection returns.
- **Past sessions** — forgot to log one? *Log → Add past session*. A block day
  is planned as of the date it happened and counts toward that week, without
  disturbing anything live.

### Interval timer

A full-screen countdown for speed and cardio sessions with color-coded
warm-up / work / rest / cool-down sections, pause and skip, and audio plus
vibration cues. It is timestamp-based, so it never drifts. With set and
rest timing on, *Start set* on a rest begins the next interval early, and the saved session records
how long each section actually took. The cardio stopwatch has a Work/Rest
toggle that saves each split. Cardio sessions
finish into a summary with mileage and a link to the matching WHOOP workout.

### Analytics

- Strain vs. recovery overlay
- Per-exercise estimated 1RM (Epley) trends and PRs
- Weekly tonnage by muscle group
- Sprint-time progression
- Heart-rate zone mix
- Bedtime consistency
- Run pace vs. heart-rate efficiency
- Recovery by weekday

### Demo mode

A deterministic synthetic-data engine implements the entire API surface
client-side, behind the same interface the real API uses. It runs in a
namespaced storage sandbox, so it can never touch real data.

## How the coach works

```
Browser                                   api Lambda               Anthropic
───────                                   ──────────               ─────────
snapshot of today  ─┐
(engine-computed)   ├─ POST /api/agent ─▶ pins model, system  ───▶ claude-haiku-5-5
what you said      ─┘   {messages}        prompt, tools, budget ◀─ text + tool calls
        ▲                                        │
        └──── runs the tool calls ◀──────────────┘
              against the engine;
              loops only if it must
```

**The model proposes, the engine disposes.** The coach's tools
(`set_day_plan`, `propose_block`, `get_exercise_history`, `log_checkin`,
`remember`, `set_focus`, …) run in the browser, where the data and the
engine already live. A day plan can only reference things the app already knows how to
start, and a block is validated against the volume landmarks documented in
[`PROGRESSION.md`](PROGRESSION.md). Anything that fails validation goes back
to the model as an error to fix; anything that was clamped is shown on the
card. Nothing starts, and no block is saved, without a tap from you.

**Training without a block.** Without a block the snapshot carries, per muscle,
when it was last trained and with what, its sets this week against a target,
the room left before the weekly maximum, and whether it has had its rest
(two calendar days and at least 40 hours).
The coach composes a session from that by default and uses a template only
when you name one. Tell it which muscles to bring up (three at most) and it
keeps them with `set_focus`; you can change them under Settings, Coach. If a
composed session trains a muscle that is not yet rested, the card says so.

**Front-loaded, so it is cheap.** The research digest and tool list form a
fixed, cached prompt prefix. Each message carries a compact `<state>`
snapshot computed by the engine — today's session with targets, weekly sets
per muscle with their zones, readiness, flags — so most turns need only one
model call. Between turns the conversation is stored as plain text, so
nothing on the device depends on the prompt or model version. A turn costs
about a tenth of a cent.

**Guard rails live on the server.** The Lambda owns the model id, system
prompt, tool list and output cap. It rebuilds the conversation block by block
before forwarding it, and holds each account to a daily budget of calls and
input tokens, counted in DynamoDB.

**It works without the model.** The demo, offline use, and a stack with no
API key all fall back to a rules-only coach built into the app. It speaks the
same tool format, so the cards and engine checks are identical.

## Architecture

```
WHOOP strap ──> WHOOP app/cloud ──webhook──> Lambda (fn URL, HMAC-verified) ──┐
                       │                                                      ▼
                       └───────nightly EventBridge──> sync Lambda ──> DynamoDB single table
                                                          │           (wearable-agnostic
                                                          ▼            entities, USER#-keyed)
                                                      S3 raw archive        │
                                                                            ▼
Browser (React PWA) <──CloudFront── S3 static site          api Lambda (fn URL + OAC)
        └────────────── /api/* behavior (OAC-signed) ──────────────┘
```

| Layer | Details |
|---|---|
| **Frontend** | React 19 + Vite + Tailwind 4 PWA. Service-worker precached; Recharts is lazy-loaded off the critical path (~100 KB gzipped first load). |
| **API** | A single Lambda behind a CloudFront `/api/*` behavior with an OAC-signed function URL. Cognito JWTs are verified in-function and carried in `x-authorization`, because OAC signing owns the real `Authorization` header. Requests with a body carry `x-amz-content-sha256`. |
| **Ingestion** | Per-user WHOOP OAuth with rotating token refresh. Webhooks arrive on a dedicated public function URL (WHOOP can't sign OAC payload hashes), so HMAC is the auth. A nightly reconciliation re-pulls 14 days per connected user, and raw vendor JSON is archived to S3 for future reprocessing. |
| **Data** | DynamoDB single table: a `USER#<id>` partition with ISO-dated sort keys (`SLEEP#`, `RECOVERY#`, `CYCLE#`, `SESSION#`, `WORKOUT#`, `TEMPLATE#`, `EXERCISE#`), so every dashboard query is a key range. Editing a workout's start time moves its rows transactionally. |
| **Infra** | Everything is AWS CDK (TypeScript) in one stack, including the GitHub Actions OIDC deploy role. |

## Repository layout

An npm workspaces monorepo:

| Path | What's in it |
|---|---|
| `web/` | The React PWA, including the progression engine and the built-in coach |
| `api/` | Lambda handlers: the API, WHOOP sync, and the webhook receiver |
| `infra/` | The CDK stack |
| `PROGRESSION.md` | How the auto-progression engine decides what to recommend, with sources |

## Development

```sh
npm install
npm run dev      # Vite dev server (proxies /api to production)
npm run build    # typecheck + production build
npm run lint     # oxlint over web/
npm test -w web  # unit tests for the coach's engine checks
npm run synth    # synthesize the CDK stack to validate infra
```

## Deploying

Every push to `main` (i.e. every merged PR) runs `.github/workflows/deploy.yml`:

- **Infra** (`infra/`, `api/` or `package-lock.json` changed since the last
  successful deploy) runs `cdk deploy` in the `production` GitHub environment,
  which waits for a required reviewer to approve it. Uses the
  `fit-github-infra-deploy` role, which can only assume the CDK bootstrap roles.
- **Web** then builds the PWA and syncs it to S3 in about 30 seconds. It runs
  straight away when infra is unchanged, and is skipped if the infra deploy
  fails or is rejected.

PRs that touch infra get a `cdk diff` against the live stack posted as a
comment (`.github/workflows/infra-diff.yml`), updated on every push, so changes
can be checked before merging. It uses the read-only `fit-github-diff` role,
which can only read this stack's template.

`npm run deploy` still works locally. Run *Actions → Deploy → Run workflow*
with "deploy infra" ticked to force a CI infra deploy.

### Enabling in-app bug reports

*Settings → Report a bug* files a GitHub issue on this repository with the
app version (commit SHA), device, browser and settings attached, labelled
`bug`, `user-report` and `area: <where>`. To let the API file issues, create
a fine-grained personal access token scoped to this repository only, with
**Issues: Read and write**, and store it once:

```sh
aws ssm put-parameter --type SecureString \
  --name /fit/github/token --value github_pat_...
```

Until that parameter exists (and always in the demo), the form opens
GitHub's own new-issue page prefilled instead. Each account may file
`BUG_DAILY_LIMIT` reports a day (default 10). The repository is public, so
the form says so next to its *Include my email* switch; reports also carry
a short hashed account ref so reports from one person can be grouped.

### Enabling the live coach

After the first `npm run deploy`, store an Anthropic API key once:

```sh
aws ssm put-parameter --type SecureString \
  --name /fit/agent/anthropic-api-key --value sk-ant-...
```

Until that parameter exists, `/api/agent` answers `503` and the app uses the
built-in rules-only coach.

Optional Lambda environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `AGENT_MODEL` | `claude-haiku-5-5` | Model the coach runs on |
| `AGENT_EFFORT` | `medium` | Effort level passed to the model |
| `AGENT_DAILY_CALLS` | `150` | Per-account daily call budget |
| `AGENT_DAILY_INPUT_TOKENS` | `2,000,000` | Per-account daily input-token budget |
| `AGENT_STRICT_TOOLS` | on | Strict tool schemas; set to `0` to turn them off |

## Cost

At friends-and-family scale the AWS bill is a rounding error:

- CloudFront — 1 TB/month free
- Lambda — 1M requests/month free
- DynamoDB — pennies, pay-per-request
- Cognito — free under 10k monthly active users
- EventBridge and S3 — negligible

The coach is the one metered part: Claude Haiku 5.5 at $0.10 / $0.50 per
million input / output tokens. A turn is roughly 4k cached prefix tokens,
1.5k tokens of fresh state, and under 1k out — about a tenth of a cent. The
daily per-account cap bounds the worst case at pennies.

## Milestones

- [x] **M0 — Infrastructure:** subdomain, CDK stack, OIDC CI deploy
- [x] **M1 — Accounts & authenticated API:** invite-only Cognito, login, DynamoDB
- [x] **M2 — Ingestion:** WHOOP OAuth, webhooks, nightly sync, full-history backfill
- [x] **M3 — Recovery dashboard:** RHR/HRV/sleep trends with rolling baselines
- [x] **M4 — Workout logger:** offline-capable sessions, templates, interval timer
- [x] **M5 — Training analytics:** e1RM, volume, PRs, zones, load vs. recovery
- [x] **M6 — Portfolio polish:** public demo mode, code-splitting, docs
- [x] **M7 — The coach:** agent-centred home, day plans and blocks built in
  conversation and validated by the engine; monochrome palette with a
  dark-blue accent
