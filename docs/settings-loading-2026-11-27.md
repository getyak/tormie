# Settings loading — November 27, 2026

Status: local implementation, targeted synthetic checks and independent review. Final native and repository verification is queued. No service deployment or installed-app replacement.

## Confirmed bottleneck

The common Web/Mac Settings controller waited for configuration, session identity, onboarding and local guide recovery together before displaying Account. Opening Privacy then started another request after that barrier. Reopening the active controller reset its state and repeated the basic requests. Switching back to Account inside Settings was already immediate.

The comparison uses main revision `ff02e21e9b742efd97b7838473e2d53109d5226f`, a temporary SQLite HTTP service, a newly created synthetic identity, and the actual Mac request adapter, account synchronization and account API handler. It reads no existing notes or private accounts and invokes no model. Timing ends when the required DOM content or enabled permission controls are available; it is not a physical display or production percentile measurement.

A controlled slow-service condition delays session reads by 120 ms, configuration by 240 ms, onboarding by 900 ms and Privacy by 350 ms. Separate successful HTTP timings establish which response is on the critical path. Each cell below is one sample in the named engine; queue and host load can affect these values.

| Mac adapter path | Chromium before → after | WebKit before → after |
| --- | --- | --- |
| First Account content | 922 → 130 ms | 944 → 136 ms |
| Reopen active Account while guide remains pending | 933 → 16 ms | 950 → 16 ms |
| Close and directly reopen Privacy | 1,316 → 401 ms | 1,335 → 368 ms |
| Revisit Privacy within Settings | 366 → 383 ms | 422 → 382 ms |

The Web comparison has the same shape: first Account content fell from 910–1,012 ms to 135–152 ms, and close/reopen Privacy from 1,301–1,316 ms to 366–383 ms in the controlled condition. The ordinary undelayed local service does not establish a comparable stable performance improvement on this shared host. Privacy revisits deliberately continue to wait for an authoritative response.

## Implemented behavior

- Basic resources render independently. Account waits for its owned session response. Privacy, Devices and available Library settings can request their own data without waiting for the guide or configuration.
- Same-identity opens join unfinished basic and Privacy reads. An already displayed account remains visible while a subsequent completed load revalidates in the background. Explicit Retry/refresh refetches the resources. There is no persistent response cache or cross-controller Privacy cache.
- Background completions preserve an active password form, edited Privacy choices, deletion/device confirmations and typed developer access input. Explicit navigation still renders the selected page. Existing draft storage and the outer desktop workspace remain in use.
- Password, guide and provider-link writes invalidate conflicting basic reads; old responses cannot overwrite newer confirmed state. Privacy writes retire pending Privacy reads. An uncertain permission write rereads current permissions, preserving only explicit edits to the same disclosure version.
- Privacy controls stay disabled during revalidation. A failed or wrong-owner response removes the old controls. A changed disclosure requires review. Identity, origin, workspace or generation changes retire the controller's old state; close/dispose rejects delayed completions.

After Save preferences, capture defaults, service authentication policy, backend code and native installation state are outside this change.

## Verification

Failing-first browser regressions demonstrated the account barrier, uncertain-write permission recovery and both review races. Additional safety regressions cover failed Privacy revalidation. The tests cover Chromium and WebKit, request coalescing, early navigation, active revalidation, typed-password preservation, account generation replacement, write invalidation and explicit cross-section navigation.

`npm run check` passed before the final review adjustments. Targeted Chromium/WebKit Settings, privacy, record and developer-access groups passed. The final combined repository suite is still queued; it is not claimed as passing. Two independent review findings were reproduced and fixed; final review found no remaining material issue. Native renderer evidence and final suite counts are recorded separately from these browser timings.

The registered QA profile pointed to a different service from current production, so production credentials were not read and no production latency claim is made. The initial managed native launch was refused by the shared storage audit because existing artifact measurements were incomplete. The final queued job rechecks that same resource gate before using a registered external artifact directory and native UI/QA locks; the global audit was not changed. Planned native checks include a diagnostic renderer and a separate debug App with a unique bundle ID, data directory and Keychain namespace, with installation disabled. They do not launch or replace the owner's installed Tormie. A failed resource gate will leave these checks explicitly blocked.
