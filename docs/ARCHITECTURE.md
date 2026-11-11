# Architecture

## 1. Design goals

1. **Zero shared infrastructure with dev.** A developer running `DayFlow` locally (API on 5000, web
   on 8080, Postgres on 5433) and a tester running the full QA stack on the same machine at the same
   time must never collide, conflict, or share state.
2. **Black-box only.** QA never imports dev source as a library, never calls dev's Express `app`
   object directly (no `supertest(app)`), and never touches Postgres directly. Every test — API,
   web, or (later) mobile — talks to the system the same way a real client would: HTTP over the
   network, through the same reverse-proxy topology production uses.
3. **Disposable, not staged.** Nothing here is a long-lived shared environment. Every CI run (and
   every local run) stands the stack up from a pinned ref and tears it down after.
4. **Room for mobile without a rewrite.** The DayFlow mobile app has now been delivered (native
   Android/Kotlin/Compose — see the correction in §5) and talks to the *same* REST API this repo
   already tests. The layering below was chosen so that adding mobile testing was additive — a new
   top-level folder and its own tooling — not a restructure, and that held true even though the
   app itself turned out different from what was originally assumed.

## 2. System diagram

```
                                   dayflow-qa (this repo)
 ┌───────────────────────────────────────────────────────────────────────────┐
 │                                                                            │
 │   api/            e2e/                (mobile/ now lives as its own      │
 │   Vitest+fetch     Playwright          sibling project — see §5)          │
 │       │               │                        │                          │
 │       │        loads http://dayflow-qa.local:8280/  (see §4)             │
 │       │               │                        │ (future: same API,      │
 │       │               ▼                        │  driven by an installed │
 │       │      ┌──────────────────┐               │  Flutter app instead   │
 │       │      │  nginx (QA)       │               │  of a browser)         │
 │       │      │  host :8280       │◀──────────────┘                        │
 │       │      │  static + /api    │                                       │
 │       │      │  proxy            │                                       │
 │       │      └────────┬─────────┘                                        │
 │       │               │ proxies /api/*                                    │
 │       ▼               ▼                                                   │
 │  ┌─────────────────────────────┐        pinned, read-only checkout        │
 │  │  DayFlow API (Node/Express)  │◀───────  of DayFlow @ DAYFLOW_PINNED_REF │
 │  │  container port 5000          │        (built here, not run from dev's  │
 │  │  host :5100                   │         machine or dev's containers)    │
 │  └───────────────┬───────────────┘                                        │
 │                   │ pg (node-postgres)                                    │
 │                   ▼                                                       │
 │  ┌─────────────────────────────┐                                          │
 │  │  Postgres (QA-only)           │  db: dayflow_qa                        │
 │  │  container port 5432          │  host :5543                            │
 │  │  host :5543                   │                                        │
 │  └─────────────────────────────┘                                          │
 │                                                                            │
 │   All four boxes above are defined in docker-compose.test.yml, owned      │
 │   by this repo, brought up and torn down per test run.                    │
 └───────────────────────────────────────────────────────────────────────────┘
```

The API and nginx images are **built from** a pinned, read-only checkout of the `DayFlow` source
(see §3) — QA never runs a dev-maintained container image or a dev's already-running stack.

## 3. Where the app under test comes from

`DAYFLOW_PINNED_REF` at the repo root holds the exact tag/commit currently under test (started at
`v2.3.0`, matching the onboarding doc; currently a raw 40-char commit SHA — see
`docs/TECHNICAL_PLAN.md`'s Phase 0 note for why). `npm run checkout:dev-ref` (wraps
[scripts/checkout-dev-ref.mjs](../scripts/checkout-dev-ref.mjs)) does a shallow, read-only checkout
of `https://github.com/josephcjai/DayFlow.git` into `.dev-checkout/` (gitignored, never committed,
never pushed anywhere): `git clone --branch <ref> --depth 1` when the ref is a tag/branch name, or
`git fetch --depth 1 origin <sha>` + `checkout FETCH_HEAD` when it's a raw commit SHA (`git clone
--branch` doesn't accept one, even though GitHub will serve it directly by SHA). `docker-compose.
test.yml` then uses that checkout purely as a **Docker build context** — QA supplies its own
compose file, its own env vars, its own port mappings, and its own nginx config; nothing from the
dev repo's `docker-compose.yml` or `doc/DEPLOYMENT_LIGHTSAIL.md` is executed directly. Bumping the
pinned ref is a one-line change reviewed like any other change in this repo.

## 4. Port map — and why hostname matters as much as port

| Component | Container-internal port | QA host port | Dev's equivalent |
|---|---|---|---|
| Web/nginx entry point | 80 | **8280** | 8080 (`python -m http.server`) |
| API (Node/Express) | 5000 | **5100** | 5000 |
| Postgres | 5432 | **5543** | 5433 |

None of these collide with the dev defaults in the onboarding doc, so both stacks can run on one
machine simultaneously.

**The subtlety worth knowing before writing any Playwright test:** DayFlow's frontend picks its API
base URL by inspecting `window.location.hostname` — `localhost`/`127.0.0.1` resolves to a
hard-coded `http://localhost:5000/api`; anything else resolves to a same-origin relative `/api`
(proxied by nginx). That logic lives in dev's source and QA does not patch it (Ground Rule #1). If
Playwright were pointed at `http://localhost:8280`, the app would ignore port 8280 entirely and try
to call port 5000 directly — which QA does not expose under that name, by design.

