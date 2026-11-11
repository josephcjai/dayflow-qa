# DayFlow Mobile QA

This folder is the home for everything related to testing the **DayFlow Android app**. It is a sibling of the web QA work that already lives at the root of this repo (`api/`, `e2e/`, `docs/`) — not a subdirectory of it, and not sharing any of its tooling, dependencies, config, or CI.

## Why this is a separate track

The web QA stack is Node.js/TypeScript/Playwright, driving a browser against an HTTP server. The mobile app is a native Android (Kotlin, Jetpack Compose) binary, driven by the Android instrumentation framework (Gradle, JVM 17, AVDs). These are different runtimes, different package managers, different CI jobs, and different failure domains. Folding mobile test code into the same `package.json`/`node_modules`/Playwright config as the web suite would create exactly the kind of cross-contamination risk the user asked to avoid — a bad mobile dependency breaking a web `npm install`, a shared `.env` leaking the wrong base URL into the wrong suite, or a mobile CI job accidentally triggering web test infrastructure. Keeping `mobile/` as a fully independent root-level project (own Gradle build, own `.gitignore` entries, own lifecycle scripts) means the two suites can be deleted, upgraded, or broken independently with zero blast radius on each other.

This mirrors the original intent already on record in this repo (see `docs/ARCHITECTURE.md` and the root `README.md`), written before the mobile app existed, which reserved a `mobile/` folder for exactly this purpose. What has changed since that placeholder was written is the **facts on the ground**: the delivered app is native Android (Kotlin/Compose), not Flutter, which changes the toolchain recommendation. That correction is explained in detail in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Status

**Documentation phase — no test code yet.** Per instruction, this round produces the strategy/architecture/design documents only. Implementation (the actual Gradle harness, AVD automation, and test suites) is a separate, subsequent phase that should only start after these documents are reviewed.

## Start here

Read in this order:

1. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — what was actually delivered, how the QA system is shaped, why each tooling choice was made.
2. [`docs/GROUND_RULES.md`](docs/GROUND_RULES.md) — the non-negotiable constraints this QA track operates under (mirrors the web `docs/GROUND_RULES.md`, adapted for Android).
3. [`docs/NETWORK_ISOLATION.md`](docs/NETWORK_ISOLATION.md) — the single hardest technical problem in this whole effort (the app's backend URL is hardcoded, and the one host port it can reach is already occupied by the dev stack) and the reasoned solution.
4. [`docs/TECHNICAL_PLAN.md`](docs/TECHNICAL_PLAN.md) — the phased build-out plan, test pyramid, and "done when" criteria for each phase.

## Quick facts about the delivered app (verified by reading the actual source, not the dev team's docs)

| Fact | Value |
|---|---|
| Platform | Native Android, Kotlin, Jetpack Compose (Material 3) |
| Package / applicationId | `com.dayflow.app` |
| Min / Target / Compile SDK | 26 / 35 / 35 |
| Architecture | Clean Architecture (Presentation/Domain/Data), Hilt DI, Room (offline-first), Retrofit/OkHttp |
| Debug backend URL | hardcoded `https://10.0.2.2/api/` (no QA/staging variant, no hostname-sensing) |
| Debug TLS behavior | trust-all `X509TrustManager` + always-true hostname verifier (debug builds only) |
| Release backend URL | real production (`https://dayflowlive.com/api`), normal TLS validation |
| Existing test scaffolding | `androidx.test`, Espresso, Compose UI Testing dependencies are already declared in `mobile/app/build.gradle.kts` but unused — no test files exist yet |
| Dev team's own roadmap | `docs/MOBILE_APP_ROADMAP.md` (dev repo) lists Milestone 5 ("QA Testing, Store Signing & Android Production Release") and Test Gate 8 ("Final user sign-off") as explicitly open — this QA engagement is the expected next step |
