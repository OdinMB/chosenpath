# Follow-up: owner alerts with ntfy push (2026-12-08)

Branch: `claude/project-thread-uyatkn`. Plan: the owner-approved brief in the coordinator's scratchpad (not in this repository), built with the `add-ntfy` recipe. Commits: see the implementer's summary to the coordinator (code first, then the docs in a commit of their own), all unpushed.

The owner, Odin, approved the plan and settled the defaults ("Odin's decision"): every problem kind on at priority 4, the crash and the content filter keeping severity "critical" for the cap exemption and the tag; every sign of use on at priority 2; the spend alert at 80% and image failures as a warning.

ashoka-engineering not loaded: plan-decisions, adr, project-context, arch-overview. So no ADR was written, the plan's header was not changed and the plan was not archived (it lives outside the repository). The brief asked for the documentation in the same change, so `.context/owner-alerts.md` (new), the `CLAUDE.md` link line and the edits to `deployment.md`, `security.md`, `storage.md`, `api.md` and `content-safety.md` follow this repository's own conventions (a topic file in `.context/`, one link line in `CLAUDE.md`). They sit in a commit of their own, so the coordinator can drop or redo them if the plugin's rules should have held.

## Decisions to Review

- No ADR entries: the `adr` skill was not loaded and the repository keeps no ADR log. The decision the recipe asks an ADR for is the "Decision" section of `.context/owner-alerts.md` (context, decision, why ntfy, consequences). The implementer's own choices are under **Controversial Decisions**; none changes the behaviour the owner settled.

## Controversial Decisions

Choices the implementer made where the plan said something else, or nothing:

