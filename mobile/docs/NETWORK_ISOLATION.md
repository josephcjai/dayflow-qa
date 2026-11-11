# Network Isolation for Mobile QA

This document exists on its own (rather than folded into `ARCHITECTURE.md`) because it is the single hardest and highest-stakes problem in this whole engagement: the user's explicit, repeated requirement is that QA testing must never disturb the dev environment, and the mobile app's networking setup makes that non-trivial in a way the web app never did. This document states the problem precisely, rules out the approaches that don't work (with reasons), and lays out the recommended approach and its limits.

**Status: the design in §4 is empirically validated, not just proposed.** It was proven twice — once in Phase 0 with a stub listener, and again in Phase 1 with the real QA backend stack (including a real TLS handshake, not just plaintext bytes) — see `TECHNICAL_PLAN.md`'s Phase 0 and Phase 1 validation logs.

**Operational lesson from Phase 1, worth internalizing before relying on this mechanism again:** the redirect's correctness depends entirely on nothing else holding the destination port on the host. A Phase 0 PoC script's own cleanup (`kill "$STUB_PID"`) silently failed to actually kill its background listener — a backgrounded process's PID, captured via `$!` in one shell invocation, doesn't reliably map to anything killable from a separate, later invocation on this platform (the same root cause behind a PID-tracking bug already found and fixed in `avd-teardown.sh`) — and Windows + Docker Desktop's WSL2 port-forwarding tolerated a second raw process binding the *same* host port the real backend's container was also mapped to. The result was connections racing unpredictably between a long-dead stub and the real nginx container, producing confusing, inconsistent TLS failures that looked at first like a fundamental flaw in the redirect mechanism itself and took real packet-capture evidence (`tcpdump` on the guest) to correctly attribute. **Before trusting a redirect to a given port, verify nothing else is already listening on it** (e.g. `netstat -ano | grep ":<port>"` on Windows) rather than assuming a prior script's own teardown succeeded.

## 1. The problem, precisely

Reading `mobile/app/src/main/java/com/dayflow/app/di/NetworkModule.kt` directly shows the debug build's Retrofit client is constructed with:

```kotlin
baseUrl = "https://10.0.2.2/api/"
```

No environment variable, no `BuildConfig` field, no hostname-sensing logic — a literal, hardcoded string. `10.0.2.2` is not a DNS name; it is the Android emulator's fixed QEMU/SLIRP NAT alias that every AVD resolves to the **host machine's** `127.0.0.1`. This is fundamentally different from how the web app's QA setup already works:

- The **web** app senses `window.location.hostname` at runtime and the QA harness only needs to make a hostname resolve to the right place (a hosts-file entry), because the app's own code already adapts its target based on what hostname it was loaded from.
- The **mobile debug build** has no equivalent sensing logic. It always means "port 443 on whatever machine is running the emulator." There is no hostname to redirect, and the literal IP+port pair cannot be remapped via a hosts file (hosts files map names to addresses, not addresses to other addresses, and `10.0.2.2` is already an address).

Compounding this, `docker-compose.prod.yml` in the dev repo shows the dev team's own `dayflow-web-prod` container already binds host port 443 on all interfaces:

```yaml
ports:
  - "80:80"
  - "443:443"
```

So even if QA could intercept the destination, **the one port the app will ever talk to (443) is already permanently occupied by the dev's own production-simulation stack.** QA cannot bind a second service to host port 443 — that would be a collision with, and a disturbance of, the dev environment, which is exactly what's forbidden.

## 2. Why the web approach doesn't transfer, explicitly

