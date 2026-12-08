# Owner alerts

The server tells the site's owner when something needs him: a crash, a content filter that refuses everything, a spend ceiling, failing turns or images, and a few signs of use. Each alert is stored for the admin **Notices** page (`/admin/notices`, with an unseen badge on its tab) and, when its kind pushes, sent to his phone through [ntfy](https://ntfy.sh). Code: `server/src/alerts/`; the pages: `client/src/admin/notices/`.

## Rules

- **One entry point.** Every alert goes through `notify()` (`server/src/alerts/notify.ts`): record, then push. The steps fail independently and `notify()` never rejects, so a caller fires and forgets it with `void notify(...)` and never waits on it: a request answers first, a failure path goes on as before. An alert raised while the database is down still pushes; a failed push never loses the stored alert.
- **A catalogued kind.** Every alert names its kind from the catalog in `server/src/alerts/alertKinds.ts` (severity, label, description, defaults, a public kind's own daily cap). A new meaning is a new catalog entry, not a new caller of an old kind. `alertKinds.test.ts` fails when a kind has no caller left (it scans `server/src` for `kind: "<kind>"`), and `publicAlertPrivacy.test.ts` fails when a kind with a daily cap (a public kind) has no privacy case.
- **No personal data, ever.** No title or message carries an email, username, account or story id, IP, story text, feedback text, or anything else a client sent. Failures are described by their class or short reason (`HTTP 503`, `timed out`, `ECONNRESET`, `OutputParserException`), never the error's text, which can quote a prompt, a reply or a request. ntfy keeps a message for 12 hours, and Android delivery goes through Google.
- **Repeats fold.** An alert with a repeat key updates its one row: the count rises, the title and message become the latest, and a row someone marked seen comes back unseen. Insert-only (`{ reopen: false }`) skips a repeat entirely (no row change, no push), for events that happen once per key such as "the ceiling was reached today". Without a key, every call is its own row (the signs of use).
- **Retention.** Seen alerts whose last occurrence is older than 90 days are pruned with each recording; unseen ones are kept. The page lists the newest 200.
- **Admins only.** One guard (`verifyAdmin()`) covers every route under `/admin/notices` (`adminNoticeRoutes.ts`), and every answer is `Cache-Control: private, no-store`.

## Who raises which alert

| Kind | Severity | Raised by | When | Key | Pushes by default |
|---|---|---|---|---|---|
| `process_crash` | critical | `alerts/processCrash.ts` (`installCrashHandlers()`, from `index.ts`) | an `uncaughtException` or `unhandledRejection`: the alert names the handler and the error's class and code, then the process exits with 1 after at most 3 s and Render restarts it | `process-crash` | on, priority 4 |
| `content_filter_unavailable` | critical | `game/services/ContentFilterService.ts` | the classifier gave no verdict after its retry, so the filter refused the request (it fails closed). Only the production filter: one built around its own classifier (the eval's) raises nothing | `content-filter-unavailable` | on, 4 |
| `spend_ceiling_reached` | warning | `spend/spendAlerts.ts`, from `spendLedger.isOverCeiling` | the ceiling turned a new story or a running story's image away | `spend-ceiling-reached:<bucket>:<UTC day>`, insert-only | on, 4 |
| `spend_ceiling_near` | warning | `spend/spendAlerts.ts`, where a call is booked (`spendLedger`) | a booking took a bucket from below 80% of its daily ceiling (`SPEND_NEAR_SHARE`) to at least 80%. A ceiling of 0 has no "near" | `spend-ceiling-near:<bucket>:<UTC day>`, insert-only | on, 4 |
| `story_turn_failed` | warning | `GameQueueProcessor.handleOperationError` | a `moveStoryForward` failed for good, after its resend (`TURN_RESENDS`), or storing or sending the written turn failed; its players see "Try again" | `story-turn-failed` | on, 4 |
| `image_generation_failed` | warning | `images/AIImageGenerator.ts` (`generateImage`) | an image request failed after the OpenAI client's retries (two, the SDK default), for a story or the template editor. A content refusal (`CONTENT_POLICY`/`COPYRIGHT` by the error alone, never the prompt) raises nothing | `image-generation-failed` | on, 4 |
| `feedback_received` | info | `feedback/feedbackRoutes.ts` | feedback was saved: the title names its type, the message only "Thumbs up", "Thumbs down" or "No rating" | none | on, 2; at most 10 pushes a day |
| `account_created` | info | `users/userRoutes.ts` (`POST /auth/register`) | an account was created | none | on, 2; at most 20 a day |
| `newsletter_signup` | info | `newsletter/newsletterRoutes.ts` | Mailjet took a new address (not one already subscribed) | none | on, 2; at most 20 a day |
| `several_stories_started` | info | `stories/severalStoriesAlert.ts`, from `POST /stories/template` | the first story of a signed-in "Start several stories at once" was created; the client sends `severalStoriesCount` (2 to 12) with that start only. The message names a published World by its title and any other as "an unpublished World" | none | on, 2; at most 20 a day |

How often they can fire: the problem kinds fold into one row each, so a flood raises a count, and push at most once a day while unseen (the noise rule below). A story whose turn keeps failing raises `story_turn_failed` each time its players press "Try again" (bounded by the `make_choice` limit, 4 per 30 s per seat); `image_generation_failed` fires per failed image, so an OpenAI image outage raises its count quickly but pushes once.

## Push

`server/src/alerts/alertPush.ts` decides, `ntfy.ts` publishes, `pushDays.ts` counts, `pushSettings.ts` holds the owner's overrides.

- **Configuration.** `NTFY_TOPIC` (unset: nothing pushes), `NTFY_TOKEN` (optional, a Bearer header) and `NTFY_URL` (default `https://ntfy.sh`) are read at call time and never stored, returned or logged; they are secrets set in Render's dashboard (`.context/deployment.md`, "Owner alerts (ntfy)"). The topic travels in the JSON body to the server's root, never in the URL, so no log line that prints a URL can leak it. The answer's body is never read.
- **Defaults.** By the owner's decision of 2026-12-08: every problem kind pushes at priority 4 (high: sound, pops up), the crash and the content filter included, which keep severity `critical` for the cap and the tag; every sign of use pushes at priority 2 (silent, in the drawer). The push settings page (`/admin/notices/push`) overrides a kind's switch and priority (`alert_push_settings`); a kind without a row pushes by its default, so a new kind needs no migration.
- **The decision**, in order: no topic, nothing; the kind's setting (switched off: stored, not pushed); the claim on the alert's row; a slot under the daily cap.
- **The noise rule.** The claim sets the row's `pushed_at` unless it was pushed within 24 hours (`REPUSH_AFTER_HOURS`), so a repeat of an unseen problem pushes at most once a day. A repeat of one marked seen clears the marker as it reopens the row, so it pushes at once. One conditional `UPDATE`, so two processes never push one repeat twice.
- **The daily cap**: 50 pushes per UTC day (`DAILY_PUSH_CAP`) in `alert_push_days`, one conditional `UPDATE` under the row lock. A critical alert always gets a slot, even past the cap. A public kind is also held to its own cap (10 or 20) inside the shared one, so a bot on a public form can't use up the day. When the cap turns a push away, the claim is given back (the marker returns to what it was, if no one moved it), so the next repeat can push tomorrow; the first alert the full cap turns away sends "Push paused until tomorrow (UTC)" instead, once a day. A kind stopped by its own cap sends no pause message.
- **Publishing.** Each attempt is limited to 5 s, with one retry after a timeout, a dropped connection or a 5xx, never after a 429 (ntfy's per-IP bucket: retrying spends more of it) or another 4xx. A failed publish releases nothing: the claim and slot stay taken, and the next eligible repeat tries again. The failure is logged and kept for the settings page only as its short reason (`HTTP 401`, `timed out`, a network code); the page shows the newest one within 7 days.
- **When the database can't answer**, the push takes fallbacks: unrecorded alerts push unclaimed; settings fall back to the overrides this process last read (every read refreshes that copy, so a kind switched off stays off during an outage); the cap counts in memory per process by the same rules, so during an outage the ceiling is the number of instances times 50.
- **Crashes.** Recording and the push decision share one 500 ms deadline (`CRASH_DECISION_MS`); past it the alert publishes by the setting last read, unclaimed, with one 2 s attempt and no retry, inside the 3 s the process waits before it exits. The deadline stops the waiting, not the work. So a crash loop with a healthy database pushes once a day; with a database too slow to answer, on every crash.
- **Tests never push.** `server/tests/setup.js` sets the three `NTFY_*` variables empty, and dotenv never overrides a set variable, so a developer's `server/.env` can't configure push in a test run.

## Troubleshooting

- **No push arrives.** On `/admin/notices/push`: "Set up" says whether `NTFY_TOPIC` is set; "Send a test push" publishes past the settings, the claim and the cap; "Last failure" shows why the last one failed. `HTTP 401`/`403`: the token is wrong or lacks access to a reserved topic. `HTTP 429`: ntfy's per-IP limit (on Render's shared IPs, neighbours count too). `timed out` or a network code: ntfy unreachable. Then check the kind's switch, whether today's count reached the cap, and the phone (subscribed to the topic, logged in to `https://ntfy.sh` for a reserved topic, battery optimisation off on Android).
- **A problem pushed once and then stayed quiet.** The noise rule: while unseen, a repeat pushes again only 24 h after the last push; once marked seen, its next repeat pushes at once.
- **The badge counts many signs of use.** "Mark all seen" on the Notices page.
- **Log lines**: `[Alerts]` (recording) and `[AlertPush]` (the decision and publish) name the kind and a short reason, never a topic, token or error text. A crash logs `[Process] fatal process error (…)` with its stack before it exits.
- **Where it's stored**: `owner_alerts`, `alert_push_settings` and `alert_push_days` (`.context/storage.md`).

## Decision

This repository keeps no ADR log, so the decision is recorded here (2026-12-08, made by the agent that built it, defaults by the owner).

- **Context.** The owner learned of crashes, a dead content filter or a reached spend ceiling only by looking at Render's logs or `/admin/system`, or from players.
- **Decision.** One `notify()` entry point records each alert in Postgres for an admin Notices page and pushes it through ntfy.sh, following the `add-ntfy` recipe: a typed kind catalog, per-kind overrides, a noise rule on the alert's row, a daily cap of 50 kept in the database with critical alerts exempt and public kinds held to their own caps, and a bounded crash path. Defaults by the owner: problems at priority 4, signs of use at 2.
- **Why ntfy.** No new dependency (a JSON `POST` through `fetch`), a free tier, phone and desktop apps; the topic and token are the only secrets.
- **Consequences.** ntfy becomes a processor of alert text, which therefore never names anyone. Alerts live in the app's own database, so an outage of it loses the record of alerts raised meanwhile (they still push). Several instances during a database outage can each push up to 50. The ADR the recipe asks for is this section until the repository adopts an ADR log.