**Resolution:** the QA web stack is addressed by its own hostname, not `localhost`. Add once, in
your hosts file:

```
127.0.0.1   dayflow-qa.local
```

<a name="local-hostname-setup"></a>Then `E2E_BASE_URL=http://dayflow-qa.local:8280` (already the
default in [.env.test.example](../.env.test.example)) makes the frontend take the *relative `/api`*
branch, nginx same-origin-proxies it to the API container, and QA's chosen ports are respected end
to end. This also happens to be the more production-faithful path to test (prod is exactly
"non-localhost hostname → relative `/api` behind nginx"), and it's what makes the proxy-level checks
in the regression checklist (rate-limit headers, CORS) actually meaningful rather than accidentally
bypassed.

Layer 1 (`api/`) tests are unaffected by any of this — they call `API_BASE_URL`
(`http://localhost:5100/api`) directly over HTTP and never load the frontend.

## 5. Mobile testing — superseded, see `mobile/docs/`

**This section originally assumed a Flutter app, tested with Maestro/Appium, reachable via the
same hosts-file redirect as web (§4).** As of 2026-11-11 the mobile app has actually been
delivered, and reading its real source shows all three of those assumptions were wrong:

- It is **native Android (Kotlin, Jetpack Compose)**, not Flutter — so Maestro/Appium are not the
  right tooling; AndroidX Test (UI Automator + Espresso, cross-app instrumented) is, since the app
  already ships those test dependencies unused.
- Its debug build's backend URL is a **hardcoded `10.0.2.2` IP literal** with no hostname-sensing
  logic, unlike this web app's `window.location.hostname`-based approach — so the hosts-file trick
  this doc describes in §4 has no equivalent on mobile, and the one port it can reach (443) is
  already bound by `dayflow-web-prod`, ruling out host-side redirection entirely. A different,
  guest-side (inside the emulator only) network isolation technique is required.

Given how substantially different the real problem turned out to be, mobile QA now has its own
fully separate documentation tree rather than a subsection here: see
**[`mobile/docs/ARCHITECTURE.md`](../mobile/docs/ARCHITECTURE.md)**,
**[`mobile/docs/NETWORK_ISOLATION.md`](../mobile/docs/NETWORK_ISOLATION.md)**, and
**[`mobile/docs/GROUND_RULES.md`](../mobile/docs/GROUND_RULES.md)**. The one idea from the original
note that *did* hold up is still true and is restated there: the mobile app talks to the same REST
API this repo already tests, so `api/` and `shared/`'s contract fixtures double as mobile's backend
coverage rather than being reinvented.

`mobile/` is a fully independent sibling project under this repo (its own Gradle build, own
dependencies, own lifecycle scripts) — not a module of the web stack described in §§2-4 above, and
not sharing CI, ports, or tooling with it. See [`mobile/README.md`](../mobile/README.md) for why
that separation matters.

## 6. Environments this repo can target

| | Frontend | API base | DB |
|---|---|---|---|
| QA local/CI (this repo) | nginx (QA), `dayflow-qa.local:8280` | relative `/api` via nginx → API :5100 internally | Postgres :5543, db `dayflow_qa` |
| Dev local (reference only, never touched) | `python -m http.server 8080` | `http://localhost:5000/api` | Postgres :5433 |
| Production (reference only) | nginx static root | same-origin `/api` | Postgres on the Lightsail instance |

QA's job is to validate the app the same way the **Production** row works (nginx + relative `/api`)
using an isolated copy of the topology — not to reproduce the **Dev local** row, which is a
convenience setup for app developers, not a test target.