| | Web | Mobile debug |
|---|---|---|
| What the app targets | hostname, sensed at runtime | hardcoded IP `10.0.2.2`, no sensing |
| Redirection mechanism available | hosts-file entry (name → QA's own IP) | none — there is no name to remap |
| Target port | whatever QA's reverse proxy listens on, chosen freely | always 443 (hardcoded into the base URL string), and host port 443 is already taken |
| TLS trust | QA's self-signed cert needs no special handling because... | ...debug builds already disable all cert/hostname validation (see §5) — same convenient property, for a different reason |

The conclusion is that **host-side** redirection (anything done on the machine running the emulator, outside the emulator's own guest OS) cannot work here without colliding with the dev stack's existing port binding. The redirection has to happen **inside** the emulator's own network namespace, before the traffic ever reaches the host's shared network stack.

## 3. Approaches considered and ruled out

- **Host-side port forwarding / proxy on 443**: impossible without unbinding or colliding with `dayflow-web-prod`'s existing binding on all interfaces. Ruled out — this is precisely the kind of host-level change to the dev environment the engagement must avoid.
- **`adb reverse` / `adb forward`**: these map a *guest* port to a *host* port (or vice versa) but don't rewrite the destination of outbound guest traffic already addressed to `10.0.2.2:443` — they solve a different problem (exposing a host-run service at a guest-chosen port) and don't help redirect traffic the app itself is unconditionally sending to a fixed address.
- **Editing the emulator's QEMU network config** (e.g., `-netfilter`/slirp options) to remap `10.0.2.2` to something else: would redirect *all* guest traffic to the host, including ADB's own control channel and other system traffic, and is far more invasive and fragile than scoping the redirect to just the one port the app uses.
- **Hosts-file-style tricks inside the guest** (`/etc/hosts`): no effect, because the app never does a DNS lookup — `10.0.2.2` is used as a raw IP literal, so there's no hostname resolution step to intercept.
- **Asking the dev team to change the port before this round of testing**: would require an app-code change mid-engagement; acceptable as a *future recommendation* (see §7) but not something QA can wait on or request as a prerequisite to writing this document.

## 4. Chosen approach: guest-side `iptables` DNAT inside a QA-owned, rootable AVD

Redirect only the **destination port** of outbound traffic that's already headed to `10.0.2.2:443`, and do it entirely inside the emulator guest's own Linux network stack — never touching the host's networking at all.

Mechanism:

1. Use a **"Google APIs" (not "Google Play") system image** for the QA-owned AVD. Only this image type ships a `userdebug` build that permits `adb root`; "Google Play" images are production-signed and cannot be rooted. (`ARCHITECTURE.md` §6 covers why this has no meaningful effect on test fidelity for this app.)
2. `adb root` into the AVD, then apply a guest-side `iptables` NAT rule equivalent to:
   ```
   iptables -t nat -A OUTPUT -p tcp -d 10.0.2.2 --dport 443 -j DNAT --to-destination 10.0.2.2:<QA_PORT>
   ```
   This rewrites only the **port** (not the IP — `10.0.2.2` still correctly resolves to the host from the guest's point of view), and only for traffic destined to port 443. Everything else — ADB's own channel, DNS, any other traffic — is untouched.
3. A QA-owned backend/reverse-proxy listens on the host at `<QA_PORT>` (e.g. 8543), bound to loopback/the emulator's NAT interface only, entirely independent of the port the dev stack already owns.
4. Because the rule lives **inside the disposable AVD's own guest OS**, it disappears when the AVD is wiped/recreated, and it has zero effect on the host's real port 443 or any other guest. This satisfies the "disposable, not staged" principle from `ARCHITECTURE.md` §1 directly — the redirect is as ephemeral as the AVD itself.

This is the direct conceptual analog of the web suite's hosts-file trick: both are "make the app, unmodified, land on QA's own backend instead of whatever it would normally reach" — just applied at the layer the mobile app's hardcoded-IP design actually permits.

## 5. Why the TLS trust question turns out to be moot (with a caveat worth flagging)

Initial concern: wouldn't QA's self-signed backend certificate fail TLS validation when the app expects to talk to a real server? Reading `NetworkModule.kt`'s debug configuration resolves this before it becomes a problem: **debug builds already install a trust-all `X509TrustManager` (accepts any certificate chain) and an always-true hostname verifier.** This is clearly a deliberate developer-convenience choice for working against a local, self-signed emulator backend — and it means QA's own self-signed certificate on the redirected port needs no special trust installation, no custom CA, nothing extra. The debug app will accept it exactly as readily as it accepts anything else.

**Worth flagging to the dev team, separately from QA's own use of this fact**: a trust-all TLS configuration is a real security smell if it ever ships in a debug APK that leaves a controlled environment (e.g., shared informally for testing, or if a build-type check is ever misconfigured) — it would accept a real man-in-the-middle's certificate without complaint. This is not a QA action item and changes nothing about the plan above, but it's a legitimate, low-effort-to-fix observation worth including in a findings report once mobile testing begins, the same way the web QA reports have surfaced findings outside the immediate test scope when something concerning was noticed along the way.

## 6. What this means for release-build testing

The release variant has a completely different network profile: real `https://dayflowlive.com/api`, normal certificate and hostname validation. The guest-side DNAT technique above does not — and should not — apply to it, because:
- rewriting traffic destined for a real, publicly-trusted hostname would require either a trusted cert QA doesn't have for that hostname, or disabling cert validation in a build variant that's supposed to represent exactly what ships to users (defeating the purpose of testing it).
- the release variant's code path, apart from the base URL and TLS trust config, is otherwise identical to debug (same UI, same domain logic, same Room schema) — so the functional surface is already covered exhaustively by the debug-variant suite running through the redirected QA backend.

Release-build QA is therefore scoped deliberately narrowly: **non-destructive, read-only smoke checks against the real production API** (login with a QA-owned test account, read-only schedule/habit fetches) — never anything that mutates production data, exactly mirroring how the web QA engagement already treats production as reference-only. This also directly serves the "never disturb the dev/production environment" requirement: there is no safer way to validate a release build's real-world network path than a read-only check against the real thing, and no good reason to invent a riskier one.

## 7. Recommendation to the dev team (not a QA action item — a suggestion for a future app change)

The entire complexity in this document exists because the debug base URL is a hardcoded literal with no QA-facing override. A low-effort, low-risk change on the app side would remove the need for any of the guest-side networking trickery in future rounds:

- Make the debug base URL configurable at build time — e.g., a `BuildConfig` field populated from a Gradle property or `local.properties` entry (`QA_BASE_URL=https://10.0.2.2:8543/api/`, defaulting to today's hardcoded value when absent so normal developer workflow is completely unaffected).
- This is the same shape of fix already proven out on the web side, where the app senses its own host context rather than assuming one fixed target — applying the same philosophy to mobile would let QA point the app at an isolated backend with a one-line Gradle property instead of root-level `iptables` surgery inside a disposable emulator.

This recommendation does not block or change the plan in §4 — it's a "this would make all future rounds simpler" note for the dev team to consider, not a dependency for this engagement to proceed.