- **Several stories at once: the client says so.** `CreateStoryFromTemplateRequest` gained an optional `severalStoriesCount`, sent only with the first start of a batch (`startRequestAt` in `useMultiStoryCreation.ts`). The server reads it only from a signed-in request whose story was created, and only when it is 2 to 12 (`severalStoriesCountFrom`), then raises `several_stories_started` once. The alternative, the server guessing a batch from close starts, would need state and still guess. A client could lie about the count; the worst it gets is a wrong number in the owner's drawer, within the public kind's cap of 20 a day.
- **The several-stories alert names a World by title only when it is Published**; any other is "an unpublished World", because a private or draft World's title can be personal.
- **Notices is the last admin tab.** Its unseen badge comes from one count per admin navigation, with no polling: a failed poll would repeat the API client's error toast every interval.
- **`ContentFilterService` raises the alert only as the production filter.** Its constructor takes `{ alertOwner }`, which defaults to true only when no classifier is injected, so the text eval's filter check (which brings its own classifier) raises nothing and can't push to the owner's phone.
- **The image alert sorts out content refusals by the error alone** (`analyzeImageGenerationError(error)` without the prompt), so the prompt never enters the alert path. `CONTENT_POLICY` and `COPYRIGHT` raise nothing.
- **The turn alert fires where a `moveStoryForward` operation fails for good** (`GameQueueProcessor.handleOperationError`, after `TURN_RESENDS`), and covers both a failed write and a failed store-or-send (`TurnDeliveryError`), told apart in the message by class only.
- **"Ceiling reached" is raised inside `spendLedger.isOverCeiling`**, the one place the ceiling turns a start or an image away, insert-only per bucket and UTC day, with an in-process memo so a refused flood doesn't query the database each time. **"Near the ceiling"** is raised where a call is booked: `addSpend` now returns the bucket's new total (`RETURNING usd`), and the alert fires on the booking that crosses 80% (`SPEND_NEAR_SHARE`).
- **The two "critical" kinds push past the daily cap but at priority 4**, as the owner decided; the recipe's default for critical is 5.
- **`server/env.example` is new and holds only the `NTFY_*` variables.** The existing template, `server/.env-sample`, can't be read by agents (its name starts with a dot), so it was neither read nor edited. See **User Input Needed**.
- **`client/src/page/static/Privacy.tsx` is unchanged.** Alerts carry no personal data by rule and by test (`publicAlertPrivacy.test.ts`), so ntfy receives none: no feedback text, address, name, id or story text. If the owner wants every third-party service listed regardless, ntfy (and Google's push delivery on Android) would be the line to add.
- **The hermetic harness keeps `NTFY_*` out of the server it starts** (`harness/lib/guard.mjs`, `SERVER_CONFIG_NAMES`), so a developer's `server/.env` can't make a harness run push to the owner's phone.
- **`AdminLink` (`client/src/admin/notices/AdminLink.tsx`)** is an `<a href>` with `navigate()`, the codebase's pattern: React Router's `Link` hits the React 18/19 type clash noted in the 2026-10-26 follow-up.
- **The unseen badge lives in the shared `Tabs` component** (`TabBadge`, an optional `badge` on an item), with screen-reader text ("3 unseen notices"), rather than a one-off in `AdminHeader`.
- **Failure reasons are short classes or codes** (`failureReason.ts`: `HTTP 503`, `timed out`, `ECONNRESET`, an error's class name), never an error's message, which can quote a prompt or a reply.

## Records to Refresh

- No handbook records exist in this repository (no ADR log, no architecture overview, no records register). If they come: ntfy.sh is a new third-party processor of alert text, which carries no personal data by rule; Android delivery goes through Google (Firebase Cloud Messaging).

## Skipped Items

- **Code review (step 5) was not run by the implementer**, and the check battery ran inline, as the coordinator's brief said; the coordinator reviews the range.

## User Input Needed

- **Merge `server/.env-sample` into `server/env.example`** and delete the old file, so agents can read the whole template. The implementer may not read a dotted template.
- **Set `NTFY_TOPIC`** (the project prefix plus about 20 random letters and digits) **and, for a reserved topic, `NTFY_TOKEN`** on the API service in Render's dashboard, subscribe the phone to the topic, then press "Send a test push" on `/admin/notices/push`. `.context/deployment.md`, "Owner alerts (ntfy)", has the steps.

## DB Migrations

- None beyond startup: `initializeDatabase` (`server/src/shared/db.ts`) creates `owner_alerts`, `alert_push_settings` and `alert_push_days` with `CREATE TABLE IF NOT EXISTS` on the next start, as every table in this repository is created. No existing table changes.

## Implementation Issues

- **No local Postgres in this run.** The server's unit tests mock the database, so these statements were exercised only by the hermetic harness (throwaway Postgres 16): the three `CREATE TABLE`s, recording with `ON CONFLICT DO UPDATE`, listing, counting, marking seen (one and all), the settings upsert and list, and reading today's push count. **Not run against a real Postgres** (push was unconfigured in the harness and no spend ceiling was set): `claimAlertPush`, `releaseAlertPush`, `takePushSlot`, `claimPushPause`, `recordPushFailure`, and recording's insert-only `ON CONFLICT DO NOTHING` path. Their SQL is asserted as text and their branches with a mocked `query`. A harness run with a fake ntfy (a local HTTP server as `NTFY_URL`) and a tiny spend ceiling would exercise them.

## Borderline Insights

- The crash alert can't reach the owner for a crash before `installCrashHandlers()` runs, nor for the database pool's idle-client error, which calls `process.exit(-1)` itself (`server/src/shared/db.ts`). See **Suggested Follow-Up Work**.

## Suggested Follow-Up Work

- **`db.ts`'s idle-client handler exits the process directly** (`pool.on("error", … process.exit(-1))`), bypassing the crash alert; startup failures before the handlers are installed bypass it too. Routing the idle-client error through the crash path would alert on it.
- **`newsletterService.ts` logs the subscriber's email address** when it subscribes and when it was already subscribed (it did before this change). Logging only the outcome would keep addresses out of Render's logs.
- **A story whose turn keeps failing raises `story_turn_failed` on each "Try again"**: it folds into one row and pushes once a day, but the count can mislead. Counting stories rather than attempts would need a per-story key, which the no-ids rule forbids in the alert itself; an in-process set of story ids seen today would work.
- **`image_generation_failed` counts per failed image**, so one outage during a story with many images raises the count quickly. It pushes once.
- **"Mark all seen" stays enabled when nothing is unseen**; disabling it then would be tidier.

## Showing the run

- Hermetic harness runs of one journey (feedback and a sign-up raise notices; a player gets 403 on every Notices route; the admin sees the badge, marks one seen, filters unseen, marks all seen and the badge clears; push settings show "not set up", a switch and a priority survive a reload; a test push without a topic answers 400), all with exit 0 and no findings. Screenshots of the final pages: desktop (1440 px) `/tmp/claude-0/-home-user/a3eb5b33-7138-5d35-98e4-bd2b6c6ea027/scratchpad/harness-desktop2/shots/` and mobile `/tmp/claude-0/-home-user/a3eb5b33-7138-5d35-98e4-bd2b6c6ea027/scratchpad/harness-mobile2/shots/`, in the coordinator's scratchpad, which is wiped. The first mobile run showed the push settings table squeezed into a narrow column; the kinds are now a list that stacks below `lg`.

## Landing Queue

- **OdinMB/chosenpath**, branch `claude/project-thread-uyatkn` onto `main`: push the branch and open a pull request. `main` deploys production, so it waits for the owner's word. Check the remote's protection on `main` at landing. After the merge: set `NTFY_TOPIC` (and `NTFY_TOKEN`) in Render before relying on push; nothing pushes without them, and the Notices page works either way.
