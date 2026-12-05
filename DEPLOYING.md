# Deploying bullshit.wtf

## Tests and deploys from GitHub (the normal way to release)

Two workflows in `.github/workflows` do the work. A release is: open a pull request, wait for its
tests, merge it to `master`.

**Tests** (`ci.yml`) run on every pull request, with no secrets and no Firebase project:

- Deploy scripts: `node --test .github/scripts/*.test.js` (the checks the deploy runs before a
  release, and the order of its steps).

- Functions: `npm ci`, then `npm test` (builds, then runs every function test).
- Game client: `npm ci`, `npm run build` (lint, production build, Hebrew shell, search pages), `npm test`,
  a check that the main files landed in `game/dist`, and a browser smoke test
  (`.github/smoke/smoke.js`): every public page of the built game is loaded in headless Chromium,
  with every request to the outside refused, and any page error, console error or blank page fails
  the run. Run it locally after a build: `cd .github/smoke && npm ci && npx playwright install
  chromium && node smoke.js`.

**Deploy to production** (`deploy.yml`) runs on every push to `master`, so on every merged pull
request, and by hand (Actions tab, "Deploy to production", "Run workflow", branch `master`). A push
that changes only `*.md`, `docs/` or `graphics/` deploys nothing. It releases to `bullshit-wtf-prod`:

1. Runs the same tests again, on the merged code. If they fail, nothing is deployed.
2. Checks that the run's commit is still the head of `master` (see "Old runs" below). If `master`
   holds newer code, the run stops and nothing is built or deployed.
3. Checks the Firebase key (below). No key, or a wrong one: the run fails with a plain message
   before anything is built or deployed. The check writes nothing to disk.
4. Builds the functions and the site. A broken build deploys nothing. Then it checks the head of
   `master` once more, and only then is the key written to a temporary file, so no package's
   install or build script can read it.
5. Checks, without releasing anything, that the account holds the permissions the three deploys
   need, and that it can reach the database and the site (see "The permission check" and "The
   access check" below). If either fails, the run stops before the functions are released. The
   access check tries both the database and the site before it fails, so one run names
   everything that is off.
6. Deploys **all functions**, then the **database rules**, then the **site**, in that order. Each
   step runs only if the one before it succeeded, so a failure never leaves a new site calling old
   functions. It can leave new functions with the old rules and site; functions are written to
   keep old clients working, so that state is safe, and a new run finishes the release.
7. Adds the **new questions** to the live question bank (see "Question files the release adds"
   below): one update of `questions/` naming exactly the ids in the listed question files, today
   `functions/data/hanukkah-questions.json` and `functions/data/strange-facts-2026-11.json`,
   and nothing else. It runs last, after the functions that know pack questions are live; if it is
   refused, the release before it stands, and the run fails and says why. The summary's verdict
   then starts "WARNING: the game was released whole, but the new questions were NOT added".
8. Tells the search engines that use **IndexNow** about every page of the new sitemap (see
   "IndexNow" below). It runs when the site step passed and can never fail the run.

Things to know:

- One release runs at a time and is never cancelled halfway. If several merges queue up behind a
  running release, GitHub keeps only the newest waiting one, which holds all the others' code.
- To retry, and after adding or changing the key, **start a new run by hand**: Actions tab,
  "Deploy to production", "Run workflow", branch `master`. A manual run always deploys the tip of
  `master`. Every step is safe to repeat.
- **Old runs.** "Re-run" on a run does not take today's `master`: it checks out the commit of
  that run. So the run compares its commit with the head of `master`
  (`.github/scripts/check-master-head.js`), before the builds and again right before the first
  deploy, and stops with "Deploy stopped, nothing released" when `master` has moved on. It still
  goes ahead when the newer commits changed only files that are never deployed (`*.md`, `docs/`,
  `graphics/`): a push of those starts no run of its own, and the code is the same. A deployed
  file that was moved into `docs/` or renamed to `.md` counts as changed, so that stops the run. The list in
  the script must stay equal to `paths-ignore` in `deploy.yml`; a test compares them.
  Runs that started before this check existed (2026-11-11) do not have it: never re-run those.
- **Rolling back** is therefore not "re-run an old run". Revert the change in a pull request and
  merge it (it is tested and released like any other), or deploy the older commit by hand from a
  computer (below).
- **The permission check.** Before the first deploy the run asks Google which permissions the
  deploy account holds on the project (`.github/scripts/check-deploy-permissions.js`). It is
  Google's "test permissions" question, `projects.testIamPermissions` of the Cloud Resource
  Manager API, and it only reads. The Firebase tool asks the same before every deploy, but it only
  notes a missing permission in its debug file and goes on; this step stops the run instead. The
  list is the tool's own for the three deploys (firebase-tools 15.35.0, `TARGET_PERMISSIONS` in
  `src/deploy/index.ts` and `BASE_PERMISSIONS` in `src/requirePermissions.ts`):
  - every step: `firebase.projects.get`;
  - functions: `cloudfunctions.functions.list`, `.create`, `.get`, `.update`, `.delete` and
    `cloudfunctions.operations.get`;
  - database rules: `firebasedatabase.instances.update`;
  - site: `firebasehosting.sites.update`.

  If the installed tool lists more for these three, those are asked too. The run goes on only
  when Google answers that all are held. If one is missing, the step fails, names it and the
  deploy that needs it, and nothing is released. If Google does not answer the question (an API
  is off, the sign-in fails, no network), the step fails too and prints the answer: not knowing
  counts as no. Only an answer from the address that was asked counts: a redirect is not followed
  and stops the run with its 3xx status. The sign-in and the question together get 60 seconds
  (the question alone 30); after that the step fails and says "timed out", so a sign-in that
  never answers cannot hold the release queue until the job's 30-minute limit. The question needs
  two things in the Google project, which the step cannot
  switch on or grant by itself: the **Cloud Resource Manager API**
  (`cloudresourcemanager.googleapis.com`) switched on, and for the account the permission
  `serviceusage.services.use` (role Service Usage Consumer, or any wider role that holds it).
  The script never opens the key file: Google's own library (`google-auth-library`, installed
  with the Firebase tool) reads it and signs the request, and the step prints permission names
  and Google's error fields only. The sign-in asks for the scope `cloud-platform`, one of the
  five the Firebase tool signs in with for the deploys (`email`, `openid`,
  `cloudplatformprojects.readonly`, `firebase`, `cloud-platform`; read at version 15.35.0,
  `src/api.ts` and `src/requireAuth.ts`). A read-only scope was considered and left out: whether
  Google accepts it for this question can only be seen on a run from `master`, where a wrong
  guess stops a release.
  What it does not prove: a permission given for one resource only (not on the project), or
  under a condition, can read as missing here; the functions deploy also needs the right to act
  as the functions' service account (`iam.serviceAccounts.actAs`), which the tool checks itself
  at the start of the functions step, before it releases anything; and Google can still refuse
  a deploy for a reason that is not a permission.
- **The access check.** Before the first deploy the run reads the database and the site, releases
  nothing, and switches nothing on in the Google project (`.github/scripts/check-access.js`):
  - the database, with the Firebase tool: `firebase deploy --only database --dry-run` makes the
    first calls of the rules deploy. It reads the database instance and sends the rules with
    `dryRun=true` (checked, not stored). The tool's database path has no call that switches an
    API on (read at version 15.35.0);
  - the site, with one plain `GET` of the project's list of hosting sites
    (`firebasehosting.googleapis.com/v1beta1/projects/<id>/sites`), sent through Google's
    library like the permission check: redirects refused, the same time-outs, the same cleaning
    of what is printed. It passes when Google lists one site or more.

  The site is not read with the Firebase tool. Each of its hosting commands, also the read-only
  ones (`hosting:channel:list`, `hosting:sites:list`), first asks whether the Hosting API
  (`firebasehosting.googleapis.com`) is on, and if it is off, tries to switch it on. Until
  2026-11-11 this check ran `hosting:channel:list`, so it could have switched the API on if the
  deploy account was allowed to. Switching an API on is the owner's step, never a side effect
  of a check: with the API off, the `GET` is refused and the step names the API and fails. The
  release step "3. Deploy the site" still uses the tool and would try the same, but it only runs
  after this check has seen the API on.
  Both reads always run, also when the first fails, and the step fails afterwards if either
  did: on 2026-11-11 the database read failed first, the site read never ran, and the run could
  not say whether the Hosting API was off too. The database read gets five minutes. This is there
  because on 2026-11-11 a run released the functions, then failed at the rules ("Failed to get
  instance details"), and the site never went out. By itself it does not prove that the account
  may *write* to hosting: the tool's hosting dry run creates a new empty version on the live site,
  so it is not used. The permission check above asks that instead
  (`firebasehosting.sites.update`).
- **A release while the database API is off.** The rules step, and the database read above,
  first ask the Firebase Realtime Database Management API for the database's details. While that
  API is off in the Google project, Google refuses the question, and only the project's owner
  can switch the API on. A rules deploy of rules that are already live changes nothing, though.
  So when the database read fails, the access check asks one more thing, with four `GET`s and
  nothing else (`.github/scripts/live-rules.js`):
  1. the Firebase project, which names the default database instance;
  2. that instance at the database API, which must be refused again with `403`, reason
     `SERVICE_DISABLED`, service `firebasedatabase.googleapis.com`. Any other answer means the
     database read failed for another reason, and the run stops;
  3. the project's configuration (`adminSdkConfig`), which holds the database's address. It must
     be the default instance's own address;
  4. the rules that are live, at `<the database's address>/.settings/rules.json`. This is the
     address the rules deploy writes to; here it is only read.

  If the live rules are the same as the commit's rules file, value for value, and the site was
  reached, the check passes and the run releases the functions and the site and **skips "2.
  Deploy the database rules"**. Production then holds what a whole release would have left: this
  commit's functions, rules and site. The run's summary page says so under "What this run
  released": which parts were released, and that the rules were left alone and why.
  In every other case the run stops before it releases anything, as before: the live rules
  differ, they could not be read, they or the commit's file are not plain JSON (rules with
  comments cannot be compared, and not knowing counts as different), the address is not the
  default database's, or the site was not reached. A commit that changes the rules cannot be
  released while the API is off.
  The four requests cannot write: the script sends nothing but a `GET` without a body to
  `firebase.googleapis.com`, `firebasedatabase.googleapis.com` or a database's
  `/.settings/rules.json`, and refuses any other request itself before it is sent. It prints
  neither the rules nor the database's address. Once the owner switches the API on, the database
  read passes, none of this runs, and the rules step runs as always.
  The fourth request has a sign-in of its own. Every other request of the run signs in with the
  scope `cloud-platform`. The database's own address does not take a token with that scope alone:
  on 2026-11-12 the first run of this on `master` got `401`, "Unauthorized request.", for the
  rules, right after the three requests before it were answered as expected with the same token.
  Google's guide for that address ("Authenticate REST requests", Realtime Database) asks for two
  other scopes, `https://www.googleapis.com/auth/userinfo.email` and
  `https://www.googleapis.com/auth/firebase.database`, and the Firebase tool and Google's admin
  library both sign in with more than `cloud-platform` before they ask that address. So the rules
  read signs in a second time, with those two scopes and no other. That token is sent to a
  database's `/.settings/rules.json` and nowhere else, and the run's own token is never sent
  there: the script refuses either itself (`allowedApi` and `allowedRules` in `live-rules.js`).
  A scope says what a token may be used for. It gives the deploy account no role and no
  permission, and it changes nothing in the Google project.
  What it does not prove: that Google lets the deploy account read the live rules (if not, the
  run stops and says so), and that nobody changes the live rules by hand between this check and
  the end of the run. The two scopes are taken from Google's guide and from the source of
  Google's tools, and were tried with a made-up key and no network (the library asks for exactly
  them); that Google then answers the read can only be seen on a run from `master`. A `401`
  with them would mean the scopes were not the reason, and a `403` or "Permission denied" that
  the account may not read the rules there; either stops the run before anything is released.
  For the rest it has been tried with made-up answers (`live-rules.test.js`) and, for the shape
  of the rules answer, a local database emulator.
- The workflow never passes `--force`. So if a change **removes or renames a function**, the
  functions step stops and lists the functions that are live but gone from the code; nothing is
  deleted by a machine. A person deletes them with the `firebase functions:delete` commands the log
  prints, then starts a new run. The same goes for a function that gains a retry policy or minimum instances.
- If the functions step ends with "Functions successfully deployed but could not set up cleanup
  policy", the functions are live but the rules and site were not deployed. Run
  `npx firebase functions:artifacts:setpolicy -P bullshit-wtf-prod` once with the owner's sign-in,
  then start a new run by hand on `master`.

### The Firebase key

The deploy signs in as a Google service account. Its JSON key is the secret
`FIREBASE_SERVICE_ACCOUNT` of the GitHub **environment `production`** (GitHub: Settings,
Environments, production, Environment secrets). It is **not** a repository secret, and must not
be one.

Why an environment: a repository secret is handed to any workflow that runs from any branch of
this repository. A branch could then add or edit a workflow file and use the key with no merge
and no review; the `if: github.ref == 'refs/heads/master'` lines in `deploy.yml` do not stop
that, because the branch runs its own copy of the file. An environment secret is given only to a
job that names the environment, and GitHub refuses that job unless its branch is allowed by the
environment's rule. So the rule "nothing ships unless it was merged" is held by GitHub itself.

The environment's settings (owner, once, and before the secret is added):

1. Settings, Environments. If `production` is already listed (GitHub makes it by itself the
   first time the deploy runs), open it and do not make a new one. Otherwise: New environment,
   name `production`.
2. Deployment branches and tags: "Selected branches and tags", then add the branch `master` and
   nothing else.
3. Environment secrets: add `FIREBASE_SERVICE_ACCOUNT`.
4. If a repository secret of that name exists (Settings, Secrets and variables, Actions), delete
   it: it would still be readable from any branch.
5. Start a new run by hand: Actions, "Deploy to production", "Run workflow", branch `master`. Do
   not re-run an old failed run.

Set the branch rule before the secret. GitHub creates a missing environment by itself, with no
rule, the first time a job names it; an environment without the rule protects nothing. Do not
loosen the rule or add other branches to it. Pull requests from forks never get secrets.

In the job, the key is checked first, written to a temporary file on the runner only after all
installs and builds, right before the first deploy step, and removed at the end. It must never
be in the code, a workflow file, a log or a chat. The log prints only the account's email.

To make one (owner, once): Google Cloud console, project `bullshit-wtf-prod`, IAM, Service
accounts, create an account for deploys, add a JSON key, paste the whole file as the environment
secret's value. The account needs to deploy 1st gen functions, database rules and hosting. These roles should
cover it (not yet tried on this project): Cloud Functions Admin, Service Account User, Firebase Rules Admin, Firebase Realtime
Database Admin, Firebase Hosting Admin, Artifact Registry Reader, Service Usage Consumer (or, more
simply and more widely, Firebase Admin plus Service Account User). To revoke access, delete the
key in the console.

### When a deploy step fails

The step "Check the deploy account's permissions" prints its own reason, in the log and on the
run's summary page under "The deploy account's permissions": the permissions that are missing,
or Google's answer when the question was refused. Nothing was released then. The step after it,
"Show why the step failed", has no debug file to read in that case and says so.

The step "Check access to the database and the site" prints its own reasons too, in the log and
on the summary page under "Access to the database and the site": one line for the database and
one for the site, "reached" or "NOT reached", and under them the reason for each that was not
reached: for the database the same filtered reading of the tool's debug file as described
below, for the site the status and the error fields of Google's answer. When the Hosting API is
off it says so by name; the owner switches it on in the Google Cloud console, the step never
does. Fix everything it names before the next run. It then removes the debug file, so "Show why
the step failed" has none to read here either.

When the database was not reached, the same step also says what it found about the live rules
(see "A release while the database API is off" above), in one line: the API is off and the live
rules are the same as the commit's (the run then goes on without the rules step, with a warning
and not an error), the live rules differ, they could not be read or compared, or the database
read failed for another reason than the API being off. Under it are the requests it sent and
Google's answers.

Every run's summary page has "What this run released": one line for the functions, the database
rules and the site each, "Released", "Left alone", "Not released" or "NOT released whole", and
above them whether the release was whole.

For the other steps: the Firebase tool's own error is one general line, such as "Failed to get instance details", and
it does not name a missing permission. Google's answer is in the tool's debug file, which the run
never prints or uploads whole: after the functions step it holds config values and signed upload
addresses. So when a step fails, the next step, "Show why the step failed", prints a filtered
reading of that file (`.github/scripts/firebase-refusal.js`), also on the run's summary page:

- each request Google refused: the status (403, 404...), the address without its query string,
  and from the error only its status word (`PERMISSION_DENIED`), message, reason, service and
  permission;
- the tool's own permission check, with the permissions it found missing;
- a request that got no answer at all.

Read it from the bottom: the last refusal is usually the cause, and an early 404 can be an
ordinary lookup. A 403 with a permission names what the account lacks; give the account a role
from the list above that holds it. A 403 that says an API is disabled or has not been used names
the API to switch on in the Google Cloud console. Google does not always send the permission's
name; then go by the address that was refused and compare the account's roles with the list. If
the step prints that the debug file holds no refused request, the failed step's own error is all
there is (a build error, a function that would be deleted, the cleanup policy).

One limit, to know before the functions are ever given secret values (`functions.config()`,
secret parameters, a `.env` file; they have none today): the step prints Google's error message,
and it can only remove a secret from that text by its shape. A key, a token, a signed address or
a long random string is removed. A secret without such a shape, like a short password or a
phrase of words, is not: if a deploy sends one and Google quotes it back in an error message, it
is printed in the run's log, which anyone can read. The Firebase tool's own error line prints the
same message. So give a secret value a long random form, or check this step again first.

The job's last step removes the key file and both copies of the debug file, whether the job
passed or failed.

This was added after the run of 2026-11-11 and has not yet read a real failed run: its format is
taken from the source of firebase-tools 15.35 and checked with a made-up file
(`firebase-refusal.test.js`). A new version of the tool may change the format; the step then
prints less, never more.

### What the pipeline does not do (still a person's step)

- **BigQuery schema SQL** (`functions/bigquery/*.sql`). Nothing runs it. A pull request that adds a
  column or table must say so in its description, and the SQL must be run **before** the merge.
  If it is skipped, rows still land, but the new fields are dropped silently.
- **Loading questions** into the database (`firebase database:update /questions ...`), which goes
  **after** the functions that understand them are live, so after the deploy run is green. The one
  exception is the listed question files, which every release adds itself ("Question files the
  release adds", below). A file that is not on that list is still loaded by hand.
- **Deleting a function**, as above.
- **Google Search Console** and **Bing Webmaster Tools** (verifying the site and submitting the
  sitemap), and anything in the Firebase or Google Cloud consoles. IndexNow (step 8) needs neither.
- The dev project (`bullshit-wtf-dev`) is not deployed by any workflow.

## Build

Needs Node 22 or newer. The workflows build the site and run the deploy on Node 24, and test the
functions on Node 22, the functions' Cloud runtime.

```sh
npm install                       # Firebase CLI 15
(cd functions && npm ci && npm run build)
(cd game && npm ci && npm run build)   # output in game/dist
```

`game-model.ts`, `name-flag.ts` and `name-lists.json` are shared by both apps. Each build copies
them into place with `copy-shared.js` (the JSON becomes `name-lists.ts`), so the old `symlink.sh`
step is no longer needed.

## Nickname filter

The `join` function swaps a nickname that is a slur or a sex word for a sweet name ("Grandma",
"סבתא") and tells only that phone, with a toast in the lobby. The word lists, the allow list and
the swap names are in `name-lists.json`. To add a missed word, put it in the right list; to stop a
false hit, add the whole squashed name to `allow`. Then run `functions/test/name-flag.test.js` and
the BigQuery check in the growth notes before shipping. Crew names on the list are refused.
The join page's box shows 9 characters but sends a longer name whole (a paste, or the CrazyGames
username), so the filter sees every character before the server cuts it to 9
(`game/src/app/pages/join-game/whole-name.ts`, `functions/test/whole-name-join.test.js`).

Release: run `functions/bigquery/2026-11-name-flag.sql` (adds `users.name_flag`), then all
functions, then the game. Until the SQL runs, joins still log, without `name_flag`.

The client is Angular 22 on the Angular CLI's esbuild builder (`game/angular.json`), with
Firebase JS SDK 13 through its compat API, RxJS 7 and TypeScript 6; it builds on Node 22 with
no workarounds. It stays on its NgModule: every component, pipe and directive says
`standalone: false`, and every component says `changeDetection: ChangeDetectionStrategy.Eager`
(Angular 22 makes components OnPush by default, and the game's screens change from Firebase
callbacks). `game/src/main.ts` asks for zone.js change detection, which Angular 21+ no longer
gives an NgModule app by default. Lint is angular-eslint with typescript-eslint (`game/eslint.config.js`):
`npm run lint` in game/, and CI runs it before the build.
To play a whole game of the built client on the Firebase emulators, see
`.github/smoke/emulator-game.js`.

## Deploy by hand (production)

The workflow above runs these same three deploys, in the order functions, rules, site. By hand they
need the owner's Firebase sign-in (`npx firebase login`); use them only when GitHub Actions is down.
Mind the order: the `prod:deploy` script runs the site before the rules, so run the three one by one.

```sh
npm run prod:deploy-functions   # 23 functions (11 + phaseTimer + onRevealDone + onSeatGone + createCrew + crewRematch + crewNight + onShare + startGame + hostHere + visit + laugh + hostToBigScreen), 1st gen, Node 22, us-central1
npm run prod:deploy-rules       # needed: games/$pin/creator and games/$pin/hostSeen readable (host-only START, host gone), games/$pin/revealDone writable (reveal NEXT), crews/$id and games/$pin/crew readable (saved crews), games/$pin/coach and games/$pin/ideas/$pid readable (round-1 lie helper)
npm run prod:deploy-game        # hosting
```

Round-1 lie helper: run `functions/bigquery/2026-11-round1-coach.sql` in BigQuery before deploying
the functions (it creates `analytics.question_results`, which every scoreboard writes to). Then
functions, rules, game. Without the new rules the game simply shows no helper.

Always deploy all functions after a change to game logic (`--only functions`, not one function by name).
Every function carries its own copy of the shared code, and `phaseTimer`, `answer`, `onRevealDone` and
`onAnswerSelection` move the game on as well as `tick`. Deploying `tick` alone left the old house lies live.

Host-only START on the server: the lobby's START calls the `startGame` function, which starts a game
made with a host key only for the phone that brings that key, big screen or not (the big screen only
shows the lobby; it starts only games with no host key). Games made by this
client carry `serverStart`, and for them the server ignores START ticks and the rules refuse writing
`tick` in the lobby. Games made by an older client keep starting by tick.

The host's computer as the big screen: a host who made the game on a computer has a button in the lobby
that calls `hostToBigScreen` with the host key. In one write the server removes the seat marked as the
host, sets `presenter`, and sets `games/$pin/hasHost` to `'screen'` (it is `true` in every other hosted
game). The browser keeps the host key and is the big screen from then on: it shows START and reports in
with `hostHere`. The host joins from a phone as an ordinary player; no phone is handed the key. While
`hasHost` is `'screen'`, startGame waits for no host row, so the 90 s "host never joined" rule does not
open START to everyone; only a big screen that has not reported in for 5 minutes does. Phones read
`hasHost` live and show "The game starts from the big screen". No rules change: `hasHost` and
`presenter` were readable already. A page from before this release reads `'screen'` as "no host key" and
shows "Waiting for the host to join"; the server still refuses its START. Each press is one row in
`shares`: content_type `lobby-help`, method `big-screen`, the PIN in `crew_id`.

Host gone: in a `serverStart` game the host's lobby page calls `hostHere` every 20 s with its key, and
the server stores its own time in `games/$pin/hostSeen` (the host's join and Replay set it too). Once a
joined host has not reported in for 5 minutes, startGame lets anyone start, and the other phones show START
with "<host> seems to be gone". Without the rules deploy nobody sees START early, but the server still
allows it. Release order: functions
(startGame must exist before the site calls it), then rules, then the site.

Deploy functions first, then the game: the new client reads the error `message` and
`code` that the new functions send.

## Visit beacon

`game/src/index.html` runs a tiny script before everything else (between the `BS:VISIT` markers),
and `game/seo/build-pages.js` copies the same script into every plain page. It posts small rows to
`/_v` on the game's own site, which `firebase.json` rewrites to the `visit` function (a beacon to
another site is dropped by blockers such as Samsung Internet's ad-block add-ons, and sendBeacon
still reports success):

- `view` once, as the page opens;
- `create` when that page view creates a game and `join` when it joins one (the app calls
  `window.bsVisit`, through `markVisit` in `join-source.ts`);
- `end` when the page is hidden or closed (up to 3 times);
- `stuck` once at 12 s if the app has still not drawn (never on a plain page).

Each row carries a random id per page load (`view`, never stored on the phone) that groups the rows
of one page view, the first and last path, the referring site's host, the `?via=` tag of the link
(else the post tag the tab arrived with), the browser language, whether the browser held nothing of
the game yet (a first visit, read from what the game already keeps), whether the app started, and
the first script error.

The function writes each row to BigQuery `analytics.visits` and also logs it as `visit {...}`. It
adds device, kind of device and browser from the user agent, and replaces every PIN and crew id in
the paths (`/join-game/:pin`). A row holds no IP address, no user agent, no uid, no nickname and no
PIN, and the beacon sets no cookie and stores nothing, so nothing in the table names a person.
The retired Google Analytics tag is gone from the page.

- **BigQuery: run `functions/bigquery/2026-11-visits.sql` once** (creates the table), before the
  merge. Until then the function logs "Bigquery Insert failed" for each row and visits are not
  counted; the site is unaffected. The same file holds the read-only queries, first of all home
  views that become created games, by referring site and tag.
- Deploy functions and hosting together (a merge does both). An old page still open in a tab keeps
  sending the old `end` and `stuck` rows, which land with the new columns empty.
- Count page views as `COUNT(DISTINCT view)`; a view made a game when any of its rows has `created`.
- Tests and bots: a play-test link (`?via=test`, `?via=test-<name>`) sets `test` on every row of the
  tab from then on, also when the tab later opens an invite link or a lobby code with its own tag
  (`?via=link`, `?via=qr`): the test tag stays the row's `tag`. A scripted browser or a crawler
  sets `bot`. The saved queries leave both out. Not marked: a test in a tab that arrived without
  the tag, another tab or another phone (a code scanned with a camera opens a new tab), and a
  browser that blocks session storage once it leaves the address that carries the tag. So open
  every play-test tab, guests too, from a `?via=test` link first.
- Post tags on the plain pages: every link of a plain page that stays on the site (the buttons,
  the logo, the links in the text, the other pages, the other language) carries the page's
  `?via=` tag on, so a game created after any of them is credited to the post.
- The visit function runs at most 10 copies at once (`VISIT_MAX_INSTANCES` in
  `functions/src/controllers/visit.ts`, with the reason). The endpoint is still public, with no
  rate limit and no check that a row came from the site: the cap bounds what a flood can cost,
  not whether rows can be forged, so a number from this table can be inflated by someone who
  wants to. A merge deploys the cap with the function; there is nothing to set by hand.
- First visit means the browser held nothing of the game when the page opened. A visitor who only
  looked at the English home page and left stores nothing, so a second look counts as first again.
- Check locally: `cd functions && npm test` prints the rows of one visit (`# visits {...}`, from
  `test/visit-row.test.js`, which runs the shipped beacon against the function and a fake BigQuery).

## What a deploy changes compared with what is live (checked 2026-11-05)

The live site is not built from master. Its bundles carry Angular 4.4.6, Firebase client
3.9.0, raven-js 3.22.1, howler 2.0.7 and Bulma 0.3, and its pages match the client code
as of March 2018 (commit fa86c18; commit 279ec10 changed only the functions). The live
functions were last deployed from 279ec10 (Node 10) or d295405 (Node 14); which one could
not be checked without Firebase access.

### Players will see

1. Styles: Bulma 0.3 becomes Bulma 0.9.4. Compared screen by screen (home, create, join,
   learn, present, phone and desktop), the pages look the same, with these small
   differences: the input placeholder text is lighter grey, the focused input has a soft
   orange glow, and the create-game options sit a little closer together. Two bigger
   differences (small option text, blue links and focus) are fixed in this change.
   Game screens (lobby, question, answers, reveal, scoreboards) could not be opened
   against the live backend from the build machine; check them on the dev project.
2. Join and answer forms: inputs and buttons are wrapped in Bulma `field` blocks
   (commits 7449a4c, 7b50332), which changes the spacing between them slightly.
3. Sound: howler 2.0.7 becomes 2.2.4. This may also stop Sentry issue BULLSHIT-5R
   (a sound stopped before it loaded); not verified.
4. Error text: when a cloud function call fails, the player sees the server's message
   (for example "Wrong game PIN") or "Network error calling join" instead of a blank
   error box.

### Error reporting (Sentry)

5. Client reporting is restored (master had removed it) with raven-js 3.26.4, the same
   SDK family as live, to the same Sentry project.
6. Errors now carry real messages:
   - The global handler sent `err.originalError`, which is usually undefined; that is the
     "undefined" issues (BULLSHIT-94, G4, QZ, R6). It now sends the error itself.
   - Failed function calls were sent as plain objects ("[object Object]", BULLSHIT-99,
     5N, R5) or broke on HTML error pages (BULLSHIT-WQ). They are now Errors with the
     server message, code, HTTP status and endpoint.
   - Each report is tagged `where` (createGame, startGame, join, answer, chooseAnswer,
     signInAnonymously, unhandled) and carries the PIN.
   - Wrong PIN and full game are no longer reported: they are expected.
   - A failed anonymous sign-in is reported once with its real cause (BULLSHIT-8W,
     WP), instead of a follow-on "reading 'uid' of undefined".
   - Events are tagged `environment: production`.
   Expect the old issue titles to stop and new, more specific ones to appear.

### Cloud Functions

7. Runtime Node 14 (or 10) becomes Node 22. Still 1st gen, same 11 functions, same
   names, region and URLs, same database triggers.
8. Libraries: firebase-functions 3 to 7.4 (using its `v1` API), firebase-admin 8 to
   13.10, @google-cloud/bigquery 1 to 9.6. @google-cloud/debug-agent (unused, retired)
   and the old functions emulator are removed.
9. HTTP errors always return `{ message, code }` JSON. Before, a thrown Error was sent
   as `{}`.
10. newGame now answers 500 with a message when it fails, instead of never answering.
    onJoinGame always answers, even if the BigQuery insert fails.
11. Game state writes in `tick` are now awaited before the function ends. Before, the
    function could finish before the write, which can stall a game.
12. BigQuery failures log the per-row reasons.
13. Phases end on a server deadline. A new 12th function, `phaseTimer` (on
    `games/{pin}/state`, 120s timeout, 128MB), waits for each timed phase's deadline and
    moves the game on, so a game no longer stalls when every phone (or the presenter
    screen) sleeps. Phones keep a backup timer: any awake phone ticks 2.5s after the
    deadline. Ticks from phones on the old client are still understood, so functions can
    go first. New spend: `phaseTimer` runs for the length of each timed phase, roughly
    7 minutes of 128MB function time per 7-question game.

### Lobby: only the host can start

Only the browser that created (or replayed) the game sees START; other phones see
"Waiting for <host> to start the game" and the player count. With a big screen, only the
big screen starts. This reads `games/$pin/creator`, which the new database rules make
readable. Until the rules are deployed the read is refused and every phone shows START,
as before, so the order of deploys does not matter, but deploy the rules for the change
to take effect. If the host has not joined the lobby after 90 seconds, anyone may start.

### Faster reveal

The reveal keeps the question on screen and builds up one row per picked answer
(1.6 s each on phones, 4.5 s with a big screen), then shows each player their result and
a NEXT button. When every player has tapped NEXT, the new `onRevealDone` function ends the
reveal early; it needs the new `revealDone` database rule. Without the rule the tap is
refused and the reveal ends at its deadline, so the order of deploys does not matter.
Round intro and score board now last 3 s instead of 5 s.

### Unchanged

Question data, game rules, scoring, Google Analytics tag
(Universal Analytics, which records nothing since 2023), hosting config apart from the
build output.

## How this was checked

- Functions: clean install and build on Node 22; Firebase CLI 15 loads all 11
  functions on Node 22; a full 5-question, 2-player game played against the Realtime
  Database emulator with the real rules: create, wrong PIN, join, typing the truth
  refused, answers, picks, scores (1500, 1500, 2250, 2250, 3000 per round as
  designed), final scoreboard, replay, question history.
- Client: clean install, lint and production build on Node 22; pages opened in a
  browser and compared with live; Sentry payloads captured in the browser show
  "Calling newGame failed with status 500", tag `where: createGame`, code and status.

## Saved crews

After a game, a group can save itself as a crew: bullshit.wtf/c/<id> shows its standings across
games (wins, then points) and a REMATCH button that opens one shared lobby for the crew.

- Data: `crews/<id>` in the Realtime Database (name, locale, members keyed by lowercase nickname,
  a log of games, the latest rematch lobby). World-readable by id, written only by functions.
  Games get a `crew` field; Replay carries it, so replays count for the crew.
- Functions: `createCrew` and `crewRematch` (HTTP, new), and `gameState` adds each finished crew game
  to the standings (a game counts when at least two played and at least half the crew was in it).
- Deploy order: functions (all 15), then rules (the crew page reads `crews/<id>`), then hosting.
- BigQuery: run `functions/bigquery/2026-11-crews.sql` once (adds NULLABLE `crew_id`). New values:
  `origin = 'crew'` and `users.via = 'crew'`.
- Next game night (client only, hosting deploy is enough): the crew page has a day and time picker,
  next Friday 21:00 by default. It sends the date with the crew link as a WhatsApp text, a calendar
  file (shared into the chat on phones that can share files, downloaded elsewhere) and a Google
  Calendar link. Since "Who's in?" (below) a send also stores the date on the crew; the browser
  still remembers its own last pick.
  Analytics: gtag `share` events with `content_type: crew-night` (Universal Analytics records nothing,
  so the count that matters is in BigQuery, below).

### Game night sends in BigQuery

Each game night send on a crew page calls the new `onShare` function, which adds a row to BigQuery
`analytics.shares` with its method: `whatsapp`, `calendar-share` (CALENDAR INVITE through the phone's
share sheet), `calendar-download` (the .ics downloaded) or `google-calendar`, plus the crew, its
language and the browser's anonymous uid. A calendar share now counts once (it used to log a second
`native` share event).

- Deploy order: run `functions/bigquery/2026-11-shares.sql` once (creates the table; until then the
  function logs an insert failure and nothing is counted), then functions (all 16), then hosting.
  Rules are unchanged.
- The same file holds the query for sends per method per day.

## Who's in? The crew page as the door to game night

A crew link (`bullshit.wtf/c/<id>`) used to open on the standings. When the crew has a night stored,
it now opens on that night:

- **Before the night:** GAME NIGHT, the date with "in 6 days / tomorrow / tonight", who holds the
  title, and WHO'S IN? with the names. I'M IN is one tap on a phone that played with the crew (it
  remembers its nickname); a new phone types a name first, so a friend who never played can come.
  After the tap: "You're in. See you Friday.", ADD TO MY CALENDAR, ASK WHO ELSE IS IN (a WhatsApp
  text naming who is in, offered once two are in) and "Can't make it". A browser that has never
  played gets one line on what the game is.
- **On the night,** from two hours before the time until 05:00 the next morning (the phone's
  clock): IT'S GAME NIGHT and one button, OPEN THE LOBBY, with "3 in: ...". It is the crew's
  REMATCH: one shared lobby, and JOIN THE REMATCH once it is open.
- **After a night nobody played** (for a week): "That night has passed. Pick a new one?" and PICK A
  NIGHT, which goes to the date inputs the page already had. After a night that was played, the
  plain page.
- **Home page:** a browser whose newest remembered crew has its night today sees it first:
  "TONIGHT 21:00: Dana's crew". That is one crew read, and only for a browser that remembers a crew.

For everyone, no test. Every word follows the crew's language (`crew-strings.ts`).

- **Functions and site. No rule change, no BigQuery change, nothing to run before the merge.** One
  new HTTP function, `crewNight`; none removed or renamed. A merge sends all functions and the site.
- **Where it is stored:** `crews/<id>/night = { time, by, in: { <member key>: <nickname> } }`
  (`CrewNight` in `game-model.ts`). Crews were already readable by link and written only by the
  functions, and that is unchanged: a phone cannot write there, so both writes go through
  `crewNight` (`functions/src/controllers/crew-night.ts`):
  - `{ crew, time, by }` sets the night (a time from now to a year ahead, to the minute). Whoever
    sets it is in. The same time again keeps the list; a new time starts a new one.
  - `{ crew, nickname, in: true | false }` adds or removes a name. The name goes through the
    nickname filter (checked whole, then cut to 9 letters): one the filter flags is refused, in the
    crew's language. Saying it twice is one name. A list holds at most 30 names.
  Like everything on a crew, this needs only the link: no accounts. Anyone with the link can set a
  night or add a name, as anyone with it can already open a rematch.
- **When a night gets stored:** a send from the page's NEXT GAME NIGHT section (WhatsApp, calendar
  invite, Google Calendar) now also stores that date, fire and forget. The weekly entry does not.
- **What it counts** (`shares`, `content_type = 'crew-night'`, new methods; no new column): `in`,
  `in-new` (a name the crew did not have), `out`, `nudge`, `open-lobby`. ADD TO MY CALENDAR counts
  as the existing `calendar-download` and `google-calendar`. A test crew's presses in this block
  send no row. Joins from the lobby arrive with `via=crew`, and the game carries `crew_id`, as before.
- **Old and new together.** An old site on the new functions shows the old page and ignores
  `night`. The new site on old functions (the few minutes between the two deploy steps do not
  happen in this order, but a rollback could): the page shows no night block, since none is stored,
  and a send still goes out; storing its date fails quietly and is reported to Sentry.
- **Clocks.** "On the night" and the countdown come from the stored time and the phone's clock. A
  phone whose clock is far off sees the button early or late; the lobby itself does not depend on it.

Play it on the emulators, in both languages (a test crew, opened from a `?via=test` link):
`node .github/smoke/emulator-crew-night.js [--locale he]`, after building `functions/` and `game/`.

How to read it (read-only; replace `<release time>`):

```sql
-- Per crew and day: who tapped in, how many of them were new names, and whether the lobby was opened.
SELECT crew_id, DATE(time) AS day, locale,
  COUNTIF(method IN ('in', 'in-new')) AS in_taps,
  COUNT(DISTINCT IF(method IN ('in', 'in-new'), uid, NULL)) AS phones_in,
  COUNTIF(method = 'in-new') AS new_names,
  COUNTIF(method = 'out') AS cant_make_it,
  COUNTIF(method = 'nudge') AS nudges,
  COUNTIF(method = 'open-lobby') AS lobby_taps
FROM `bullshit-wtf-prod.analytics.shares`
WHERE content_type = 'crew-night' AND time >= TIMESTAMP('<release time>')
  AND method IN ('in', 'in-new', 'out', 'nudge', 'open-lobby')
GROUP BY crew_id, day, locale
ORDER BY day DESC, in_taps DESC;
```

Nights kept (a crew with a date that played a game of two or more from 12 hours before it to 24
hours after) needs the date itself, which is in the Realtime Database (`crews/<id>/night/time`),
not in BigQuery: `opened_games.crew_id` gives the crew's games, and an `open-lobby` row on the day
is the nearest sign in BigQuery alone.

## Invite another group (a 50/50 test for guests)

Every game seats about 4.4 people and makes one host; since 5 November 4 of 134 guests have hosted a
game of their own. "START MY OWN GAME" asks a guest to open a lobby now, when the friends they could
host are somewhere else. Half of guests now get another ask on the final screen, in its place:

- **The ask:** "Know another group that would fall for this? Pick a night and send them the link.
  You host: it's free and takes 10 seconds." with INVITE ANOTHER GROUP, and under it "or start a
  game right now" (today's START MY OWN GAME as a text link). REMIND ME is not on it: the sheet's
  calendar button does that job.
- **The sheet** (YOUR GAME NIGHT): the coming Friday at 21:00, CHANGE for another day or time, SEND
  ON WHATSAPP, ADD TO MY CALENDAR and "Share another way". The message leads with the guest's best
  lie of the night when it fooled someone ("Tonight I fooled 3 people in Bullshit with this lie:
  ..."), and the guest reads all of it in WhatsApp before sending.
- **The link is a crew page**, "Noa's table": a crew with one member (the guest), no game, and the
  night already stored, so it opens on "Who's in?" (above). Friends say "I'm in"; on the night the
  guest presses OPEN THE LOBBY and hosts. The table's first game of two or more counts everyone
  who sits down (a saved crew still needs half of its members there), and from then on it is a crew
  like any other.
- **The join page of a finished game** keeps today's ask, for everyone.
- **Hanukkah wins on its evenings.** After a game of the Hanukkah pack, from the eve of the first
  candle to the eighth (3 to 11 December 2026, an evening running to 05:00), every guest keeps
  today's ask, which speaks of Hanukkah then (pull requests 100 and 104), and none of them is in
  this test: no `seen-` row. The dates are `CANDLE_EVENINGS` in
  `game/src/app/components/invite-group/invite-group.ts`, the same evenings as `hanukkahEvening`
  in `host-ask.ts`; change both for another year.

**Which half.** By browser: one bit of a hash of the browser's anonymous id (`inviteHalf` in
`invite-group.ts`), so a browser keeps its half from game to game. A browser with no id (sign-in
failed) keeps today's ask and is not in the test. Each guest's phone says which ask it showed, so the
split is measured, not assumed. To see a half on purpose (a play-test): in the browser's console,
`localStorage.BS_HOST_INVITE = 'new'` (or `'classic'`), then finish a game as a guest.

- **Functions and site. No rule change, no BigQuery change, nothing to run before the merge.** One
  new HTTP function, `createTable`; none removed or renamed. It merges after "Who's in?" (it needs
  that page and `crewNight`).
- **`createTable`** (`functions/src/controllers/crew.ts`) takes `{ pin, pid, time, uid }`: the
  finished game the guest played in, the guest's seat, and the night. Only a player of a finished
  game gets a table, under the nickname that game stored. It writes `crews/<id>` (as `createCrew`
  does; phones still cannot write there) with `campaign: 'table'`, then the night through
  `setCrewNight`. A time that is not ahead is refused and no crew is left behind.
- **New on a crew:** `campaign` (`Crew` in `game-model.ts`), the campaign tag of every game the
  crew's lobby opens. Only tables have one. A table made from a test game is a test crew, and its
  games carry the test tag in its place.
- **Old and new together.** An old site on the new functions never calls `createTable`. The new site
  on old functions: the sheet opens, the table cannot be made, the sheet says "That did not go
  through" with "Try again", and "or start a game right now" still works. Functions go first, as
  always.

**What it counts** (`shares`, `content_type = 'host-invite'`; no new column): `seen-new` and
`seen-classic` (one per guest per final screen), `open` (the sheet), `whatsapp`, `native`, `copy`
(the invitation went out, by which way), `calendar` and `google-calendar` (the night was saved),
`create-now` ("or start a game right now"). From `open` on every row carries the table's id in
`crew_id`. Today's ask keeps its `after-game` rows, in the other half and on Hanukkah evenings.

**What it brings** (existing columns):

- `opened_games.campaign = 'table'` with the table's `crew_id`: every game a table's lobby opened.
- `opened_games.campaign = 'after-game-invite'`: a game made from "or start a game right now".
  `campaign LIKE 'after-game%'` still counts every game the two asks made on the spot.
- The table's link carries `?via=table`, so a friend who creates a game of their own in the tab it
  opened also gets `campaign = 'table'` (without a `crew_id`).
- Friends' "I'm in" on a table are `crew-night` rows (`in-new`) with the table's `crew_id`.

How to read it (read-only; replace `<release time>`; leave out testers' browsers as in "Test games"):

```sql
-- The split, and the press rate: of guests who saw each ask, how many acted on it.
WITH seen AS (
  SELECT uid, IF(method = 'seen-new', 'new', 'classic') AS half, MIN(time) AS first_seen
  FROM `bullshit-wtf-prod.analytics.shares`
  WHERE content_type = 'host-invite' AND method IN ('seen-new', 'seen-classic')
    AND time >= TIMESTAMP('<release time>') AND uid IS NOT NULL
  GROUP BY uid, half
), acted AS (
  SELECT uid,
    COUNTIF(content_type = 'host-invite' AND method = 'open') AS opens,
    COUNTIF(content_type = 'host-invite' AND method IN ('whatsapp', 'native', 'copy')) AS sends,
    COUNTIF(content_type = 'host-invite' AND method IN ('calendar', 'google-calendar')) AS saves,
    COUNTIF((content_type = 'host-invite' AND method = 'create-now')
      OR (content_type = 'after-game' AND method = 'create')) AS creates_now,
    COUNTIF(content_type = 'after-game' AND method IN ('remind', 'remind-google')) AS reminders
  FROM `bullshit-wtf-prod.analytics.shares`
  WHERE time >= TIMESTAMP('<release time>')
  GROUP BY uid
)
SELECT half, COUNT(*) AS guests,
  COUNTIF(opens > 0) AS opened_the_sheet,
  COUNTIF(sends > 0) AS sent_an_invitation,
  COUNTIF(saves > 0) AS saved_the_night,
  COUNTIF(creates_now > 0) AS started_a_game_now,
  COUNTIF(reminders > 0) AS asked_for_a_reminder
FROM seen LEFT JOIN acted USING (uid)
GROUP BY half;

-- Tables that played. Not every row is a new group: anyone with the link can open the table's
-- lobby, the guest's own group included. Compare its players with those of the game the table was
-- made from (the crew's `from` in the database) before counting it as one.
SELECT crew_id, id AS pin, players, locale, time
FROM `bullshit-wtf-prod.analytics.opened_games`
WHERE campaign = 'table' AND time >= TIMESTAMP('<release time>')
ORDER BY time;
```

One table per seat: the database keeps `games/<pin>/tables/<pid>`, so a reload of the final screen
or a second tap gets the same table, link and night back (the reply then has `again: true`), and
each table keeps `from`, the pin of the game it was made from.

The real read is guests who host within 28 days, by half (`reports/queries/06` with `seen.half`
joined on the guest's uid). It is slow: about 50 guests a half each week.

**Check on a phone.** Finish a game of two or more as a guest with the switch above set to `new`:
the gold card under SHARE RESULTS reads "Know another group that would fall for this?". INVITE
ANOTHER GROUP opens the sheet; SEND ON WHATSAPP opens WhatsApp with the message and a
`bullshit.wtf/c/<id>?via=table` link. Open that link in a private window: GAME NIGHT, the date,
your name under WHO'S IN?, and a name field for the friend.

A whole run on the Firebase emulators, in English or Hebrew (a test game from a `?via=test` link, a
guest in each half, the invitation, two friends, the night, the table's first game, and the Hanukkah
evening): `node .github/smoke/emulator-invite-group.js [--locale he]`, after building `functions/`
and `game/`. It takes about five minutes.

## Opening questions

- Questions can carry `opener: true`. In a normal game, question 1 is an opener nobody in the room has
  seen; the rest are picked as before. Openers are kept for question 1, so a room meets every opener
  (30 per language) before any repeats; once a room has seen them all they join the normal bank.
  A pack game (Hanukkah) still opens with a pack question. The re-pick at START (`tick`) and Replay
  (`fork`) use the same picker, so deploy all functions.
- The 60 questions (30 English, 30 Hebrew, ids `opener-en-01..30`, `opener-he-01..30`) are in
  `functions/data/opening-questions.json`. Load them **after** the new functions are live (old functions
  would mix them into any question slot and use them up):
  `npx firebase database:update /questions functions/data/opening-questions.json --instance bullshit-wtf-prod -P bullshit-wtf-prod`
- To retire one, add its id to `retired-questions.ts` as with any question.

## Strange facts: 120 more questions

- 60 English and 60 Hebrew questions for the normal bank (no pack, no opener flag), ids
  `fact-26-en-01..60` and `fact-26-he-01..60`, in `functions/data/strange-facts-2026-11.json`.
  Each is a strange-but-true fact with one blank, the truth, three house lies and a `citation`, a
  page that states the fact. The Hebrew set is written in Hebrew, not translated, and leans on Israel.
- Nothing in the game's code changes for them, and they are not in the game until they are in the
  database. **Every release adds them itself**, in its last step (see "Question files the release
  adds" below), so nobody has to load them. By hand, if that step is ever refused (the functions
  already live pick any question without a pack):
  `npx firebase database:update /questions functions/data/strange-facts-2026-11.json --instance bullshit-wtf-prod -P bullshit-wtf-prod`
  An update writes only these 120 ids and leaves every other question as it is. Never a set or an
  import on `questions/`, which would replace the whole bank. Running it again changes nothing.
- **Edit these questions in the file, never in the Firebase console:** each release rewrites every
  one of them in full from the file, so a fix made in the console is undone by the next release.
- `functions/test/strange-facts-questions.test.js` checks the shape: one blank, lower-case answers of
  40 characters or less, three house lies none of which the game would read as the truth, no blocked
  house lie, 60 per language with ids from 01, a citation, and no repeat of the openers or the Hebrew fixes.
- Repeats: the live bank cannot be read from the repository. The set was checked by hand against the
  last copy of the bank kept in git (`functions/raw-data.json`, removed in 2017, 414 questions), the
  openers, the Hebrew fixes and the Hanukkah pack's open pull requests. A fact added to the live bank
  after that may repeat: retire the double in `retired-questions.ts`.
- To retire one, add its id to `retired-questions.ts` as with any question.

## Everyday questions: 100 more

- 50 English and 50 Hebrew questions for the normal bank (no pack, no opener flag), ids
  `everyday-26-en-01..50` and `everyday-26-he-01..50`, in `functions/data/everyday-questions-2026-11.json`.
  Each is a true, surprising fact about everyday things (food, brands, toys, words, places) with one
  blank, the truth, three house lies and a `citation`, a page that states the fact. The Hebrew set is
  written in Hebrew, not translated, and leans on Israel. They keep the nights of groups that replay
  new for longer: the picker skips what any phone at the table has seen.
- Nothing in the game's code changes for them. **Every release adds them itself**, in its last step
  (see "Question files the release adds" below). By hand, if that step is ever refused:
  `npx firebase database:update /questions functions/data/everyday-questions-2026-11.json --instance bullshit-wtf-prod -P bullshit-wtf-prod`
  An update writes only these 100 ids and leaves every other question as it is.
- **Edit these questions in the file, never in the Firebase console:** each release rewrites them.
- `functions/test/everyday-questions.test.js` checks the shape (as for the strange facts), 50 per
  language with ids from 01, and that no question's text, nor a truth longer than six letters in the
  same language, repeats any other question file in `functions/data`.
- Repeats: checked by hand against every question file in the repository, the kids' set, and the
  last copy of the bank kept in git (`functions/raw-data.json`, removed in 2017). A fact added to the
  live bank by hand after that may repeat: retire the double in `retired-questions.ts`.
- The source of each question, with the sentence that backs it, is kept with the project's notes
  (questions/fresh-2026-11/sources.md), not in the repository.

## Question files the release adds

New questions reach players only once they are in `questions/` in the live database. Every release
puts the questions of the repository's reviewed question files there itself, in its last step,
"4. Add the new questions to the database" (`.github/scripts/load-pack-questions.js`).

- **The list** is `FILES` at the top of that script, written out file by file. Today:
  - `functions/data/hanukkah-questions.json`, ids `hanukkah-26-en-NN` and `hanukkah-26-he-NN`,
    every question with `pack: "hanukkah"` (see "Hanukkah pack" below);
  - `functions/data/strange-facts-2026-11.json`, ids `fact-26-en-NN` and `fact-26-he-NN`, questions
    of the normal bank: exactly `questionText`, `realAnswer`, `fakeAnswers`, `citation` and `lang`,
    and no `pack` field;
  - `functions/data/thanksgiving-questions.json`, ids `thanksgiving-26-en-NN` (English only: the id
    rule has no Hebrew), every question with `pack: "thanksgiving"` (see "Thanksgiving pack" below);
  - `functions/data/christmas-questions.json`, ids `christmas-26-en-NN` (English only), every
    question with `pack: "christmas"` (see "Christmas and New Year pack" below);
  - `functions/data/kids-questions.json`, ids `kids-26-en-NN` and `kids-26-he-NN`, every question
    with `pack: "kids"` (see "Kids are playing" below);
  - `functions/data/everyday-questions-2026-11.json`, ids `everyday-26-en-NN` and `everyday-26-he-NN`,
    questions of the normal bank like the strange facts (see "Everyday questions: 100 more" above).
- **What it sends:** one update (`PATCH`) to `questions.json` at the database's own address, whose
  body is exactly those files. Every key must be an id of the file it stands in, and every value a
  whole question in that id's language with that file's fields and no other, or nothing is sent for
  any file. An update writes the children it names and leaves every other child of `questions/` as
  it is. Never a set or an import on `questions/`, which would replace the whole bank. Sending the
  same files again changes nothing, so the step runs on every release.
- **A new question file** is one more entry in `FILES`: the file's path and the one shape of id it
  may write, added in the pull request that adds the file (a test lists the entries, so it fails
  until it is told). There is no glob on purpose: a file that merely lies in `functions/data` is
  not loaded. Give a new file ids of its own (`<name>-<yy>-<lang>-NN`), two digits, so at most 99
  per language; a bigger set needs a second file or a wider id rule.
- **Never on the list:** `functions/data/daily-questions.json`. The daily puzzle reads its questions
  from the functions bundle; in `questions/` they would turn up in games and give a coming puzzle
  away. The script refuses that path even if it is added. `opening-questions.json` and
  `hebrew-question-fixes-2026-11.json` were loaded by hand before this step existed and are not
  listed either.
- **Edits and removals.** A question edited in a listed file is changed live by the next release.
  One removed from a file stays live: retire it in `retired-questions.ts`. Edit listed questions in
  their file, never in the Firebase console, or the next release undoes the edit.
- **If it fails,** the run is red and its summary starts "WARNING: the game was released whole, but
  the new questions were NOT added" (or "may NOT have been added"); the functions, rules and site
  released before it stand. One update carries every file, so a refusal or a bad file leaves all of
  them unwritten. Fix the cause and start a new run by hand on master, or load each file by hand:
  `npx firebase database:update /questions <file> --instance bullshit-wtf-prod -P bullshit-wtf-prod`
- `node .github/scripts/load-pack-questions.js --dry-run` prints the files and every id that would
  be sent, without sending anything.

## Thanksgiving pack and its search page

For US Thanksgiving, Thursday 26 November 2026. Nothing to run before or after the merge: the
release adds the questions itself (see "Question files the release adds").

- **The pack:** 32 English questions in `functions/data/thanksgiving-questions.json`, ids
  `thanksgiving-26-en-01..32`, each with `pack: "thanksgiving"`: the turkey, the parade, football,
  the Pilgrims, food and TV. Each `citation` is the page the truth was checked against on
  14 November 2026, and each house lie was checked as false against the same page. Pack questions
  never appear in other games. A pack game takes up to 3 of them, ones nobody in the room has seen.
- **English only.** A pack can now name the game languages it has questions in
  (`locales` in `questionPacks`, `game-model.ts`); Hanukkah names none and stays in both. The Create
  page offers the Thanksgiving pack only while English is picked on the form, `newGame` drops it
  from a game in any other language, and a crew rematch takes it only for an English crew.
- **Season:** 20 to 30 November 2026 by the date in Israel, as every season is counted, which
  covers the Friday before Thanksgiving to the end of the Sunday after it anywhere in the United
  States. In those days the Create page shows "🦃 Thanksgiving questions" ticked for every English
  game, wherever the host is; a host can untick it. Outside them the pack is still playable by link
  (`/create-game?lang=en&pack=thanksgiving`). Next year: add the days in `questionPacks`
  (2027: Thursday 25 November) and in `search-links.ts`.
- **The lobby** of a pack game says "🦃 Thanksgiving edition: new Thanksgiving questions in this game".
  The after-game ask and the results card treat it as a normal game.
- **The page:** `/thanksgiving-party-game`, English only, tag `seo-en-thanksgiving`, in the
  sitemap and the English pages' nav. Its Start button opens Create with the pack. Its share picture
  is the `thanksgiving-en` card of `graphics/more-pages.html`.
- **Home (English only):** the row of links shows "Thanksgiving" from 1 to 29 November, and the
  line above the buttons says "Thanksgiving is here: play with Thanksgiving questions" from 20 to
  29 November, by the visitor's own calendar (`search-links.ts`).
- **Until the first release after the merge has added the questions,** a Thanksgiving game is a
  normal game: the picker finds no pack question and fills the game from the normal bank.
- Tested by `functions/test/thanksgiving-questions.test.js`, `game/test/thanksgiving-page.test.js`
  and `.github/scripts/load-pack-questions.test.js`.
- To retire a question, add its id to `retired-questions.ts`. Edit a question in the file, never in
  the Firebase console: each release rewrites it from the file.

How to read it: games by `campaign = 'seo-en-thanksgiving'` in `opened_games` for the page, and
games with `pack = 'thanksgiving'` for the pack (test games out).

## Kids are playing

A switch on the Create page, "🧒 Kids are playing" ("🧒 ילדים משחקים"), under the game's length,
off by default. Nothing to run before or after the merge: the release adds the questions itself
(see "Question files the release adds"), and the analytics use the `pack` column that is already
there.

- **The questions:** 80 English and 80 Hebrew strange-but-true facts a child of 8 to 12 can
  follow, in `functions/data/kids-questions.json`, ids `kids-26-en-01..80` and `kids-26-he-01..80`,
  each with `pack: "kids"`, so none appears in a normal game. Sources are quoted in
  `docs/kids-questions-sources.md`.
- **A pack without a season.** `kids` in `questionPacks` (`game-model.ts`) has no `season`, so it is
  never ticked by default and never chosen for a crew rematch; only the switch (or
  `/create-game?pack=kids`) asks for it. Its `perGame` is 99: every question of the game is a kid
  question nobody in the room has seen, as many as there are (`pickWithPack`). Once the room has
  seen them all, the rest of the game comes from the normal bank, as for any pack; a kid question is
  never repeated. A kids game of 7 spends two on About questions, so it uses about 5 kid questions:
  about sixteen games' worth in each language (he-21..50 were added for the Hanukkah school break,
  en-21..50 for the US and UK winter break, and en-51..80 and he-51..80 for the Hanukkah nights of
  2026, so a family that plays every evening keeps getting kid questions).
- **With Special (the seasonal pack):** one pack a game. While the switch is on, the Special row
  leaves the form and the game plays kid questions only; Hanukkah or Christmas questions are not
  mixed in. Switched off, the Special row comes back as it was.
- **What the table sees:** the line under the switch, while it is on, says what it does and that
  after the 80 kid questions the usual questions follow. The lobby shows no pack line for a kids game, so nothing
  on the table's screens promises kid questions in a game that has run out of them.
- **Replay** keeps the switch (it carries the pack); a crew rematch does not (it takes the season's
  pack, as before).
- **Analytics:** `pack = 'kids'` on `opened_games` and `closed_games`, the column the Hanukkah pack
  added. No new column. See `functions/bigquery/2026-11-kids.sql`.
- **Until the first release after the merge has added the questions,** a kids game is a normal game.
- Tested by `functions/test/kids-questions.test.js`, `game/test/kids-switch.test.js` and
  `.github/scripts/load-pack-questions.test.js`.

## Christmas and New Year pack

For office parties, Christmas and New Year's Eve, English games only. Nothing to run before or
after the merge: the release adds the questions itself (see "Question files the release adds").
It must merge by Friday 27 November to be live on 1 December.

- **The pack:** 34 English questions in `functions/data/christmas-questions.json`, ids
  `christmas-26-en-01..34`, each with `pack: "christmas"`: Christmas customs around the world,
  winter, and New Year's Eve. Nothing about any faith's beliefs. Each `citation` is the page the
  truth was checked against on 14 November 2026; the Marketer's sources and Product's review sit
  with the project's notes, not in the repository.
- **English only,** as Thanksgiving: `locales: ['en']` in `questionPacks`.
- **The default depends on the game's language.** A pack can now name the languages that get it by
  default in its season (`seasonIn`; without it, every language it fits). Hanukkah has
  `seasonIn: ['he']`. So from 1 December to 2 January (by the date in Israel, which is New Year's
  Eve until midnight on the US West Coast) the Create page ticks "🎄 Christmas and New Year
  questions" for an English game, and from 1 to 13 December "🕎 Hanukkah questions" for a Hebrew
  one. A crew rematch takes the same pack by the crew's language. Hanukkah stays one tap away for an
  English game: the Hanukkah page's Start button (`?pack=hanukkah`). Seasons may overlap only
  between packs that no one language gets by default (a test checks each language).
- **The lobby** of a pack game says "🎄 Holiday edition: new Christmas and New Year questions in this game".
- **The pages:** the Christmas, New Year's Eve and office party pages' Start buttons now open
  `/create-game?lang=en&pack=christmas` (before: `pack=none`), in season and out of it.
- **Home (English only):** from 1 December to 1 January, by the visitor's own calendar, the line
  above the buttons says "The holidays are here: play with Christmas and New Year questions" and
  links the Christmas page, in place of the Hanukkah line. The Hebrew home keeps the Hanukkah line.
- **Until the first release after the merge has added the questions,** a Christmas game is a normal
  game, as with every pack.
- Tested by `functions/test/christmas-questions.test.js`, `game/test/christmas-pack.test.js` and
  `.github/scripts/load-pack-questions.test.js`. Next year: new days in `questionPacks` and in
  `christmasSeasons` (`search-links.ts`).

How to read it: games with `pack = 'christmas'` in `opened_games` (test games out), and the three
pages' tags as before.

## Hanukkah pack and campaign tags

- Questions can carry `pack: "hanukkah"`. Pack questions never appear in normal games. A pack game
  (`newGame` with `pack`, Replay of a pack game, or a crew rematch in the pack's season) mixes up to 3
  pack questions nobody in the room has seen, the first one opening the game. The room re-pick at START
  (`tick`) keeps the pack, so deploy all functions.
- The pack's questions live in `questions/hanukkah-*` in the database. Load them only **after** the
  new functions are live: old functions would mix them into every game.
- The repository's set is `functions/data/hanukkah-questions.json`: 77 English and 72 Hebrew questions,
  ids `hanukkah-26-en-01..77` and `hanukkah-26-he-01..72` (a room that plays three games on each of the
  eight nights uses 72 in its language; a pack question never repeats in a room), with the ones the two Hanukkah pages name (the
  astronaut's dreidel, Thanksgivukkah, who made the sufganiyah the holiday food). The pack turns on
  by itself on 1 December.
- **Every release adds this file to the live question bank by itself**, in the last step, "4. Add
  the new questions to the database" (`.github/scripts/load-pack-questions.js`), together with the
  other listed files ("Question files the release adds", above). It sends one
  update (`PATCH`) to `questions.json` at the database's own address, whose body is exactly the
  file: every key must be a `hanukkah-26-en-NN` or `hanukkah-26-he-NN` id, and every value a whole
  question with `pack: "hanukkah"` in its id's language, or nothing is sent. An update writes the
  children it names and leaves every other child of `questions/` as it is; it is what
  `firebase database:update /questions <file>` sends. Never a set or an import on `questions/`,
  which would replace the whole bank. Sending the same file again changes nothing, so the step
  runs on every release. A question edited in the file is changed live by the next release; one
  removed from the file stays live (retire it in `retired-questions.ts`).
  **Edit these 149 questions in the file, never in the Firebase console:** each release rewrites every
  pack question in full from the file, so a fix made in the console is undone by the next release
  unless the same fix is in the file.
  The run's summary says how the step went. Its verdict starts "A whole release ... and the new
  questions are in the database" when it passed, and "WARNING: the game was released whole, but the
  new questions were NOT added" (or "may NOT have been added", when the update got no clear answer) when it
  failed. The run is red then, but the functions, rules and site released before it stand. A line
  under the verdict says why: the database refused the update, nothing was sent (a bad file, or the
  project's database not as expected), or no clear answer. Fix the cause and start a new run by hand
  on master, or load the file by hand with the command below.
  Why not the tool's command: `database:update` first asks the Firebase Realtime Database
  Management API for the database's details, and that API is off in the Google project. The
  database's own address does not need it; the access check already reads the live rules there with
  the deploy account and the same two sign-in scopes (`userinfo.email`, `firebase.database`).
  Whether Google lets the deploy account *write* there is decided on the first run from `master`:
  if not, the step fails with Google's status, the release before it stands, and the command below
  is the way to load the file by hand.
  `node .github/scripts/load-pack-questions.js --dry-run` prints what would be sent, without
  sending anything. By hand, as before:
  `npx firebase database:update /questions functions/data/hanukkah-questions.json --instance bullshit-wtf-prod -P bullshit-wtf-prod`
  It adds questions and changes none. If the console already shows other `hanukkah-*` questions on the
  same facts, retire the doubles (`retired-questions.ts`), or a room can meet one fact twice.
  Without any pack question in the database, a Hanukkah game is a normal game under a Hanukkah banner.
- After a Hanukkah game, from the eve of the first candle to the eighth (`HANUKKAH_CANDLES` in
  `host-ask.ts`), a guest's ask reads "Lighting with the other side of the family? Start a game there."
  and REMIND ME reads "Another candle tomorrow: play again", saving tomorrow evening, with a link that
  opens a Hanukkah game.
- The create page offers the pack from `?pack=hanukkah`, and switched on by default during the season
  in `questionPacks` (game-model.ts). The lobby shows a Hanukkah line and the results card says so.
- `?lang=he` or arriving on a `/he` address makes Hebrew the default on the create page.
- A post's `?via=<tag>` (not one of the join sources) is sent with the game the tab creates and kept as
  `campaign`. The SEO pages pass it on to their Start button. The tags `test` and `test-<anything>` are
  reserved for play-tests (see "Test games" at the end): never put them on a real post.
- Database rules: `games/$pin/pack` is readable. BigQuery: run `functions/bigquery/2026-11-hanukkah.sql`
  once (NULLABLE `pack` and `campaign` on opened_games and closed_games).
- Images: `graphics/hanukkah.html`, rendered with `node graphics/render-hanukkah.js <assets> <posts>`.

## Step zero analytics and search basics (second change)

**Before deploying the functions**, add the new BigQuery columns once:

```sh
bq query --use_legacy_sql=false --project_id=bullshit-wtf-prod < functions/bigquery/2026-11-step-zero.sql
```

It only adds NULLABLE columns: `creator_uid`, `origin`, `parent_pin` on `opened_games`
and `closed_games`, and `via` on `users`. If it is skipped, inserts still succeed (the
functions set `ignoreUnknownValues`) but the new fields are dropped, so nothing is measured.
The same file holds the read-only queries for host return rate and joins by source.

What it records:
- `creator_uid`: the anonymous uid of the browser that created the game, or pressed
  Replay. The client now signs in anonymously before creating, which reuses the uid
  the browser already has.
- `origin`: `create` or `replay`; `parent_pin`: the finished game a replay came from.
- `users.via`: `pin` (typed), `link` (join link without a tag), `qr`, `results`, `host`
  (the creator joining their own game), `replay`, `other`; NULL from old clients still
  open in a tab.

Search basics, written into `game/dist` by `game/seo/build-pages.js` after the Angular
build: eight plain HTML pages (how to play, party games on your phone, Hanukkah, Purim;
English at `/…`, Hebrew at `/he/…`, linked with hreflang), `sitemap.xml` and
`robots.txt`. `firebase.json` turns on `cleanUrls`, so `/how-to-play` serves
`how-to-play.html` (and `/how-to-play.html` redirects to it). The home page gets a real
title and description, Open Graph tags as `property` (chat apps ignore `name`), and
structured data. After deploying, submit `https://bullshit.wtf/sitemap.xml` in Google
Search Console (needs the owner's Google sign-in).

Checks: `cd functions && npm test` (all function tests, no Firebase project or
credentials needed; `PRINT_ROWS=1` prints every row the run would send to BigQuery).

## After a game: the ask to host, counted results shares, and a gentler REMATCH

- **The ask.** On the final screen, a player who did not host the game sees a card under SHARE
  RESULTS: "Playing with other people this week? Start your own game", with START MY OWN GAME and
  REMIND ME. The host (the phone with the host key, the marked host row, or the creator of an older
  game), a big screen and a solo player do not see it. START MY OWN GAME opens Create in the game's
  language; the game it makes carries the campaign tag `after-game`. REMIND ME downloads a calendar
  entry for the coming game night (Friday 21:00, the crew page's default; it was Thursday for
  Hebrew until the Friday crews change), with a link to Create tagged `after-game-remind`, and then offers Google
  Calendar. The join page of a game that is over shows the same ask, shorter (tags
  `after-game-late` and `after-game-late-remind`). Create now reads `?via=` on its own address.
- **Counting.** `onShare` accepts three more content types in BigQuery `shares`: `results`
  (whatsapp, native, copy, download: shares of the results card, counted nowhere before),
  `after-game` and `game-over` (create, remind, remind-google: presses on the ask). No schema
  change, nothing to run. The saved queries, with the measure (guests who later host: 8% today,
  target 12%, read on Android) are in `functions/bigquery/2026-11-after-game.sql`.
- **REMATCH.** It used to move every phone to the new lobby at once, so the fastest finger decided
  whether anyone else could share, save the crew or read the screen. Now only the phone that
  pressed REMATCH (and a big screen) goes at once. On the other phones REMATCH becomes JOIN THE
  REMATCH, with "Alice started a rematch" under it. Every player already has a seat in the new
  game, so the host can start whenever; when it starts, a phone still on the final screen follows,
  unless its player has the share sheet or the crew form open, and then it follows when that closes.
  Client only: the server's Replay is unchanged.
- **Deploy order:** functions first (all of them, as always), then hosting. With the new client on
  the old functions the game works and the new presses and results shares are just not counted.
  No rules change.
- The share service no longer calls Google Analytics (`gtag`); the tag recorded nothing.
- Not checked on real phones: how an iPhone and an Android phone open the downloaded calendar file.

## Front door: the phone home page says what the game is

Client only. No new function, rule, table or column; nothing to run before the merge.

- Above the menu, one line: "Everyone writes a lie. One answer is true. Fool your friends." and its
  Hebrew (`pitch` in `home-strings.ts`).
- A browser that holds nothing of the game (no seat, host key or crew) also gets a small picture of
  one round in three frames: write a lie, find the truth, see who fell for it. It is text and CSS
  drawn like the game's own screens, with one real opening question, so it adds no image and no
  request (about 2.7 KB to the compressed app). A phone that asks for reduced motion gets the reveal
  frame, still.
- Create leads the menu for a stranger, for anyone who came from a post, and for a browser that has
  hosted. Join stays on top only for a browser that has played and never hosted. Both are always on
  the first screen, one tap each; crews stay above everything. The rules are in
  `game/src/app/pages/landing/front-door.ts`, tested by `game/test/front-door.test.js`.
- The Create button carries the post's tag on its own address (`/create-game?via=<tag>`), and the tag
  of the page load is also kept in memory, so a game is counted for its post even where the tab's
  storage is blocked or the Create page is reloaded.
- The desktop home page and the plain search pages are unchanged.

How to read it (compare the two weeks before the release with the two after, test games out):

- New hosts a day: browsers in `opened_games` not seen in the year before.
- The share of new lobbies that reach 2 players, and "start alone" presses in `shares`.
- Games by `campaign` in `opened_games`, once posts go out.
- Once the visits table exists: created games per first home page view.

## The home for visitors from search: a code box and a facts line

Client and one value in the functions. No new function, rule, table or column; nothing to run before
the merge.

- At the top of the phone home (`/m`) and of the computer home (`/d`), in English and Hebrew: "Got a
  code? [ ____ ] Join". Join checks the PIN with `validateGameName` (the PIN page's own check), then
  opens `/join-game/<PIN>?via=home` (`/he/join-game/...` from the Hebrew home) on the nickname. What
  was typed keeps its letters, in capitals, so `abcd` finds game ABCD. A wrong PIN or a full game is
  said under the box, in the PIN page's words; a game that is over goes on to its join page, which
  says so and offers its rematch. The database and sign-in start only on that press.
- Under the pitch, one line: "Free · no app · 2 to 12 players, each on their own phone" and its
  Hebrew (`facts` in `home-strings.ts`).
- Create still leads the phone menu for a visitor with no code, and stays whole on a 360 x 640
  screen (its foot at about 500 px); the big Host button stays on the first screen of a computer.
- A join from the box is counted in `users.via` as `home`, a new value in the column that exists
  (`JOIN_SOURCES` in `functions/src/controllers/analytics.ts`, `known` in `join-source.ts`). A join
  of a test game is still `test`. An old functions release counts it as `other`.
- Rules in `game/src/app/pages/landing/front-door.ts` and `code-box.ts`, tested by
  `game/test/home-code-box.test.js` and `functions/test/step-zero.test.js`. Play it on the
  emulators, in both languages: `node .github/smoke/emulator-home-code.js [--locale he]`, after
  building `functions/` and `game/` (SHOTS=<dir> saves the screens).

How to read it (first visits from a search engine to `/`, Thursday to Sunday after the release,
against 24 of 35 Hebrew phones, 8 of 19 other phones and 5 of 13 computers before):

- Visits that press anything, by device and browser language, in `analytics.visits`.
- Code-box joins: `SELECT DATE(time) AS day, COUNT(*) FROM analytics.users WHERE via = 'home' GROUP BY day`.

## Friday crews: Friday by default, every Friday in the calendar, and the save-crew offer

Friday has 2.4 times the games of any other day, in Hebrew too, and a group that plays every week
is the cheapest active player there is.

- **Friday by default.** The crew page's NEXT GAME NIGHT is the coming Friday at 21:00 in every
  language (Hebrew crews got Thursday before). The guest's REMIND ME on the final screen uses the
  same default, so it is Friday too.
- **Every Friday in the calendar.** Under the one-night invite, the crew page offers EVERY FRIDAY IN
  MY CALENDAR (the weekday follows the picked night): a calendar file that repeats weekly
  (`RRULE:FREQ=WEEKLY`), at local time, with the crew link in its text and URL, and one UID per
  crew so adding it again updates it. Shared into the chat on phones that share files, downloaded
  elsewhere, and offered as a weekly Google Calendar link in the phone's time zone.
- **Save this crew, before SHARE.** On the final screen of a group's second game (a REMATCH, or the
  same friends another night), SAVE THIS CREW moves above SHARE RESULTS with one line on why. Other
  games keep it at the bottom. How "second game" is known: the server marks a rematch
  (`games/<pin>/parent`), but the rules hide it from the client and changing them is the owner's
  step, so each phone keeps its last 12 finished games (PIN, time, players' names) in local storage
  and compares: at least half of this game's players, and two at least, were in a game it saw end in
  the last 60 days. A phone that only joined this game, or lost its storage, does not know; another
  phone at the table usually does.
- **Counting.** `onShare` takes `crew-night` methods `weekly-share`, `weekly-download`,
  `weekly-google`, and a new content type `crew-save` (`repeat-offer`, `bottom`). No schema change.
  Queries: `functions/bigquery/2026-11-friday-crews.sql` (crews on two or more days, players back on
  a second day, the presses).
- Deploy order: functions, then hosting. No rules change. With the new site on old functions the
  game works; the new presses are just not counted until the functions are live.

## Refused joins and answer waits

Three numbers the fun plan ranks on, measured from the release that carries this on.

- **A ninth player.** When `join` answers "game is full" it now also writes one row to BigQuery
  `analytics.refused_joins`: the PIN, the time, the number of players, whether the game had left the
  lobby, its language and its campaign tag. Nothing about the player who was turned away.
- **The wait.** Each `question_results` row gets `lie_span_s` and `pick_span_s`: seconds from the
  first to the last lie, and from the first to the last pick. The server keeps the arrival times at
  `games/$pin/answerTimes`, which no rule opens, so no phone can read or write it. Lies are timed by
  the `answer` function, picks by the `onAnswerSelection` trigger with the time of the write.
- **Lies that fool nobody.** Each `question_results` row gets `unpicked_lies`.
- **BigQuery: run `functions/bigquery/2026-11-refused-joins-and-waits.sql` once, before the merge**
  (it creates the table and adds three NULLABLE columns). Until then no game is affected: question
  rows land as before without the three numbers, and each refused join logs "Bigquery Insert failed"
  and is not counted. The same file says how to read the numbers and holds the read-only queries.
- Test games: `refused_joins.campaign` carries the game's tag, so a test game's rows are left out
  by the tag; `question_results` is filtered by PIN, as before.
- Deploy: functions only (all of them, as always). No rules change, no hosting change.
- Checks: `functions/test/waits.test.js` (in `npm test`) plays a whole game of 8 with a ninth join
  refused and prints its rows, then plays it again against tables as they are before the SQL is run.
  `node test/full-table.js` plays the same game in real time against the database emulator.

## The new look, Build 1 (homes, create, join, how to play, the search pages)

A style change only. No word, title, heading, meta tag, structured data, address, `?via=` tag,
analytics call or 50/50 split changes; no function, no database rule and no setting. It goes out
with the site step of a normal release, and nothing has to be deployed before or after it.

What it is:

- **Fonts** in `game/src/assets/fonts`: Karantina (headlines) and Rubik (text), four `woff2` files,
  65 KB together, each with its licence (SIL Open Font License) beside it. The site serves them
  itself, from `/assets/fonts/`.
- **The search pages** (`game/seo/build-pages.js`, all 45): their one `<style>` block is now
  compiled at build time from `game/src/styles/new-look-pages.scss` by `game/seo/pages-style.js`,
  and the link to Google Fonts became two font preloads. These pages now load nothing from any
  other site. The daily puzzle, the 404 page and the privacy pages are not part of it.
- **The game client**: `game/src/styles/new-look.scss`, imported through `new-look-build-1.scss` as
  the last line of `styles.scss`. It is a layer over today's styles, and it is on only while one of
  these pages is on screen: the phone home, the computer home, create, join (with the nickname
  step), how to play and present. Every other page is drawn exactly as before: all the game's own
  screens, the crew and challenge pages, the CrazyGames home. So `index.html` still loads the icon
  font and the two Google faces, which those pages use. Colours, sizes and timings are in
  `_tokens.scss`, shared with the search pages.
- **The layer's on-switch** is the class `bs-new-look` on `<html>`. The app sets it from the address
  on every page change (`game/src/app/services/new-look.ts`, called in `app.component.ts`), and every
  rule of the layer sits under it. It replaced a `:has()` test of the whole page, which made the
  browser restyle everything on every change, on game screens too. One address differs from that
  test: a big-screen link that carries its code (`/present-game/<PIN>`) keeps today's look, since it
  shows a spinner and then the lobby; if its code is wrong, the form it shows is today's too.

What it rests on:

- The class is set only in a browser that knows the CSS `:has()` selector (Safari 15.4 and later,
  Chrome 105, Firefox 121), the same browsers that got the layer while `:has()` was its switch. An
  older one gets no class and shows the pages before a game as they were; the search pages don't
  depend on it and get the new look everywhere.
- `text-wrap: balance` (headlines) is skipped by a browser that lacks it: the lines break as usual.
  The diamond list marks on the search pages fall back to round ones in Safari.
- It was pictured in Chromium only. Not seen on a real iPhone, in Safari or on a TV.
- The home's code box: the hint ("GAME PIN", "קוד המשחק") shows whole from 320 px wide in both
  languages. Under 360 px the question "Got a code?" takes its own line above the box.

To undo it, revert in a pull request and merge it, like any rollback here. The two halves come
off separately, and each was built and tested alone:

- the search pages: `git revert` the commit "New look: the search pages";
- the game client: `git revert` the commit "New look: a root class as the on-switch, and the code
  hint whole" first, then the commit "New look: homes, create, join and how to play" (in that
  order: the second one alone no longer reverts cleanly);
- both: revert all three, or `git revert -m 1` the merge commit. The font files can stay; nothing
  loads them once both are off.

Build 2 (the game's own screens) changes the import in `styles/new-look-build-1.scss` to the
whole layer and then drops the two outside font links from `index.html`.

## Known leftovers

- npm audit reports moderate issues in transitive Google libraries (functions) and many
  in the 2017-era client toolchain (build-time only).
- raven-js is retired; moving to the current Sentry SDK needs a newer Angular.

## Final screen (winner, best lies, rematch, share)

The final screen celebrates the winner (or the tie), shows each player's place and their best lie
("NICKELBACK" · fooled 2 players), a BIGGEST BULLSHITTER badge for whoever fooled the most players,
a big REMATCH button (the same Replay as before: same players, new questions, and a crew game stays
a crew game) and SHARE RESULTS. Everything on it, the crew panel and the share sheet follow the
game's language (English or Hebrew, right to left). The results card and the share text carry the
best lie.

- Data: `tick` adds to `games/$pin/highlights/$pid` (text, fooled, points, question, total fooled) as
  each reveal starts. Only players' own lies that somebody picked count. `games/$pin/highlightsFrom`
  is the question it started counting from: the screen says "Nobody fell for their lies" only when it
  is 0, so games running across a deploy never claim that wrongly.
- Big screen: the winner card and the list (two columns above 4 players); REMATCH and SHARE stay on
  the phones.
- Deploy order: functions (all 18: `tick`, `phaseTimer`, `answer`, `onAnswerSelection` and
  `onRevealDone` all move the game on), then rules (`highlights` and `highlightsFrom` readable), then
  hosting. Without the new functions or rules the screen still works, just without the lies.
- No BigQuery change.

## Staged reveal (a 50/50 test)

Half of new games get a staged reveal; the other half keep the reveal as it was. Which half a game is
in follows from its PIN (`stagedHalf` in `functions/src/controllers/big-reveal.ts`), and it does
not depend on the round-1 lie helper, which every game has had since 13 November 2026. Timing in `game-model.ts` (`revealSchedule`,
`stagedRevealTiming`), the page in `game/src/app/pages/reveal-the-truth`, its words in
`game/src/app/pages/game-strings.ts`.

- What a staged game shows: each row in three beats (the answer, who picked it, who wrote it, 2.4 s a
  row on phones), earlier rows folded to one line, "And the truth is…", a "You fooled …" flash on
  the writer's phone, then each player's result and the scores with every player's change. In the
  game's language, like every game screen. There is no separate scoreboard: its phase lasts 0 ms and
  the server leaves it in the same run.
- Sound on phones, staged games only, and only when the game has no big screen: the stings and
  the clock tick that a big screen plays. A mute button in the header, remembered on the phone
  (`BS_MUTED`). An iPhone in silent mode stays silent and iPhone browsers do not vibrate.
- Only a game made by a client that asks for it (`stagedReveal: true` on `newGame`, `fork`,
  `crewRematch`) is in the test. So the usual order, functions first and the site after, is safe: until
  the site is live no phone asks, no game is flagged, and every game plays as before. A game already
  in play at the release has no flag and keeps its timing. A phone still on the old site inside a
  staged game shows today's faster rows, waits for the longer phase to end, and passes through the
  scoreboard page in a blink; its game is never held up.
- How phones learn it: the server keeps `games/$pin/bigReveal` (`true` staged, `false` the other half,
  absent for a game outside the test), which phones cannot read, and writes `staged: true` on every
  `games/$pin/state` of a staged game, from the lobby on. Phones already read the state.
- Deploy: functions, then hosting. **No rules change and no BigQuery change.**
- Reading the test: no column. The half is worked out from the PIN in any table that has it:
  `MOD(TO_CODE_POINTS(SHA256(CONCAT('big-reveal:', UPPER(id))))[OFFSET(0)], 2) = 1` is the staged
  half. `functions/bigquery/2026-11-big-reveal.sql` holds the read queries: players still picking on
  the last question, and rematches per game, by half. Read from the time the site went live. The PIN
  cannot say whether a game was in the test: a game made from a tab left open since before the
  release plays the reveal as it was whatever its PIN.
- Mute taps are counted in the `shares` table as `content_type = 'sound'`, `method` `mute` or
  `unmute`. They are not shares: leave them out of share counts.
- Big screen, both halves: sizes on the reveal follow the screen's height, earlier rows fold to one
  line and the page follows the newest row, so the truth is on screen at 1280x720 and 1920x1080.
- To end the test: make `drawBigReveal` return `true` (everyone staged) or `undefined` (nobody), and
  deploy the functions. No client change is needed either way.

## Laughs on lies

During the reveal, in both the staged reveal and the plain one, every lie, house lies included, has a
laugh button on the phones of the players who did not write it: tap as many lies as you like, each once.
House lies take laughs so that no button tells the room that the house wrote a lie before its
writer beat; their laughs show on the reveal and are credited to nobody, so the funniest lie is always a
player's. Counts show beside each lie only from its row's writer beat, on every phone and the big
screen: a house lie can take a laugh from every player and a player's lie from all but its writer, so a
count alone could tell (in a 3-player game, 2 laughs on a lie you did not laugh at). A tap before the
beat still counts; the button looks pressed, with no number. Players' lies nobody picked are no longer a
grey footnote: once every row is shown they get rows of their own (the lie, who wrote it, its laughs).
The final screen marks the writer of the most laughed-at lie FUNNIEST LIE and shows the lie with its
count. Laughs give no points. Code: `laughCount`, `canLaugh`, `addLaughs`, `funniestLies` and
`LAUGH_HOLD_MS` in `game-model.ts`, `functions/src/controllers/laugh.ts`, the reveal page and the final
screen; the words in `game-strings.ts` and `final-strings.ts`.

- How a laugh is written, with no rules change: phones may not write the reveal rows, so a laugh goes
  through the new HTTP function `laugh` ({ pin, pid, text }), like a lie goes through `answer`. The
  server takes it only from a player of the game, only while the reveal (or its scoreboard) is on, only
  on a lie (a player's or a house lie, never the truth) and never the player's own, and writes `games/$pin/revealAnswers/<row>/laughs/<pid>`
  in a transaction on that row. Phones already read `revealAnswers`, so the counts reach them live.
- Who wrote a lie is never shown earlier than before: a count says how many laughed, not who wrote it,
  and the rows of lies nobody picked appear when the old footnote did (once every row is shown).
- The hold: when a player's lie went unpicked, the reveal lasts `LAUGH_HOLD_MS` (1 s) longer, both
  reveals, phones and big screen, since those rows appear only at the end. NEXT from everyone still ends
  it early. A game with every lie picked keeps its timing.
- The funniest lie: as each question ends (leaving its scoreboard), the server keeps each writer's most
  laughed-at lie in `games/$pin/highlights/<pid>/funny` ({ text, laughs, q, n }). The final screen
  shows one lie: the most laughs, then the later question; co-writers share it.
- Old pages: a phone on an older site shows the reveal as before (its footnote, no buttons, no counts)
  and the longer phase passes unnoticed. A new page against older functions gets 404 from `laugh`; the
  tap is taken back on the phone and nothing else changes.
- Deploy: functions, then hosting. **No rules change and no BigQuery change.**
- Measuring, for later: each question's rows with their laughs are already kept in the database's
  question history (`qHistory`, field `a`, written as the question ends). For BigQuery, the owner would
  add two columns to `question_results`, `laughs` (laughs on the question) and `laughers` (players who
  laughed at least once); then "share of reveals with at least one laugh" is
  `COUNTIF(laughs > 0) / COUNT(*)` and "laughs per player per game" is `SUM(laughs) / SUM(players)` per
  game, read alongside rematches and shares per finished game.

## Test games (play-tests that do not count as players)

Every play-test on the live site must start from a test link, so that its rows mark themselves and
stay out of the usage numbers. Nicknames no longer matter.

**How to set the mark.** The tester who hosts opens the site with a test tag, then creates the game
in that same tab:

```
https://bullshit.wtf/?via=test
https://bullshit.wtf/?via=test-qa-lobby      (any name after "test-": lowercase letters, digits, dashes)
https://bullshit.wtf/he?via=test             (Hebrew)
```

The tag stays with the tab until it is closed, so every game created in it is a test game. The other
testers join as usual (invite link, QR code or typed PIN): the mark is on the game, not on them. To
check before playing, the create request (`newGame`) in the browser's network panel carries
`campaign: "test"`.

**What carries the mark.** No new BigQuery column: it travels in columns that already exist.

- `opened_games.campaign` and `closed_games.campaign` are `test` (or `test-...`).
- Every `users` row of a test game has `via = 'test'` in place of the join's real source. The server
  writes it from the game, so a lobby that never starts is marked too.
- Replay keeps the mark (other campaign tags are still not carried by Replay). A crew saved from a
  test game keeps it for its rematches.
- `question_results` and `forks` have no column for it: leave them out by PIN. `shares` has no PIN:
  leave them out by browser (any uid that joined a test game).

**Reading the numbers.** `functions/bigquery/2026-11-test-mark.sql` holds the filters and the
`test_pins` list to paste into a query, and the three daily numbers with tests out. The saved queries
in the other files there leave marked games out. The tests of 5 to 11 November 2026 were played
before the mark and carry none; that file keeps their PINs as a fixed list for windows that include
those days (the old rule went by nicknames and network addresses, which join rows lose after 30
days: see "Old join rows lose their nickname and address").

**What the mark does not cover.**

- A game created in a tab that arrived without the tag, even when testers play it. Start again from
  a test link.
- A tester who joins a real game: that game stays a real game.
- A crew page opened on its own in a test tab: a rematch is marked only when the crew was saved from
  a test game.
- Page views in the visit beacon's log lines and errors in Sentry are not marked.

**Deploy.** Functions only (`fork`, `onJoinGame`, `createCrew`, `crewRematch`; deploy all, as always).
No BigQuery change, no rules change, no hosting change: the client already sends the tag. The lie
helper's saved measure in `functions/bigquery/2026-11-round1-coach.sql` changed at the same time:
"reached round 2" is 100% in both arms since the server moves games on, so it is now "half or more
of the players picked an answer on a round-2 question".

Checks: `functions/test/test-mark.test.js` (in `npm test`).

## Old join rows lose their nickname and address

BigQuery `analytics.users` keeps a row for every join of a game, with the nickname as typed and the
network address the join came from. Until 3 Dec 2026 nothing ever removed either. That day one
statement, run by hand, emptied both on the 1,137,443 rows dated before 3 Nov 2026 14:30 UTC. From
this release a daily job keeps it so: `nickname` and `ip` are emptied on every join row once it is
30 days old. The owner decided this on 3 Dec 2026. The code is
`functions/src/controllers/join-blank.ts`.

- **Functions only. No new function, no rule change, no schema change, no site change.** Nothing to
  run before the merge. One thing to look at after it: whether the functions' account may run the
  statement at all (see "The rights it needs" below).
- **The first run after the release is a write to production data.** It comes in the first quiet
  hours after the deploy and empties both fields on every row from 3 Nov 2026 14:30 UTC up to 30 days
  before that run: 922 rows if it runs on 15 Dec 2026, 1,709 if on 22 Dec (counted 3 Dec). After
  that, about 100 rows a day.
- **The statement**, and the whole of what the job ever writes in BigQuery:

  ```sql
  UPDATE `bullshit-wtf-prod.analytics.users`
  SET nickname = NULL, ip = NULL
  WHERE time < TIMESTAMP_MILLIS(@cut_ms)
    AND time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)
    AND (nickname IS NOT NULL OR ip IS NOT NULL)
    AND (
      SELECT COUNT(*)
      FROM `bullshit-wtf-prod.analytics.users`
      WHERE time < TIMESTAMP_MILLIS(@cut_ms)
        AND time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)
        AND (nickname IS NOT NULL OR ip IS NOT NULL)
    ) <= 100000
  ```

  It is a fixed text. `@cut_ms`, a number, is the only thing that changes: the time of the run less
  30 days. The first three conditions say which rows; the last counts those same rows and lets the
  statement change them only if they are 100,000 or fewer (see "A run is bounded"). No row is deleted, no other column is written (the browser string, `useragent`, stays, and
  so do `uid` and `pin`), no other table is read or written, and nothing about the table itself is
  changed (no expiry, no partitions). A row with no `time` is never touched.
- **Never a row under 30 days old.** A row goes blank only if it is older than the cut the function
  worked out *and* older than 30 days by BigQuery's own clock (the second line of the WHERE). The
  function also refuses a cut later than 30 days before its real clock. So a wrong clock on either
  side can only leave rows for a later run. A row exactly 30 days old goes with the next day's run.
- **A run is bounded.** It first counts the rows it would change (the same three conditions, read
  only). No row: no statement is sent. More than 100,000 (`MAX_ROWS`; the busiest 30 days ever, in
  spring 2020, brought 74,107 joins): it writes nothing, logs an error, and does not try again that
  day. That is no day's work but a table put back from its history, rows loaded from somewhere, or a
  job held for very long. The job does not wait for a person by itself: every day's run counts again
  and logs the same error, and the first day the count is 100,000 or under, it runs. So a person
  looks at the first such error, and either sets the switch, empties the rows by hand, or raises the
  limit in a release. The statement holds the same limit itself, in its last lines: if more than
  100,000 rows are due at the moment it runs, whatever the count said a second before, it changes
  none (and the run is a failed one). Each statement may bill at most 1 GiB (BigQuery refuses a query
  that would read more; the table is 200 MB). BigQuery stops the count after 10 s and the statement
  after 20 s, and the function stops waiting 3 s later (the one-time statement of 3 Dec, over 1.1
  million rows, took 4.6 s). Each read and write of the switch and the notes is given up after 4 s.
  A copy of a function that was held up for more than 30 s since it was called writes nothing. A call
  ends within 57 s at the worst, inside the 60 s a function may run.
- **When it runs.** There is no timer: a scheduled function would be the game's first, and needs
  Cloud Scheduler and Pub/Sub switched on in the project. The job rides on two functions that already
  run and whose answer no phone waits for: `onJoinGame` (which writes the join rows) and the visit
  beacon. The first call of a UTC day between **02:00 and 12:00 UTC** starts that day's run. Outside
  those hours a call only looks at the clock. Inside them, each running copy of the two functions
  asks the database at most once in five minutes whether the day's run is still due, until it has
  seen that it is done: a read of a few hundred bytes, and before this change the visit beacon read
  no database at all. In Israel that is 04:00 to 14:00 in winter and 05:00
  to 15:00 in summer, on every day of the week: never an evening. In the 18 days from 15 Nov to 2 Dec
  2026 every day had visit rows in those hours (59 at the least), and the first visit row or join
  came 30 minutes after 02:00 UTC on the median day and 2 hours 6 minutes after on the latest. A day
  with no visit and no join in those hours has no run, and the next day's run covers it.
- **A day that fails loses nothing.** The cut is worked out afresh at every run, so the next run that
  succeeds empties everything that is 30 days old by then. At most three runs start in a day, half
  an hour apart at the least, inside the same hours; a copy that dies mid-run, or a database
  connection that drops as the run is claimed, uses one of the three. When the switch or the notes
  cannot be read, no run starts and none is used up: the next look tries again. BigQuery cannot
  change a row written in the last minutes; rows 30 days old are far from that, and if it ever
  refuses the statement for it, that is a failed run like any other. A run that failed at the
  statement because its answer never came may have emptied its rows all the same (those rows, no
  others). Running twice changes nothing: the second run finds no row.
- **To hold it without a release:** in the Firebase console of `bullshit-wtf-prod`, Realtime Database,
  set `qHistory/joinBlank/off` to `true`. Anyone who may edit that database in the console can set it
  (the project's owners and editors); no phone can, the rules keep `qHistory` to the server. Any value
  but `false`, `0` or nothing holds the job, and so does a plain value typed one level too high, at
  `qHistory/joinBlank` itself. It is read before a run is claimed and once more right before the
  write; a statement already sent is not called back. A running copy of a function looks
  at most every five minutes, so allow that long. **The job cannot clear the switch:** the only path
  it ever writes is `qHistory/joinBlank/run`, its own notes. Remove `off` to let it go on; the next
  run then empties everything that passed 30 days meanwhile. If the switch cannot be read, nothing is
  written.
- **Its notes**, at `qHistory/joinBlank/run`: `done` (the UTC day of the last run that finished),
  `last` (`at`, `cut`, `due`, `rows` of that run, times in milliseconds), `total` (rows emptied by
  the runs whose note was kept), and `day`, `tries`, `at`, `lease` (the run of the day and who holds
  it). Counts and times only. Deleting the node does no harm: a copy that has not yet seen the day
  done runs again and finds nothing.
- **The log line**, one per run, in Cloud Logging under the function that carried it (`onJoinGame` or
  `visit`; search `textPayload:"blankOldJoinRows"`):
  `blankOldJoinRows {"cut":"2026-11-15T02:03:11.000Z","due":104,"rows":104,"ms":3120}`: the cut, the
  rows counted, the rows BigQuery says it changed, and how long it took. The run's own time is the
  log entry's time (the cut plus 30 days). While the switch is set, each running copy logs
  `blankOldJoinRows {"skipped":"off"}` once a day. A run that failed logs one error line,
  `blankOldJoinRows: the run failed at cut|count|too-many|late|blank|notes`, with the cut and
  Google's status, reason and message (cut to 300 characters). Two more error lines exist:
  `blankOldJoinRows: the run did not start` (the switch or the notes could not be read; nothing was
  claimed or sent) and `blankOldJoinRows: the run is done, but its note was not kept` (the rows are
  emptied; another copy may count again that day and find nothing). A copy held up before it claimed
  a run logs `blankOldJoinRows {"skipped":"late"}`. **The Cloud log is the record.** Sentry gets an
  error line's first words only, like any logged fault (`side:server`, see "Server errors in
  Sentry"), filed under the request that happened to carry the run: it has that request's function
  and game as tags (a test game's mark too), and it is not sent at all when that request was one the
  site never makes (not a POST, no proper game code, a game that does not exist) or the reports'
  own limit is reached. The job never reads a nickname or an address, and writes every word of its
  lines itself but one: Google's message. The two statements convert no cell and compare none with
  a text, so no error of theirs is known to quote a cell; that part is reasoned, not proven.
- **Only in production.** In any other Google project and on every emulator the job returns at once:
  the statement names the production table.

**The rights it needs (not proven from here).** Until now the functions only *inserted* rows into
BigQuery; this is the first query job they run. They run as the project's default account for 1st gen
functions, `bullshit-wtf-prod@appspot.gserviceaccount.com`, unless another was set in the Cloud
console. Read on 3 Dec 2026: the dataset `analytics` gives WRITER to the project's writers (so an
account with the Editor role may read and change rows), names no service account of its own, and has
no grant on the table; no service account has ever run a query job in the project. The project's
roles themselves could not be read. The job needs:

- `bigquery.jobs.create` on the project (role **BigQuery Job User**, `roles/bigquery.jobUser`), and
- `bigquery.tables.getData` and `bigquery.tables.updateData` on `analytics.users` (role **BigQuery
  Data Editor** on the dataset; the inserts already prove the second).

The Editor role, which that account has by default, holds all three. If one is missing, the first run
says so and nothing else breaks: the log shows `blankOldJoinRows: the run failed at count` with
`"code":403,"reason":"accessDenied"` and the name of the missing permission, three times a day, and no
row is touched. Giving the role is the owner's step (Google Cloud console, IAM). The first run's log
line is the proof either way: look for it the morning after the release.

**Cost.** BigQuery bills a statement by the bytes it reads. Dry runs on 3 Dec 2026: the count reads
9.2 MB (billed as 10 MB, the minimum), the UPDATE 200 MB, the whole table, since it has no partitions.
One run a day is about 211 MB, or 5.9 GiB in a 30-day month; a day with nothing due costs the count
alone. The first 1 TiB (1,024 GiB) a month is free per billing account, and this project's queries
billed 95 GiB in November 2026, so the job stays far inside the free allowance. If the allowance
were ever used up (by other projects on the same billing account, which can't be seen from here), the
job's share at the list price of 6.25 USD a TiB is about 4 US cents a month, and under 12 cents if
every run failed and was tried three times. Storage does not grow: no row is added. BigQuery keeps
the changed rows' old version for 7 days (see below), a few megabytes, which is not billed under
logical storage billing, the default, and the dataset shows no other. Prices read on Google's
BigQuery pricing page on 3 Dec 2026.

**To undo a run (7 days).** The dataset keeps 168 hours of history, so the table can be read as it
stood before a run for 7 days after it. After that the emptied values are gone for good. That also
means: for 7 days after each run, anyone with access to the owner's BigQuery can still read them
there. The owner's steps, in this order:

1. **Set the switch first** (`qHistory/joinBlank/off` to `true`), or the next run empties the rows
   again.
2. Take the run's time and its cut: the time of its log entry and the `cut` in it, or `at` and `cut`
   (in milliseconds) under `qHistory/joinBlank/run/last`.
3. Copy the table as it stood a minute before the run into a table of its own. This changes nothing
   in `users`:

   ```sql
   CREATE TABLE `bullshit-wtf-prod.analytics.users_as_it_was` AS
   SELECT * FROM `bullshit-wtf-prod.analytics.users`
   FOR SYSTEM_TIME AS OF TIMESTAMP '2026-12-15 02:02:00+00';
   ```

4. Put the two fields back on the rows that run emptied: every row before its cut that held a
   value in the copy and holds none now. Then drop the copy:

   ```sql
   UPDATE `bullshit-wtf-prod.analytics.users` AS u
   SET nickname = h.was.nickname, ip = h.was.ip
   FROM (
     SELECT IFNULL(uid, '') AS uid, IFNULL(pin, '') AS pin, time, IFNULL(useragent, '') AS useragent,
       ANY_VALUE(STRUCT(nickname, ip)) AS was
     FROM `bullshit-wtf-prod.analytics.users_as_it_was`
     WHERE time < TIMESTAMP '<this run's cut>' AND (nickname IS NOT NULL OR ip IS NOT NULL)
     GROUP BY 1, 2, 3, 4
   ) AS h
   WHERE u.time = h.time
     AND IFNULL(u.uid, '') = h.uid AND IFNULL(u.pin, '') = h.pin AND IFNULL(u.useragent, '') = h.useragent
     AND u.nickname IS NULL AND u.ip IS NULL;
   DROP TABLE `bullshit-wtf-prod.analytics.users_as_it_was`;
   ```

   The table has no key, so rows are matched by browser id, PIN, time and browser string. Rows alike
   in all four would get one of their pairs of values; on 3 Dec 2026 no two rows that held a value
   were alike in all four. BigQuery does not let one statement read a table's history and change
   that table, hence the copy. Both statements passed a dry run for their form on 3 Dec 2026 (the
   second against `users` itself); **neither has ever been run.**
5. The switch stays set for as long as the values should stay. Once it is removed, the next run
   empties them again, as it should.

The one-time write of 3 Dec 2026 14:31 UTC can be put back the same way until 10 Dec 2026 about
14:30 UTC, and not after.

**What stops working once old rows are blank**, in this repository's saved queries (changed in this
release):

- `functions/bigquery/2026-11-test-mark.sql`: the play-tests of 5 to 11 November 2026 carry no test
  mark and were told apart by nickname and network address. Those rows go blank with the first run.
  The file now holds their 93 PINs as a fixed list, read from the table on 3 Dec 2026 while the rule
  could still see them; together with the mark it catches every game the old rule caught. The list
  is in capitals, as game ids are; 91 join rows since 5 Nov hold their PIN in small letters, so the
  file's queries now compare `UPPER(pin)` on join rows.
- `functions/bigquery/2026-11-name-flag.sql`: its two queries left out address `0.0.0.0` with
  `ip != '0.0.0.0'`, which also drops every row whose address is empty. Now `IFNULL(ip, '')`. A row
  that held `0.0.0.0` and is over 30 days old can no longer be told from any other, so it is counted:
  those queries' numbers for weeks more than 30 days back can come out a little higher than they
  did when first run.

Any other saved query that tells people or tests apart by `users.nickname` or `users.ip` can only see
the last 30 days.

**What it does not reach.** The functions' own log: `insert()` in `controllers/analytics.ts` logs
every row it writes, whole, so each join's nickname and address also stand in a line of Cloud
Logging under `onJoinGame`, for as long as the project's log bucket keeps its lines (30 days is
Google's default; this project's setting was not read from here). This change leaves that as it is.
Browser ids (`uid`) and browser strings (`useragent`) stay on every row,
so a browser's joins can still be linked across years, with no name. `pin` is the game code as the
player typed it, kept as it is: a few hundred old rows hold something other than a code there. The
game's own records in the Realtime Database keep nicknames until they are erased (a change of its
own, "Old game records are erased after 30 days", if it is released), and `qHistory` keeps each
played question's answers by PIN, with no name.

**Checks.** `functions/test/join-blank.test.js` (in `npm test`): the statement's text, letter for
letter; what Google's own client sends (one whole-number parameter, the limits, the place), from a
client that can reach no network; a row at 29 days stays and one at 31 goes blank with its eleven
other columns as they were; wrong clocks on either side; the switch, before the claim and before the
write, typed one level too high, and that the job writes no path but its notes; one run a day, the
hours, and Israel's evenings; a failed day and the catch-up; a copy that dies or is held up; a
database or a statement that never answers; too many rows, at the count and inside the statement;
the log lines. The tests' stand-in for BigQuery does what the statement's text says, and the first
test pins that text; that BigQuery reads the text the same way was checked on BigQuery itself on
3 Dec 2026, read only, over made-up rows (29 days, 30 days less and plus a second, 31, 45 and 400
days, one field empty, both empty, no time): with a right clock, one a year ahead and one ten days
behind, the conditions took exactly the rows the tests expect, and with five rows due, a limit of
four took none and a limit of five took the five. The statement in its final form passed a dry run.
It was never run on the table from this work: its first run in production is the write the owner
said yes to.

## Round-1 lie helper for every game (the 50/50 test ended)

From about 5 November 2026 half of new games had the round-1 lie helper ("coach": the hint line and
"STUCK? GIVE ME A LIE" with up to two ready-made lies per player). On 13 November 2026 it was given to
every new game, every Replay and every crew rematch: `pickCoach` in
`functions/src/controllers/lie-helper.ts` now returns `true`.

- Logging is unchanged. `opened_games.coach` and `question_results.coach` are still written for every
  game, and `question_results.idea_lies` still counts the lies a player took from the helper. Games
  made after the deploy all log `coach = true`; the no-helper half before it logs `false`, so the
  switch date is plain in the data.
- The staged reveal's own 50/50 (by PIN, `functions/bigquery/2026-11-big-reveal.sql`) is untouched.
- Guardrail for two weeks after the deploy: the share of real games (tests left out) with 2+
  players where half or more of the players picked on a round-2 question. The no-helper half's 74%
  is the bar; below about 65%, read Hebrew and English apart and consider turning it back off.
- Deploy: functions only. No rules, BigQuery or hosting change; the client already shows the helper
  whenever `games/$pin/coach` is true. A game already in play at the deploy keeps what it had.
- To turn it back off: make `pickCoach` return `false` and deploy the functions.

Checks: `functions/test/lie-helper.test.js` and `functions/test/big-reveal.test.js` (in `npm test`).

## Final question card

The card before a game's last question is its own: FINAL QUESTION, one line on how far first place is
ahead, then the round's points as before. Everything else about the round intro is unchanged.

- Site only (`game/src/app/pages/round-intro`, words in `game-strings.ts`). No function, rule,
  points or phase length changes: the card shows inside the 3 seconds the round intro already has.
  A merge releases the site alone.
- What it reads: `questionIndex`, `totalQ` and `players` of the game, which every phone could
  already read. The last question is the one at `totalQ - 1`; in a game of 5, 7 or 9 questions that
  is always the single question of round 3.
- The line. On a phone it is about that player: "You lead by 500 points", "500 points behind Dana",
  "You are tied for first with Ben". On a big screen it is about the room: "Dana leads by 500
  points", "Dana and Ben are tied for first". More than two names are counted, not listed. One
  player alone gets no line. The words follow the game's language.
- Nothing is drawn before it is read: the card's middle stays empty until the round, the question's
  number and, before the last question, the scores have arrived, then shows whole. A number that
  cannot be read leaves its line out.
- Big screen: the sound of the truth plays once with the card. Phones stay silent.
- No BigQuery change.

How to read it (read-only; replace `<release time>`, and put `test_pins` from
`functions/bigquery/2026-11-test-mark.sql` first):

```sql
-- Rematches per game that was still played on its last question (half or more of the players
-- picked an answer there). Compare the weeks before and after the release.
SELECT COUNT(*) AS played_last_question, COUNTIF(f.replays > 0) AS with_a_rematch,
  COUNTIF(f.replays > 0) / COUNT(*) AS rematch_rate
FROM `bullshit-wtf-prod.analytics.opened_games` o
JOIN (SELECT id FROM `bullshit-wtf-prod.analytics.question_results`
  WHERE time >= TIMESTAMP('<release time>') AND q_index = total_q - 1 AND picks * 2 >= players
  GROUP BY id) q USING (id)
LEFT JOIN (SELECT origin, COUNT(*) AS replays FROM `bullshit-wtf-prod.analytics.forks`
  WHERE time >= TIMESTAMP('<release time>') GROUP BY origin) f ON f.origin = o.id
WHERE o.time >= TIMESTAMP('<release time>') AND o.players >= 2
  AND o.id NOT IN (SELECT pin FROM test_pins);
```

Before the release (5 November to 12 November 2026, 08:00 UTC, tests out): 38 games with two or more
players were still played on the last question, and 28 of them had a rematch.

Not readable yet: the share of games where first place changes on the last question. No table
holds the scores before the last question, so that needs two numbers written by the server with
the last question's row (who led before it, who won); it is not part of this change.

## Server errors in Sentry

The functions report their unexpected errors to the same Sentry project as the site (`bullshit`;
the dev Google project reports to `bullshit-dev`). The code is `functions/src/report.ts`: a small
sender of our own, not the Sentry library, so nothing is added to a function's start.

**How to find them.** In Sentry, search `side:server`. Every report carries these tags:

- `side`: always `server` (the site's reports have no such tag).
- `function`: the function's name, e.g. `tick`, `join`, `phaseTimer`.
- `test`: `yes` for a test game (see "Test games"), `no`, or `unknown` when there is no game to
  ask or its mark could not be read in 0.3 s. Leave tests out with `side:server !test:yes`.
- `pin`: the game's PIN, when the function works on one.
- `code`: the error's own code, when it has one (a database refusal, for instance).

After a release, look for `side:server firstSeen:-1h`.

**The release name.** A report's release is the name of the functions' build, like
`functions-5a3dea69b5bb`: `functions/write-release.js` writes it to `functions/dist/release.json`
at the end of `npm run build`, and the build prints it. It is a fingerprint of the server's code
(every built file in `dist`, `package.json` and `package-lock.json`), not the commit. So:

- It changes when the server's code changes, and only then. Two releases with different server
  code have different names; `side:server release:<name>` shows what one build broke.
- A merge that changes only the site, a test or this guide builds the same name and the same
  `release.json`. This is on purpose, and must stay so: the Firebase tool sends a function only
  when the `functions` folder differs from what is live. A name that held the commit would
  differ at every commit, and every release would replace all the functions under the games that
  are running. Never write the commit, a date or anything else that changes from build to build
  into the `functions` folder.
- To find the commit behind a name: the "Install and build the functions" step of each deploy
  run prints `write-release: this build of the functions is <name>`. The first run that prints
  the name is the merge that brought that server code. Or build a commit yourself
  (`npm ci && npm run build` in `functions`) and read the name.
- The name follows the built files. A file under `functions` that is not built (a test, an SQL
  file) does not change it, although the Firebase tool does send the functions again for it.

**What is reported.**

- An error that reaches a function's edge: the `catch` of an HTTP function, or a trigger that
  fails. A trigger that fails is one report.
- An error a step logs with `console.error` and swallows, so the game plays on (a score that could
  not be counted, a usage row BigQuery refused). With an Error in the line, that error; without one,
  the line's first words alone. So a new `console.error` in the functions is a report in Sentry:
  use `console.log` or `console.warn` for anything that is no fault.
- Only the functions' own lines count: a `console.error` written from a file of the build
  (`functions/dist`). A line that Node writes (a deprecation warning), that the functions
  framework writes (it prints a failed trigger's crash, and a request body it could not read) or
  that a library under `node_modules` writes is no report.
- Not reported: an answer a function gives on purpose. The controllers reject with a plain
  `{ message, code }` for those ("Sorry, game is full"); keep to that form for a new one.
- Not reported: the answer to a request the site never sends. That is anything but a POST (for
  `daily`, anything but a GET or a POST: the site reads the puzzle with a GET); a
  call to a function that works on a game without a PIN, or with a PIN that is not 2 to 12
  letters and digits (a number, a PIN with a dot); a call to `crewRematch` without a crew id; a
  `newGame` without a language; and a call about a PIN that no game has (a Replay of an unknown PIN, say). Such a request gets
  exactly the answer it got before. For the last kind the reporter reads the game's `timestamp`
  once, on the error path only; when that read fails or takes over 0.3 s, the fault is reported.
  A trigger never asks this. `http()` in `report.ts` is told what each function works on
  (`'game'`, `'crew'`, `'new'`): say so for a new function in `index.ts`.

**What a report holds, and what it can hold.** A report holds the tags above, the release name,
the error's type, its message and the stack's function names, file names and line numbers (of
the compiled files in `dist`). The reporter never puts in the request's body or headers, a
nickname, an answer's text, a browser or host id, or an address.

The message is an error's own text, and it is cleaned before it is sent: what the request
carried is cut out of it as it was typed, in lower and in upper case; so are two or more words in
quotes, every letter outside ASCII (Hebrew), and email and IPv4 addresses. This is a filter, not
a guarantee. What can pass it:

- A player's database id (a push key like `-Nx1...`), inside a database path in an error's text.
  An HTTP function cuts the id when the request carried it; a trigger's request carries nothing,
  so there it stays. The id is a random key of one game, not a name.
- One plain English word in an error's text, bare or in quotes.
- A value the server holds in another form than it was typed (a nickname with its spaces
  collapsed or cut short), or one nested inside the request's body.
- A short IPv6 address; the server's own file paths in a logged stack.

Today none of this carries a player's words, because the functions never build an error's text
from one: the texts come from Node and Firebase, which name fields, keys and paths. Keep it so:
**never put a nickname, an answer or anything else a player typed into an error's message**
(no `new Error('... ' + nickname)`), and never into the first argument of a `console.error`.
Put such things in a later argument of the log line, which is never sent.

**It cannot fail or hold a game.** A report is sent once and given up after 1 second; a failed send
is dropped. A function waits for a report that is on its way before it ends, so the report is not
lost; with no fault there is nothing to wait for. After two failed sends in a row, or when Sentry
says to slow down, sending rests (10 minutes, or as long as Sentry says, an hour at most).

**The cap.** Each running copy of a function sends one fault at most twice an hour, 10 reports an
hour in all and 50 in its life; the next report says how many were held back. A request the site
never sends does not count towards the cap. The cap is per copy:
there is no count across copies, since that would need a shared counter in the database. Sentry's
own quota is the last stop: past it, Sentry drops events and does not bill, unless a pay-as-you-go
budget has been set in Sentry.

**Locally and in tests.** An emulator sends nothing: it writes each report to the functions log as
one line starting `server error report (local, not sent)`. `npm test` sends nothing either
(`functions/test/report.test.js`; `PRINT_REPORTS=1 node --test test/report.test.js` prints them).
Only the two Google projects named in `report.ts` send at all.

**Known gaps.** A crash outside any request (while a function loads) is not reported. A report that
was logged first says `handled: true` even if the error then failed the function. An error line
is told to be the functions' own by the file that wrote it, read from the call stack: a line
written through a helper outside `dist` would not be a report.

## A taste for a host who starts alone

A stranger who creates a game and has nobody to send the link to could press "Start alone anyway"
and got a whole game: 25 seconds to write a lie that nobody reads, on every question. From 6 to 12
November, tests out, 10 games were started alone; 2 were played to the end.

**What a lone host gets now.** The lobby's link reads "Try 5 quick questions alone" ("לנסות לבד 5
שאלות מהירות"). The game it starts is a taste:

- Five questions, whatever length the host chose. Nothing to write: each question goes straight
  to the answers, the truth among three house lies, with the question shown above them.
- The first card says "5 QUICK QUESTIONS. No lies to write. Find the truth among ours."
- Picking, the reveal and the points are the game's own: the truth scores, a house lie costs.
- The last screen says "YOU FOUND 3 OF 5 TRUTHS", the points, then "Now try it with friends" and
  one button, INVITE FRIENDS. The button is the Replay: it opens a new lobby, with the invite
  on it and the length the host first chose. SHARE RESULTS stays.

**What decides it.** The server, when the game leaves the lobby: exactly one player and no big
screen (`functions/src/controllers/taste.ts`). A game of two or more, and a game with a big screen,
take no new path. If a friend joins before the host presses the link, the whole game starts. A
Replay of a taste that is again started alone is a taste again; with a friend in it is a whole
game.

**How phones know.** Every state of a taste carries `taste: { found, length }` (the truths found
so far, the length the host chose). Phones may read the state and only the server writes it, so the
database rules do not change. A game without the mark plays as before.

**Old and new together.** An old site on the new functions plays the taste: it shows the question
only behind "WHAT WAS THE QUESTION AGAIN?" and ends on the old final screen with REMATCH. A new
site on the old functions (the seconds of a release) runs a whole game under the new link.
A game that was started alone before the release stays a whole game.

**With the staged reveal.** A taste can fall in either half of that test. In the staged half the
reveal shows the truth, the lone player's row and NEXT on one screen and there is no scoreboard
screen; in the other half the reveal is followed by the 3-second scoreboard. Both were played.

**Known limits.** A friend who joins a taste that is running picks too; the game stays pick-only.
Picking keeps its 20 seconds (a lone player's pick ends it at once).

**In the usage rows.** No new column. A taste is `players = 1`, `presenter = false`,
`questions = 5` in `opened_games` and `closed_games`, and `players = 1`, `lies = 0`, `total_q = 5`
in `question_results`. The table a taste leads to is an `opened_games` row with `players >= 2` and
the same `creator_uid`, and `parent_pin` the taste when it came from INVITE FRIENDS.

**How it is measured** (`functions/bigquery/2026-11-taste.sql`, tests out): tastes played to the
end per day (a pick on the fifth question), against 2 of 10 games alone in the week before; and
the browsers that created a game of two or more within 7 days of their taste, against 1 of 8.

## Lone-host help (a 50/50 test in the lobby)

**Ended.** The split is over: every computer host gets the card below, every phone host the plain
lobby (the "other half" below), whatever the PIN. The phone half with the help reached 3 players in
26 of 60 lobbies, the half without it in 29 of 55: no gain (the 23 November readout). Computers had
already left the split with the lone host's nudge (#200), since the plain lobby hides the QR code
below a laptop's screen. `loneHostHalf`, its SHA-256, the tester's switch `BS_LONE_HOST` and the
`seen-<half>-<device>` rows are gone; the lobby's sends (`whatsapp`, `native`, `copy`, `share-tap`)
and the nudge's `nudge-phone` and `nudge-computer` rows are still counted as `lobby-help`. What
follows is the test as it ran, from 14 November 2026.

Why: from 6 to 13 November 2026, 21 of 69 browsers that opened a lobby stayed alone and left, 13 of
them on a computer. A computer host got a table 36% of the time, a phone host 74%, and none of the
lone computer hosts pressed an invite button. Each lobby that fills is a new group.

**What the new half shows**, on the host's own page, while the lobby holds one or two players:

- **On a phone** the invite stays on the page with one guest in (today it folds into INVITE FRIENDS),
  with COPY LINK beside WhatsApp and the share sheet. With a guest in, the QR code is small (120 px),
  and left out on a screen under 640 px high, so the players show.
- **On a computer** the invite is a card: a big QR code, "Friends join on their phones", the short
  link to read out (`bullshit.wtf/join-game/<PIN>`), COPY LINK first, then WhatsApp, and two lines:
  "On a call? Paste the link in the chat." and "In one room? Turn this screen so everyone can scan it."
  With a guest in the card shrinks, and the two players are drawn with the picture beside the name.
- One light line: "Best with 4 or more players." (with one guest: "Two can play, but it's best with
  4 or more. Invite one or two more."). START is never held back: it is in the header from the
  second player on, as before, and a host alone keeps "Try 5 quick questions alone".

From the third player on, both halves show the lobby as it was. Guests and the big screen never see
the help, and a lobby with a big screen is not in the test. The other half is today's lobby.
The host's page asks about the big screen once, as it loads: a big screen opened after that leaves
the lobby in the test, and the help on the page, until the host reloads. It is the same in both halves.

**Which half.** One bit of a hash of the PIN, worked out on the page
(`game/src/app/pages/game-staging/lone-host.ts`, `loneHostHalf`), the way the staged reveal's half
follows the PIN. In BigQuery, with the PIN in column `pin`:
`MOD(TO_CODE_POINTS(SHA256(CONCAT('lone-host:', UPPER(pin))))[OFFSET(0)], 2) = 1` is the new half.
A phone or a computer: a phone or tablet by its user agent, or any window under 700 px, is a phone.

**A tester's switch.** In the browser console, `localStorage.BS_LONE_HOST = 'new'` (or `'classic'`)
puts that browser's lobbies in a half. A test game (`?via=test`) shows its half but sends no row.

**What is counted.** Rows in `shares` with `content_type = 'lobby-help'`. `shares` has no PIN column,
so these rows carry the lobby's PIN, in capitals, in `crew_id`. No new column and no database rule.

| `method` | When |
|---|---|
| `seen-new-phone`, `seen-new-computer` | the lobby first held one or two players and showed the help (once per lobby and browser) |
| `seen-classic-phone`, `seen-classic-computer` | the same moment in the other half |
| `whatsapp`, `native`, `copy` | the host's invite sends from this lobby, in either half, with any number of players in (each is an `invite` row too, as before) |

**How to read it.** Lobbies that reached 3 players, and hosts who pressed an invite, by half and device:

```sql
WITH seen AS (
  SELECT crew_id AS pin, MIN(time) AS seen_at, ANY_VALUE(uid) AS host_uid,
    ANY_VALUE(REGEXP_EXTRACT(method, r'^seen-(new|classic)-')) AS half,
    ANY_VALUE(REGEXP_EXTRACT(method, r'-(phone|computer)$')) AS device
  FROM `bullshit-wtf-prod.analytics.shares`
  WHERE content_type = 'lobby-help' AND method LIKE 'seen-%' AND time >= TIMESTAMP('2026-11-14')
  GROUP BY crew_id),
seats AS (
  SELECT UPPER(TRIM(pin)) AS pin, COUNT(DISTINCT uid) AS players,
    COUNTIF(via IN ('replay', 'crew')) AS carried, COUNTIF(via = 'test') AS test_joins
  FROM `bullshit-wtf-prod.analytics.users`
  WHERE time >= TIMESTAMP('2026-11-14') AND pin IS NOT NULL
  GROUP BY 1),
sent AS (
  SELECT crew_id AS pin, COUNT(*) AS sends
  FROM `bullshit-wtf-prod.analytics.shares`
  WHERE content_type = 'lobby-help' AND method IN ('whatsapp', 'native', 'copy') AND time >= TIMESTAMP('2026-11-14')
  GROUP BY 1)
SELECT half, device, COUNT(*) AS lobbies,
  COUNTIF(IFNULL(sends, 0) > 0) AS pressed_invite,
  COUNTIF(players >= 2) AS got_a_guest,
  COUNTIF(players >= 3) AS reached_3,
  ROUND(SAFE_DIVIDE(COUNTIF(players >= 3), COUNT(*)), 2) AS share_reached_3,
  -- A tester's switch can put a lobby in the other half than its PIN: these should be 0.
  COUNTIF((MOD(TO_CODE_POINTS(SHA256(CONCAT('lone-host:', seen.pin)))[OFFSET(0)], 2) = 1) != (half = 'new')) AS half_set_by_hand
FROM seen LEFT JOIN seats USING (pin) LEFT JOIN sent USING (pin)
-- Not a Replay's or a crew's lobby (its players are carried in), and no test game.
WHERE IFNULL(carried, 0) = 0 AND IFNULL(test_joins, 0) = 0
GROUP BY half, device
ORDER BY device, half
```

The new half wins if `share_reached_3` is higher, on computers above all (today about one computer
host in three gets a table at all). With about 11 lobbies a day the first read worth making is after
two weeks. A Replay's lobby and a crew's lobby also send a seen row (their host is alone for a
moment); the query leaves them out by the joins they carry. A lobby whose big screen was opened
after the host has rows in both halves alike; the query keeps it. For a stricter read, leave out the
PINs whose `opened_games.presenter` is true (only a lobby that started has that row). To keep the help for everyone, make
`loneHostHelp` return `half: 'new'`; to drop it, `'classic'`.

**Checked** with `game/test/lone-host.test.js`, `functions/test/lobby-help.test.js` and a run on the
Firebase emulators, `.github/smoke/lone-host-lobby.js`: a phone and a computer, English and Hebrew,
both halves, one to four players, and a test game.

## Who the room is waiting for

After a player sends a lie or picks an answer, the phone no longer shows one line and nothing else.
It shows every player's picture: a green tick on those who are in, orange dots (and a wobble) on
those the room still waits for, and "Waiting for Chen" when one is left. The big screen shows the
same row: under the question while lies are written, and in the bar on top while answers are picked
(the answers fill that screen), where the last player stands alone beside "Waiting for Chen".

- Functions and site. No rule change, no BigQuery change, no new function, none removed or renamed.
  A merge sends all functions and the site.
- What the server writes: when a seat's lie is stored (`answer`) or its pick is seen
  (`onAnswerSelection`), the name of the phase on that seat, `games/<pin>/players/<pid>/sent`
  ("<state id>:<state timestamp>", see `sentMark` in `game-model.ts` and
  `functions/src/controllers/sent.ts`). It says that the seat has sent, never what. Phones could
  already read `players`, `state`, `questionIndex` and `timestamp` of a game, which is all the row
  reads; the lies and the picks are not read for it. Only the server can write under `players`.
- A mark is for showing only. Who the game waits for, when a phase ends and every point are worked
  out from the lies and the picks themselves, as before. The mark is written alongside the step
  that may end the phase, not before it, so no phase is longer. A mark that cannot be written is
  logged and costs a tick on a screen; the game goes on.
- Nothing is cleared between phases: a seat is done with the phase the game is on when its mark
  names that phase. Replay starts with no marks.
- The empty seats rule: from the second question on, a seat that has no mark from this game is one
  nobody plays. It is shown faded, with no dots, and is never named; it counts again from the
  moment it sends something. This follows `seatsToWaitFor` in `seats.ts`, and a test plays whole
  games in small to hold the two together (`functions/test/sent.test.js`).
- The row never tells who wrote which lie: it holds names, pictures and marks, in the order the
  players joined, and while answers are picked the marks of the lies show nothing.
- Old and new together. A phone with the old site ignores the marks and shows its old line. The new
  site shows the row only while the server is seen to mark the phase the game is on: a phone when
  its own seat is marked, the big screen from the first tick. So on functions from before this
  change, or rolled back to them in the middle of a game, it shows the old line and no row.
  A game that is being played while the new functions come in gets marks from that moment: until
  a seat sends again, the new site can show it faded on that one question.
- A player alone gets no row. The words follow the game's language (`game-strings.ts`).

How to read it (read-only; replace `<release time>`, and put `test_pins` from
`functions/bigquery/2026-11-test-mark.sql` first):

```sql
-- Seats that sent no lie, and seats that picked nothing, on questions that were still played
-- (half or more of the seats picked an answer), in games of two or more. Both should fall.
SELECT COUNT(DISTINCT id) AS games, COUNT(*) AS questions,
  1 - SUM(lies) / SUM(players) AS no_lie_share, 1 - SUM(picks) / SUM(players) AS no_pick_share
FROM `bullshit-wtf-prod.analytics.question_results`
WHERE time >= TIMESTAMP('<release time>') AND players >= 2 AND picks * 2 >= players
  AND id NOT IN (SELECT pin FROM test_pins);
```

Before the release (5 November to 12 November 2026, 10:00 UTC, tests out): 52 games of two or more
players with a question still played, 375 such questions; 8.8% of the seats sent no lie and 5.6%
picked nothing.

To get these numbers again, run the query above with
`time >= TIMESTAMP('2026-11-05') AND time < TIMESTAMP('2026-11-12 10:00:00')` in place of the
release time, and with the PINs of the tests from before the mark added to `test_pins` (the query
under "Tests from before the mark" in `2026-11-test-mark.sql`, joined on with `UNION DISTINCT`).
Those days' tests carry no mark, so `test_pins` alone takes nothing out of that week: the same
query then gives 78 games, 509 questions, 7.6% and 4.7%, which is tests and people together and not
the number to compare with.

Not readable yet: the seconds between the first and the last answer of a phase, the measure this
change is really about. No table holds when an answer came in. It needs the two wait columns of
pull request 47 (`lie_span_s` and `pick_span_s` on `question_results`), which is not merged and
whose columns wait for the owner; until then the only sign of a shorter wait is the two shares
above.

## A player who left: no seat in the rematch, and no question waits for them

A guest who said goodnight kept their seat: REMATCH copied every seat that sent something on the last
question, and a player who walked off mid-game was waited for to the end of every question, because
the empty seats rule only leaves out seats that never played. On the New Year's Eve play-through of
21 November the rematch took 8.5 minutes against 7.1 for the first game, each question running out its
clock for two empty seats.

- Functions only. One new function, `onSeatGone` (a database trigger on `games/{pin}/seen/{pid}`,
  1st gen, 120 s timeout, 128 MB). No rule change: phones already write their own `seen` mark
  (see "Seat back by name"), and nothing new is readable. No BigQuery change. No site change.
- Gone: a seat whose page the database has marked away (`seen` is a time, not `true`) for 20 seconds
  or more (`GONE_MS` in `functions/src/controllers/seats.ts`). In a Replay, a carried-over seat whose
  phone never opened the new game also counts as gone, once the Replay has been open 20 seconds and
  other seats there are marked. A seat with no mark in a game where nobody is marked (an older page)
  is never gone.
- REMATCH (`fork.ts`, `seatsForReplay`): a seat that is gone when REMATCH is pressed gets no seat,
  whatever it sent on the last question. The phone that pressed REMATCH always keeps its seat. A phone
  that only slept comes back to the final screen, finds the rematch, and joins it like any late phone,
  in the lobby or after it has started (score-board-final's `takeSeat`, and pull request 204's fix for
  a seat taken while the scoreboard step runs).
- During any game, question 1 included: the lies, the picks and NEXT on the reveal stop waiting for a
  gone seat. The 20-second guard of the empty seats rule (10 s for picks and NEXT) applies while one is
  left out, so a phone that is back gets time to send. A phone that comes back sets its mark to `true`
  and is waited for again at once.
- `onSeatGone` covers the one case nothing else would: everyone else had already sent when the seat
  went. It waits until the seat has been gone 20 seconds, reads the game, and ends the phase if
  everyone still waited for is in (waiting out the guard or the reveal's last row, at most a minute).
  It runs on every write of a `seen` mark; a mark of `true` returns at once.
- Known leftover: phones cannot read `seen`, so the "Waiting for …" row still names a gone seat for
  the few seconds before the phase ends.

To check it after the release: the Analyst's read of games per player and the length of rematches
(the second and later games of a sitting) against the week before. Locally:
`cd .github/smoke && node emulator-rematch-leavers.js` plays a game and its rematch on the emulators
with a guest who leaves before REMATCH, a phone that sleeps 50 seconds, a player who leaves mid-game
and one who comes back to the rematch in progress.

## Lies sent at the same moment end the question at once

When the last lies of a question reached the server at the same moment, each `answer` call checked
"has everyone sent?" on the game it had read before the others wrote their lies. None of them saw
every lie, so none ended the question, and the room waited out the whole 25 seconds with nothing on
screen to do. In an emulator game of three phones answering together it happened on 2 of 5 questions.

- `answer.ts` now reads the game's lies again after writing its own, and decides on those. Each call
  writes before it reads, so the call whose lie lands last sees them all and ends the question.
- Two or three calls can now end the same question. `advance()` already takes a phase once (see
  `step-once.test.js`), so the game moves on once.
- Picks were not affected: their database trigger reads the game after each pick is written.
- One more database read per lie sent. Nothing else changes: no new field, table or rule.
- Deploy: functions only (the site and the rules are unchanged). Old and new together are fine.

Tests: `functions/test/step-once.test.js`, "lies that arrive at the same moment" (two and three
lies at once). Both fail on the code before this change and pass after it.

How to read it: no table holds when a question's lies came in or how long the question ran (that
waits on the wait columns of pull request 47), so this change has no number of its own yet. Until
then it is checked by the test above and by a whole emulator game (`.github/smoke/emulator-game.js`).

## Search pages: a tag on every page, and links from home

Client only. No new function, rule, table or column; nothing to run before the merge.

- Every plain search page now carries its own tag on its Start button, so a game started from it is
  counted in `campaign`: `seo-en-how`, `seo-he-how`, `seo-en-phone`, `seo-he-phone`,
  `seo-en-hanukkah`, `seo-he-hanukkah` and `seo-en-purim` join the tags the Hebrew occasion pages and
  the kit pages already had. A post's own `?via=` still takes the page tag's place.
- The home menu (phone and desktop, both languages) links the search pages in a small row under the
  buttons: English How to play, Hanukkah, Party games on your phone, Classroom, Team building; Hebrew
  איך משחקים, חנוכה, ארוחת שישי, בכיתה, גיבוש. Before, only the `<noscript>` block linked any of them.
  From 1 to 13 December 2026 a Hanukkah line sits above the buttons too. Hanukkah moves every year:
  add next season's days to `hanukkahSeasons` in `game/src/app/pages/landing/search-links.ts`.
- A visitor who came from a post keeps the post's tag on these links, so a game they start from a
  search page still counts for the post (and a `?via=test` play-test stays a test).
- Tested by `game/test/search-pages.test.js`.

How to read it: games by `campaign` in `opened_games` (test games out) where `campaign` starts with
`seo-`. A game from a page counts for the page whether the visitor came from a search engine or from
the home row; the home row exists only from this release on, so compare the Hanukkah weeks with that in
mind.

## New search pages and own share pictures

Client only. No new function, rule, table or column; nothing to run before the merge.

- New pages, each with its own tag on its Start button: `/free-jackbox-alternative` (`seo-en-jackbox`)
  and its Hebrew twin `/he/game-like-jackbox` (`seo-he-jackbox`); `/christmas-party-game`
  (`seo-en-christmas`), `/new-years-eve-party-game` (`seo-en-new-year`) and `/office-holiday-party-game`
  (`seo-en-office-party`), English only. The holiday pages' Start button opens Create with
  `pack=none`, so a Christmas game is not handed the Hanukkah pack that is on by default 1 to 13 December.
- The English home row adds Christmas, New Year's Eve and Office party from 20 November to
  1 January (`holidaySeasons` in `search-links.ts`: add next season's days there).
- Every search page now has its own share picture: the Hebrew occasion pages, the kit pages and the
  new pages no longer use `og-image.png` / `og-image-he.png`. Pictures come from
  `graphics/more-pages.html`: `node graphics/render-more-pages.js game/src/assets`.
- Tested by `game/test/more-search-pages.test.js`.

How to read it: games by `campaign` in `opened_games` (test games out) for the tags above.

## Room for the ninth player: 12 seats a game

A game takes 12 players; it took 8. The thirteenth is told "Sorry, game is full", as the ninth was.

- Functions and site. No rule change, no BigQuery change, no new function, none removed or renamed.
  A merge sends all functions and the site.
- One number: `MAX_PLAYERS` in `game-model.ts`. `join` and `validateGameName` refuse a seat at it
  (`>=`, where it was `=== 8`), and a late friend is offered a rematch lobby only below it
  (`game-over.ts`). The server timer's longest phase (`maxPhaseDuration`, `phase.ts`) is worked out
  from it: a big-screen reveal of 13 rows, about 70 seconds, under the 120-second limit of
  `phaseTimer`.
- House lies: a table of 9 to 12 sees every lie its players wrote and the truth, but house lies
  fill the list only up to 9 answers (`MAX_HOUSE_FILL`), as many as an 8-seat game ever had.
  Tables of 2 to 8 get exactly what they got.
- Pictures: four new seat pictures, `assets/avatar8.png` to `avatar11.png` (sources in
  `graphics/avatars/`). Every screen that shows players asks for the seat's picture by its place,
  wrapped at 12, so a thirteenth seat made by two joins in the same instant reuses one.
- Screens with nine or more: the lobby shows three pictures a line on a phone; the waiting row is
  three lines of four; the answer buttons sit closer together, and four a line on the big screen;
  the scoreboard rows are shorter so twelve fit; the big screen's final scores go in three columns.
- Words: "up to 12 players" on the how-to-play page, the home page's description, the search pages
  and the Hebrew occasion pages. The pictures made from `graphics/` say 12 too: the search pages'
  link previews (`og-phone-en.png`, `og-phone-he.png`) are drawn again, and the Hanukkah square
  posts (not in the repository) say 12 when `render-hanukkah.js` is run again.
- Big screen's final at 9 to 12: in three columns the lie gets a line of its own (only it gives
  way with "…") and "fooled N players" the line under it, whole, with the laughs beside it when the
  funniest lie is the same lie, and the badges at that line's end; a different funniest lie takes
  one line. Wider columns on a TV, a shorter hero (no trophy) and smaller badges keep all twelve
  on a 1920x1080 screen. Tables of 2 to 8 are unchanged.
- Old and new together. The functions go first, so for a minute or two a game can take a ninth
  player while the site is the old one: an old phone's waiting row reuses the first pictures for
  seats 9 to 12, and its lobby and scoreboards show no picture for them until the site's release
  brings the new files (after it, an old phone that has not reloaded gets them too). Nothing stored
  changes shape.

How to read it: `functions/bigquery/2026-11-ninth-player.sql` (share of games above 8, seats per
game on Fridays and by language, whether big tables still play to the last question, and refusals
once pull request 47's table exists).

## About us questions (a 50/50 test)

A second kind of question: one player is named ("The thing Ben would save from a fire is ___"), writes
the truth privately while everyone else writes a lie about them, and then all but that player pick.
Finding the truth scores as finding any truth; the named player scores, for each friend who finds it,
what a lie scores for each friend it fools (500, 750, 1000). Server in
`functions/src/controllers/about.ts`, the prompts in `about-prompts.ts` (22, English and Hebrew), the
words of the screens in `game/src/app/pages/about-strings.ts`, how phones read it in `aboutOf`
(`game-model.ts`). Tests: `functions/test/about.test.js`, `game/test/about-strings.test.js`.

- Who gets it: half of the games made by a client that asks for it (`aboutUs: true` on `newGame`,
  `fork`, `crewRematch`), by the PIN, or by the crew's id for a game that counts for a crew, so a
  crew plays all its games in one half. Independent of the staged reveal's half (another hash) and
  the lie helper's draw. A game plays the questions only when it leaves the lobby with three or more
  players; never alone (the taste).
- Where: two questions in a game of 5 or 7, three in a game of 9, at 1 and 3, 2 and 4, or 2, 4 and 6
  (counting from 0). Never the first (the opener) or the last (the final question). The bank question
  picked for that place stays in the game as the fallback.
- Who is named: a seat that has sent a lie or a pick in this game (so never an empty seat), not named
  before while another is left. With fewer than three seats playing, the question is skipped and the
  bank question played.
- The truth is kept at `games/$pin/aboutTruth`, which no phone can read, until the answers are on the
  table; then it is the `truth` answer, in lower case like every lie. A friend's lie is never refused
  as too close (that would give the truth away); a lie that is the truth is dropped, and its writer
  can still pick it. Up to 5 answers are filled with the prompt's own house answers, which cost points
  like any house lie; an 8-seat table gets none.
- If the named player sends nothing in the 25 seconds, the bank question is played in its place, with
  a fresh 25 seconds (the lies about them are dropped). Phones get a new writing step with the same id
  and rebuild the page, as after any phone comes back to a step.
- How phones learn it: every state of an About question (writing, answers, reveal, scoreboard) carries
  `about: { pid, prompt }`. The truth's reveal row carries `about` and `aboutPoints`. The named
  player is marked as done on the answers' waiting row and is not waited for there; their pick, if an
  older site sends one, is ignored.
- Sends at the same moment: when the last sends of an About question (the truth and a lie, or two
  lies) reach the server together, each `answer` call reads `answers` and `aboutTruth` again after
  writing its own send, and decides "has everyone sent?" on that. Without it no call saw every send
  and the room sat out the 25 seconds. It is the same re-read as "Lies sent at the same moment end the
  question at once" (pull request 108) for a normal question; the two are in different functions of
  `answer.ts` and merge cleanly. Tests: `about.test.js`, "About question: ... sent at the same moment".
- Deploy: **run `functions/bigquery/2026-11-about-us.sql` (three ALTERs) first**, then functions,
  then hosting. **No rules change.** Until the site is live no phone asks, so no game is in the test.
  A phone still on the old site inside an About game sees the question about the named player and a
  plain lie box: if it is the named player's phone, what it sends is taken as the truth; on the answers
  page it shows the list and its pick is ignored. Nothing is held up.
- In the usage data: `opened_games.about_us` and `closed_games.about_us` (the half, null outside the
  test); `question_results.about` (`played`, `fallback`, `skipped`) and `about_prompt`. No answer
  anybody typed goes to BigQuery; the question history (`qHistory`) keeps only the prompt's id for an
  About question. The read queries are in the SQL file: rematches per finished game and games per crew
  per week, by half, and the share of About questions that fell back, by prompt.
- To end the test: make `drawAboutUs` return `true` (everyone) or `undefined` (nobody) and deploy the
  functions. To change a prompt, edit `about-prompts.ts`: never reuse an id.

## Join link previews

A lobby's invite link (`/join-game/<PIN>?via=link`, `/he/join-game/<PIN>?via=link` for a Hebrew game)
now previews in WhatsApp, Telegram, Facebook, iMessage, Slack and X as that game's own invite, in the
game's language: "Dana invited you to play Bullshit" / "הזמנה לבולשיט: Dana מחכה לך", with "Tap to
join game QBCD…" under it and the language's picture (the Hanukkah picture for a Hanukkah game).
Before, every join link showed the site's generic card. The Hebrew words are the same for a man and
a woman ("מחכה לך", "הוזמנת").

- **Functions and site. New HTTP function `joinPreview`; no rule change, no BigQuery change.** The
  site's `firebase.json` sends `/join-game/*` and `/he/join-game/*` to it (two rewrites, ahead of
  `/he/**` and `**`). A merge deploys all functions first, so the function exists before Hosting
  points at it; the normal order is all this needs. Earlier releases added new HTTP functions the same
  way (`laugh`, for one); if the functions step ever fails on it with a permission or
  IAM error, nothing else is released, and the owner gives the deploy account the missing role.
- **How it works** (`functions/src/controllers/join-preview.ts`). The function answers with the
  site's own page: it fetches `/` (or `/he`) from the site, through Hosting's CDN, keeps it in
  memory and checks it again with its ETag every 15 s, so it always names the site's current
  scripts. It rewrites only the tags between the `BS:META` markers and the `<title>`: title,
  description, picture, `og:url` (the link itself, so Facebook doesn't fold it into the home page),
  `og:locale`, and `robots: noindex` (a page with a player's nickname is no page for search).
  Everything else in the page is the same bytes. Every visitor gets the same page: a preview fetcher
  reads the tags, a browser runs the app, which shows the join page for the PIN in the address as
  before. No user-agent sniffing; the address, the PIN and `?via=` stay as they were.
- **What it reads.** Seven small paths of the game: `locale`, `state`, `timestamp`, `hostSeen`,
  `pack`, `creator`, `players` (nicknames and the host mark; phones can already read all of them).
  Never the questions, answers or host key, and it never writes. One log line per answer,
  `joinPreview {"kind":…,"ms":…}`, with no PIN or nickname.
- **Whose name.** The seat the server marked as host (the newest mark), else the seat of the
  browser that created the game. Shown only when it passes the nickname filter (`name-flag.ts`)
  and is not one of the swap names a flagged player gets, so a swapped host is never "Grandma
  invited you". Cut to `NICKNAME_MAX` (9), invisible and direction-changing characters removed,
  HTML-escaped. No usable name: a nameless invite ("You're invited to a game of Bullshit").
- **When it shows the generic card.** An unknown PIN, a finished game, one nobody moved on for six
  hours (`isGameOver`, the join page's own test), a database read slower than 1.5 s or failing, or
  a page that lacks one of the tags: the page exactly as Hosting serves it. If the site's own page
  can't be fetched twice in a row, a small page with the generic tags reloads the same address after
  2 s (never cached) and the fault goes to Sentry; it should never happen.
- **Caching.** Named and generic answers: `public, max-age=300, s-maxage=600`, so the CDN answers most
  taps on a link the sender's WhatsApp just previewed without running the function. A nameless invite
  (the host hasn't joined yet) and a slow read: 60 s, so the name shows soon. Hosting empties its CDN
  on every release.
- **Speed.** A person's first load of a join link now runs a function when the CDN has no copy: on
  the emulators the function took 11 to 17 ms; in production add a cold start when no copy of the
  functions is running (they share one code bundle, about a second or two). The `ms` in the log
  line measures the warm part. Keeping one copy warm (minimum instances) would cost money: the
  owner's call, not done here.
- **Old and new together.** The site isn't changed, so an old site works with the new rewrites and
  the new function works with any site that keeps the `BS:META` block. Roll back by reverting the
  pull request: Hosting then serves the join links as before; the function stays deployed but
  unused (the CLI never deletes a function by itself) and can be deleted by the owner.
- **Tests.** `functions/test/join-preview.test.js` (in `npm test`). On the emulators, with Hosting:
  `node .github/smoke/emulator-join-preview.js` (needs Java, functions and game built, the root's
  `npm ci`): two hosts make an English and a Hebrew game, six preview fetchers fetch both links, an
  unknown PIN and the other pages are checked unchanged, and an iPhone opens the English link, joins
  and lands in the lobby with its join counted as `via = link`.

How to read it (read-only queries in `functions/bigquery/2026-11-join-preview.sql`): link joins per
lobby, the share of lobbies with at least one link join, and players per started game, per week,
tests out, before and after the release. Before (6 to 12 November 2026, tests out): 207 lobbies and
571 joins; 211 joins (37%) came by the invite link, in 66 lobbies (32%), about 1.0 per lobby.

## "Same time next week?" on the final screen (a 50/50 test)

126 of 132 groups that played a second game never sat down together again. Leaving with a date took
seven steps and a crew name (SAVE THIS CREW, then the crew page's NEXT GAME NIGHT), and had one real
press. Now the final screen of a group's second or later game of a sitting offers one button under
REMATCH: REVENGE NEXT WEEK (DEFEND MY TITLE NEXT WEEK for the winner). Its sheet shows tonight plus
seven days and a crew name nobody has to type, and SEND TO THE GROUP ON WHATSAPP puts the date and
the crew link in the group's chat in one tap. Once one player has sent or saved the date, the other
phones on the final screen show it as a banner with I'M IN. The big screen gets one line.
The spec is "Change 1" of the game night loop spec (the project's reports); the code is
`game/src/app/components/next-week` and `functions/src/controllers/next-week.ts`.

- Functions and site. No new function: `crewNight` (HTTP) came with "Who's in?", and this uses it
  as it is. No rule change, no BigQuery change: the new rows use the `shares` columns that are
  there. A merge sends all functions and the site.
- Which games. A Replay, or a crew's game, with two players or more. Not a taste, and not the Replay
  of a taste (that is the group's first game). A group that opens a fresh game by hand keeps the
  phone-memory rule of `repeat-group.ts`, as before.
- Which half. It follows the sitting, not the game: one bit of SHA-256 of `'next-week:' + root`,
  where root is the PIN of the sitting's first game. Replay copies `root` from game to game
  (`games/<pin>/root`, server only); a crew game that is no Replay is its own root. The server
  writes the result on the game's final state, `state.nextWeek` (true: the new screen; false: in the
  test, today's screen; absent: not in the test), where phones already read `state.staged`.
- What is new on a crew: `auto` (made by the sheet under a default name: the browser that made it
  may rename it from the sheet, nobody else) and `night: { time, by, in: { <member key>: <nickname> } }`,
  written only by `crewNight`: `{ crew, time, by }` sets the date (a new time clears the list and
  puts the sender in), `{ crew, nickname, in }` adds a name or takes it off. A crew made on a second
  game now counts the sitting's earlier games too (`earlierGames` in `crew.ts`), so its first message
  says "Dana leads 2 to 1"; this holds for SAVE THIS CREW in the other half as well.
- Old and new together. Functions first: an old site ignores `state.nextWeek` and shows today's
  screen, and counts no `seen-` row. A game replayed before the release has no `root` and is not in
  the test; its next Replay is. The new site on old functions reads no `state.nextWeek` and shows
  today's screen.
- What it records, in `shares` (`SHARE_METHODS` in `analytics.ts`): `next-week` with `seen-card`
  (a phone showed the new button or its banner, once per phone per game), `seen-control` (a phone of
  the other half showed today's screen), `open`, `whatsapp`, `native`, `copy`, `calendar`, `in`; and
  `crew-save` with `next-week` for a crew the sheet made. Rows carry the crew id (once there is one),
  the language and the browser id. Test games (`?via=test`) make test crews, as before; their
  `shares` rows carry no mark of their own, so leave them out by browser id, as for other shares.

How to read it (read-only). The half of a sitting, from the PIN of its first game:

```sql
-- root: the top of the parent_pin chain in opened_games, stopping below a taste (players = 1).
SELECT MOD(TO_CODE_POINTS(SHA256(CONCAT('next-week:', UPPER(root))))[OFFSET(0)], 2) = 1 AS new_half
```

First read, one week after the release: of the sittings in each half that reached a second final
screen, the share that set a date (`next-week` with `whatsapp`, `native`, `copy` or `calendar`),
against the share of the other half that saved a crew or sent a night the old way (about 2% before).
Then, by half: groups back together within 7 days, and the share of second games followed by a third
(the `forks` table), which must not fall: the button sits beside REMATCH.

To play it on the emulators, both halves and both languages: `node .github/smoke/next-week-game.js`.

## Game night fixes after the reviews of "Who's in?" and "Same time next week?"

Small fixes from the two reviews (the project's reports `review-113.md` and `review-114.md`).

- Functions and site. No new function, none removed or renamed, no rule change, no BigQuery change.
  A merge sends all functions and the site.
- **Two sheets, two dates.** `crewNight` takes an optional `prev` with `{ crew, time, by }`: the night
  the sender's screen showed when the sheet opened (null for none). "Same time next week?" sends it.
  If the crew has another night that is still ahead and is not `prev`, the crew keeps it and the
  answer says `kept: true`. A sheet that is open when another phone's date arrives shows that date
  with I'M IN in place of the send buttons. The phone that set the date has CHANGE on its banner,
  and sends its own night as `prev`, so it can still move it. The crew page's NEXT GAME NIGHT sends
  no `prev` and moves the night as before.
- **The message.** A date other than the one the sheet offered reads "Bullshit game night: ..." /
  "ערב בולשיט: ..." in place of "same time next week". In Hebrew the leader reads "יוסי בראש, 2–0".
- **The big screen** shows the date ("Next game night: ...") once a phone has set it.
- **Names on a night's list.** Invisible characters (zero-width, text-direction marks) are taken out
  before the cut; a name that is nothing else, or is not text, is refused like an empty one.
- **The crew page.** A full list says "This night is full." / "הערב הזה מלא."; a night set for the
  small hours (before 05:00) belongs to the evening before, for "tonight", "See you Friday" and the
  home page's TONIGHT line. Hebrew: "הערב משחקים!", "קובעים ערב", "משהו השתבש. נסו שוב.".
- **What it counts.** `crew-night` / `open-lobby` is now one row a lobby: only the press that opened
  it. A press that joined a lobby another phone opened is the new `join-lobby`. Rows before the
  release counted every press. `next-week` gains `change` (CHANGE on the sender's banner).
- Old and new together. An old site sends no `prev` and works as before. The new site on old
  functions: `prev` is ignored, so two sheets can still move each other's date, as today.

## Game night: a date that lost, and one rule for "still ahead"

No new function, rule or setting. The three small findings from the review of the game night fixes.

- **A date that lost.** Two players send different dates within a second or two: the crew keeps the
  first, and the second phone's WhatsApp may already have the other day. When the server answers that
  phone's send with `kept: true`, its sheet (and then its banner) says which night stands: "Ana set
  Saturday 21 November, 16:30 first. Tell the group?" / "קודם נקבע יום שבת, 21 בנובמבר, 16:30 (הצעה
  של מיכל). לעדכן את הקבוצה?", with TELL THE GROUP ON WHATSAPP / "עדכון הקבוצה בוואטסאפ", a message of
  the night that stands. `next-week` gains `tell` (that press).
- **"You're in" and CHANGE go by the server's answer.** They used to trust the date the phone sent,
  so a phone whose date lost, and which the crew later moved to by chance, read "You're in" without
  being on the list, and got CHANGE. Now they follow the night the server set for that send, or the
  list and the night's `by`, as before.
- **One rule for "still ahead".** `nightStillAhead` in game-model.ts: after the next 05:00 on the
  sender's clock. The sheet sends `tz` (its `getTimezoneOffset`) with the date, and crewNight uses
  the server's own time with it, so a night later tonight (the one being played) no longer stops next
  week's on the server while the phone treats it as tonight's.
- Old and new together. An old site sends no `tz`: the server keeps the old rule, later than now. The
  new site on old functions: `tz` is ignored and the answer still carries `kept`, so all three work
  except the shared rule on the server.

## Seat back by name (a guest whose invite link opened in an empty browser again)

Invite links often open in a chat app's own browser (WhatsApp, Instagram, Facebook), which can start
with no saved data. A guest who taps the same game's link again then brings no uid and no player id,
so the seat-back by player id or uid (`seatOf`, one phone one seat) cannot find them, and they got a
second seat: their score split, and the room waited on a ghost (game JVVP, 11 November).

**What it does.** `join` (functions/src/controllers/join.ts `seatByName`) gives the old seat back
when all of these hold, and otherwise adds a seat as before:

- the join brings no player id at all (a browser that has played before is someone's own browser);
- exactly one seat in the game has the typed name (spacing and case aside, cut to 9 as names are);
- that seat joined with the same browser string (user agent);
- that seat's page has gone away: `games/$pin/seen/$pid` is a time, not `true`.

The seat keeps its score and marks, takes the name typed now, and moves to the new browser (its `uid`
becomes the new browser's), so a reload there finds it by its player id. A finished game takes nobody
back, and a seat given back is given back at a full table, as with `seatOf`.

**Two people who share a name stay apart.** A namesake whose page is still connected is never a match;
two quiet seats with the name are too many to choose from; a seat with no browser string or no `seen`
mark (it joined from a page older than this release) is never given away.

**"Gone quiet" is the database's own connection watch, with no extra wait.** Each player's page marks
its seat `true` while connected and asks the database to write the server time when the connection
drops (`onDisconnect`), as `ApiService.followSeat` does from `GameService.register`. Closing a chat
app's browser closes its connection, so the mark flips within a second; a phone that dies without a
word flips when the database's keepalive gives up on it. No clock threshold is added on top: a wait
would only make the real case (a tap a few seconds after closing) fail, and would not help with the
one risk left (below).

**What is stored.** Two server-side nodes per game, both under `games/$pin`, which phones cannot read:
`agents/$pid`, the browser string the seat joined with, cut to 400 characters (the same text the
`users` table already keeps for every join, so no new personal data); and `seen/$pid`, `true` or a time.
Replay carries the browser strings of the seats it keeps (`fork.ts`). No BigQuery change.

**Rules change.** `games/$pin/seen/$pid` may be read and written only by the sign-in that holds the
seat (`auth.uid` equals the seat's `uid`), and only as `true` or a time no later than now. A signed-out
write, or another sign-in's, is refused, so nobody can mark a connected player gone to take her seat.
A seat with no uid (its sign-in failed) never gets a mark, so it is never given back by name. While
connected, the page watches its own mark and sets it back to `true` if it changes from elsewhere.

The rules change means this cannot be released while the Realtime Database Management API is off in
production: the release's access check stops any run whose rules differ from the live ones. It goes
out after the owner switches the API on (the same wait as pull request 61).

**Deploy.** After the Management API step above, the normal pipeline: all functions, then the
database rules, then the site. Old pages
write no `seen` mark, so their seats are never given back by name; the change takes effect for seats
joined from the new site. Nothing for the owner to run.

**Limits.**

- If the chat app keeps its old browser connected in the background when the link is tapped again
  (some Android apps do), the old seat is still "here" and the guest gets a second seat, as before.
- Two players with the same name on the same model of phone (same browser string), where the first
  one's phone is asleep with its page disconnected and the second joins from an empty browser: the
  second takes the first one's seat. Both conditions together are rare; the first player's page
  then still shows the seat it had.
- This does not change the weekly count of ids: the new browser still signs in with a new anonymous
  uid and writes its own `users` row. It removes the second seat, not the second id. Count weekly
  players de-duplicated by nickname, browser string and game group per day for that.
- A name swapped by the nickname filter is stored as the swap name, so a guest who typed a flagged
  name gets a new seat.
- When a namesake does take a seat this way, the first player's page leaves the game for the join
  page once its signal returns: see "Seat taken by a namesake" below.
- The browser strings stay with the game node, like nicknames: nothing deletes old games today. If
  games are ever cleaned up, they go with them.

**How to read it.** Cloud Logging, functions `join`:
`textPayload:"got their seat back by name"` (one line per seat given back), against
`textPayload:"got its seat back"` (by player id or uid).

Checks: `functions/test/seat-by-name.test.js` (in `npm test`), `game/test/game-service.test.js`
(the seat is marked while the phone follows the game), and on the emulators
`node .github/smoke/emulator-rejoin.js` (a signed-out write and another sign-in's write of a seat's
mark are refused, and a sign-in may mark its own seat; a mark changed from elsewhere is set back by the
page; a guest closes her browser and taps the link again in a new
empty one with the same browser string: same seat; another player with the same name, while the
first is here: a seat of her own).

## Seat taken by a namesake (the page notices and offers a fresh join)

**Why.** The seat back by name (above) has one bad case: two different people with the same name on the
same model of phone. If the first one's signal drops and the second joins from an empty browser in that
moment, the second gets the first one's seat and score. Before this change, when the first one's signal
returned, her page still held the same player id: both phones played one seat, each overwriting the
other's lie and pick, and neither knew. In real games since 10 Aug about 1% had namesakes; this case
needs a namesake, a shared browser string and the first one offline at that moment, so it is rarer still.

**What it does.** While a phone follows a game, its page also watches its seat's `uid`
(`games/$pin/players/$pid/uid`, which every phone could already read) next to this browser's own
sign-in (`ApiService.followSeat`). When both are known and differ (`game/src/app/services/seat-owner.ts`
`seatTaken`), the page stops following the game and stops marking the seat, and goes to the join page of
the same game with `?taken=1` (`GameService.seatTaken`), replacing the game page in the history. The join
page says "Someone else took this seat. Another phone joined under the same name. Pick a new name to
join again." (in Hebrew on Hebrew pages), with the nickname box. Her new join brings her old player id,
which the server no longer matches (the seat's uid is not hers) and which also rules out a seat back by
name, so she gets a seat of her own; her old score stays with the seat.

It never fires in the normal cases, since the seat's uid stays this browser's: the same browser
reconnecting or reloading, Replay (the seats keep their uids), a crew rematch (a new seat with this
browser's uid), a player who rejoined in her own browser, and the host's page. The big screen (Present
Game) has no seat and follows none. A seat with no uid (its sign-in failed), or a page not signed in yet,
is never counted as taken.

**What changes.** The site only. No function, rules or BigQuery change; nothing new is stored.

**Deploy.** Merges after the seat back by name (pull request 109), which it is built on. The normal
pipeline; only the site changes. Nothing for the owner to run.

**Limits.**

- Until her signal returns, the first player's phone shows the game it had, frozen; the change acts the
  moment her page hears from the database again.
- Her score and lies so far stay with the seat, now the second player's. Splitting them back is not
  possible from what is stored.
- A phone whose sign-in itself changed (its stored sign-in was cleared while the page kept its player
  id) would also be sent to the join page; such a page could not mark its seat or be matched by the
  server anyway, so a fresh join is what it needs.

**How to read it.** No new event. The new join from this page is recorded with `via` = `link` (the PIN is
in the address), as an invite link's is. The seat-back count above (Cloud Logging,
`got their seat back by name`) is an upper bound on how often this can happen.

Checks: `game/test/seat-owner.test.js` and `game/test/game-service.test.js` (in `npm test`: when a seat
counts as taken; the phone leaves the game for its join page; a seat taken in a game the phone has left
does not move it), and on the emulators `node .github/smoke/emulator-rejoin.js`, step 5: the first Dana's
phone loses its signal, the second Dana on the same browser string gets her seat, and when the first
one's signal returns her page goes to `/join-game/<pin>?taken=1` with the notice; she joins again as
"Dana B", a seat of her own (5 seats); the host, both Noas and the second Dana stay in the lobby, and the
seat stays the second Dana's, marked as here. Without the change in `game.service.ts`, the same run
leaves the first Dana in the lobby on the shared seat and fails.

## Where a host came from

Every game made on the Create page carries where its host's visit started, so the usage data can
tell which routes bring new groups: a search page, a post, an invite link, the home page typed in.
Before this, six first-time hosts in ten left nothing to go by.

- What is kept, with the game: the first page of the visit (`first_page`: the path alone, with
  every PIN and crew id replaced, `/join-game/:pin`), the referring site's host name (`referrer`:
  `www.google.com`, nothing after it), whether the browser had played or hosted before
  (`played_before`, `hosted_before`, read from what the game already keeps on the phone, before the
  new game leaves its own mark), and the whole minutes from that first page to creating the game
  (`visit_minutes`). No full address, no query string, no PIN, no crew id and no new id. A post's
  tag stays in `campaign`, as before.
- How it is noted: once per tab, by the first page of the site the tab loads, under `BS_ARRIVAL` in
  the tab's session storage. The app notes it at start-up (`rememberArrival` in
  `game/src/app/services/arrival.ts`, called by `AppComponent`), so every page of the app is covered,
  including pages added later. A plain page (how to play, the search pages) notes it with a small
  script that `game/seo/build-pages.js` writes into every page it builds, because only the first
  page sees the site the visitor came from. A page of the site that carries no note (one built some
  other way, or tab storage blocked) is still named: the app reads it from its own referrer, and the
  referring site is then NULL.
- Where it goes: the phone sends `arrival` with `newGame`; the server keeps only what `cleanArrival`
  (`game-model.ts`) lets through at `games/$pin/arrival`, which no phone can read (**no rules
  change**: a child of a game without a rule of its own is readable by the server alone). It is
  written to `opened_games` and `closed_games`, and to `users` on the host's own join only, so a
  lobby that never starts still says where its host came from. A Replay and a crew rematch carry
  none of it: it counts the first game only.
- **BigQuery: run `functions/bigquery/2026-11-host-arrival.sql` (three ALTERs, additive) once,
  before the merge.** Until then the rows land without the new fields and those days are lost;
  nothing else is affected. The same file holds the read-only queries: first-time hosts by first
  page and referring site, lobbies that never started by where their host came from, and a check
  that the fields are arriving.
- Deploy functions and hosting together (a merge does both). A phone still on the older site sends
  no arrival: its game is made as before, with the five fields NULL.
- Test games (`?via=test`) carry the fields like any game and are left out of every count by their
  mark, as before (`campaign`, and `via = 'test'` on `users`).
- Reading it: `referrer` is NULL for a typed address and for most links opened from WhatsApp and
  other chat apps, which send none; an in-app browser shows in the `users.useragent` of the host's
  join. A large `visit_minutes` means a tab left open from an earlier evening: `first_page` is then
  that evening's page. `played_before` holds when a browser's id changed, which is what the
  "played on an earlier day" count by id misses.
- Check locally: `cd functions && npm test` (`test/arrival.test.js` prints one row,
  `# where a host came from {...}`), `cd game && npm test` (`test/arrival.test.js`), and a run in a
  real browser against the emulators, from a search page and from an invite link:
  `node .github/smoke/emulator-arrival.js`.

## The night after: a finished game's link shows the night (a 50/50 test)

A finished game's own link (`/join-game/<PIN>`, `/he/join-game/<PIN>`) sits in the group chat of
every table that gathered by link, and people scroll back to it. Until now it answered "Game over.
Check the PIN". For 7 days after the game, in the new half of a 50/50 test by the game's PIN, it shows
the night instead (Product's spreading-loop spec, change 2): "LAST NIGHT AT NOA'S", the winner, the
biggest bullshitter, the lie of the night and how many it fooled, the final scores with how many each
player fooled, and one button. A browser that played that game gets "You were there" and PLAY AGAIN,
SAME TABLE (it reopens the game's own table, "Same table tomorrow", `same-table.ts`); anyone else gets
"You missed it" and START YOUR OWN GAME. While a lobby of that game is open, the new half shows "They're
playing again" above the recap: a player's PLAY AGAIN, SAME TABLE joins that lobby, anyone else gets
JOIN THEM. A player who comes late, while that lobby has started without them and isn't over, gets
"They started without you" above the recap, with CATCH THE NEXT ROUND (while the table still plays it
only says "They're still playing"; once their game is over it joins the lobby that game's Replay opened,
as a guest, or opens the table again if nobody has) and START A NEW TABLE NOW (a new lobby, as PLAY
AGAIN, SAME TABLE did before). Anyone who didn't play sees what they saw before. When the table has a saved crew, "See
who's in next time" opens its page. The other half keeps today's page, with its "Start your own game" ask.

- **Where it is built.** `validateGameName` answers GAME_OVER as before, and within 7 days of a game that
  reached its final scoreboard with 2 or more players it adds `nightAfter`, the recap
  (`functions/src/controllers/night-after.ts`). The join page sends its sign-in uid and its last seat
  with that check, so the server can say whether this browser played. Beside an open rematch lobby the
  control half gets no recap, as before; the new half gets one, under "They're playing again". **Neither
  half sends a `seen-` row on such a page load**, so the read below compares the same visits in both
  halves; `same-table-open` and `join-them` count what happens there. A taste, a game that died in the lobby or mid-game, and a game past 7
  days keep today's page.
- **A player who comes late.** When this browser played and the game's last lobby (`fork`) has started
  and isn't over, the recap carries `tablePlaying` (`lateTable` in `same-table.ts`). It is on the recap
  alone, which the other half doesn't show, and it changes no `seen-` row: both halves send theirs as
  for any player. CATCH THE NEXT ROUND sends `wait` with the table's press (`fork` with `sameTable`), and
  the server answers `TABLE_PLAYING` instead of a new lobby while that game runs. Once it is over, any
  player's press joins the lobby its Replay opened (one hop, without that lobby's host key); with none,
  the press opens the table again, as before.
- **What is stored: nothing new.** The recap is built on each read from the game's own record, the one
  its final screen read. After 7 days nothing is shown, and there is no copy to erase. (The game's own
  record is kept as before: there is still no clean-up of old games.)
- **What it shows.** Only what the final screen showed the table: nicknames, scores, places, the number
  each player's lies fooled, the biggest bullshitter, and one lie, the one that fooled the most. Never a
  question and never a true answer. The lie passes the nickname filter (`name-flag.ts`): a flagged lie
  is skipped for the next best; with none left no lie shows. The host's name follows the link
  preview's rules (`shownName`); without it the heading is "LAST NIGHT'S GAME". The heading's
  "tonight", "last night", "yesterday" or weekday follows the visitor's own clock; a night runs to 05:00.
- **The half.** The lowest bit of the first byte of SHA-256('night-after:' + PIN, in capitals). In
  BigQuery: `MOD(TO_CODE_POINTS(SHA256(CONCAT('night-after:', UPPER(pin))))[OFFSET(0)], 2) = 1` is the
  new half. **A tester's switch:** `localStorage.BS_NIGHT_AFTER = 'new'` (or `'control'`) in the browser
  console. A test game (`?via=test`) shows the recap like any game but sends no row.
- **No new column, no new table, no rules change, no new function.** Rows go to `shares`, which has
  every column they need; the games the buttons start carry their tag in `opened_games.campaign`, as
  every `?via=` tag does.

| `shares.method` (`content_type = 'night-after'`, the game's PIN in capitals in `crew_id`) | When |
|---|---|
| `seen-player`, `seen-other` | the recap showed, to a browser that played that game, or to one that didn't (once per page load; none while a rematch lobby is open) |
| `seen-control-player`, `seen-control-other` | the same moment in the other half: today's "Game over" showed (none while a rematch lobby is open) |
| `create` | pressed START YOUR OWN GAME; its game carries `campaign = 'night-after'` |
| `create-player` | pressed HOST THE NEXT ONE; since "Same table tomorrow" no page shows it, so no new rows (kept for older rows) |
| `same-table` | a player pressed PLAY AGAIN, SAME TABLE; it opens the game's lobby (`origin = 'table'`), or joins the one that opened meanwhile |
| `same-table-open` | the same press while the page showed the table's lobby as open: it joins that lobby |
| `catch-next` | a player who came late, while the table's lobby was mid-game, pressed CATCH THE NEXT ROUND under "They started without you" (the page load itself sends `seen-player` or `seen-control-player` as any player's) |
| `new-table` | the same player pressed START A NEW TABLE NOW there: a new lobby (`origin = 'table'`) |
| `join-them` | a browser that didn't play pressed JOIN THEM under "They're playing again": it goes to the open lobby |
| `crew` | pressed "See who's in next time" |

**How to read it.** The first number is new: how many people open an old game's link at all.
The test's own read is the share of browsers that didn't play and then host a real game within 14
days, by half (the control half has no button, so its hosts started a game on their own):

```sql
WITH seen AS (
  SELECT uid, crew_id AS pin, MIN(time) AS seen_at,
    IF(LOGICAL_OR(method = 'seen-other'), 'new', 'control') AS half
  FROM `bullshit-wtf-prod.analytics.shares`
  WHERE content_type = 'night-after' AND method IN ('seen-other', 'seen-control-other')
    AND time >= TIMESTAMP('2026-11-16') AND uid IS NOT NULL
  GROUP BY uid, crew_id),
hosted AS (
  SELECT s.uid, s.pin, s.half,
    LOGICAL_OR(o.id IS NOT NULL) AS hosted_14d,
    LOGICAL_OR(o.campaign LIKE 'night-after%') AS from_button
  FROM seen s
  LEFT JOIN `bullshit-wtf-prod.analytics.opened_games` o
    ON o.creator_uid = s.uid AND o.time > s.seen_at AND o.time <= TIMESTAMP_ADD(s.seen_at, INTERVAL 14 DAY)
    AND o.players >= 2 AND NOT IFNULL(o.campaign LIKE 'test%', FALSE)
  GROUP BY s.uid, s.pin, s.half)
SELECT half, COUNT(*) AS visitors, COUNT(DISTINCT pin) AS games,
  COUNTIF(hosted_14d) AS hosted_14d, ROUND(SAFE_DIVIDE(COUNTIF(hosted_14d), COUNT(*)), 3) AS share,
  COUNTIF(from_button) AS from_the_button
FROM hosted
GROUP BY half
```

Views of old links a game, and players against the rest:

```sql
SELECT REGEXP_EXTRACT(method, r'(player|other)$') AS who,
  COUNT(DISTINCT crew_id) AS games, COUNT(DISTINCT uid) AS browsers, COUNT(*) AS views
FROM `bullshit-wtf-prod.analytics.shares`
WHERE content_type = 'night-after' AND method LIKE 'seen-%' AND time >= TIMESTAMP('2026-11-16')
GROUP BY who
```

Compare `games` with the finished link-invited games of the same days to get views a game (the spec's
guess was 0.3 to 2). To keep the recap for everyone, make `nightAfterHalf` return true; to drop it,
false. To change the 7 days, `NIGHT_AFTER_MS`.

- Deploy functions and hosting together (a merge does both). A browser still on the older site
  ignores the recap: it shows today's page and sends no row.
- **Checked** with `functions/test/night-after.test.js`, `game/test/night-after.test.js`, and a run on
  the Firebase emulators, `node .github/smoke/emulator-night-after.js`: a whole test game in English and
  in Hebrew, then its link reopened by a player, by a browser that didn't play (whose button opens the
  Create page tagged `night-after`), in the control half, with no switch, and, with the test mark taken
  off, the rows that land in `shares`.

## IndexNow: telling search engines about the pages

[IndexNow](https://www.indexnow.org) is a free protocol used by Bing and the engines that share its
index (Yandex, Seznam, Naver and others; Bing's index also feeds DuckDuckGo and Yahoo). It needs no
account and no sign-in: the site proves it is ours with a key file at its root.

- **The key file** is `game/src/e432234c1f11fa1e0e7d54760e33db98.txt`, with the key as its only
  text. `game/angular.json` lists it in `assets`, so the build copies it to `game/dist/`, and
  Firebase Hosting serves it at `https://bullshit.wtf/e432234c1f11fa1e0e7d54760e33db98.txt` as
  `text/plain` (a real file is served before any rewrite). The key is public by design; it is not a
  secret. To change it, rename the file, change `angular.json`, and change `KEY` in the script.
- **The ping** is the release's last step before the summary, "5. Tell search engines about the
  pages (IndexNow)" (`.github/scripts/indexnow.js`). It reads `game/dist/sitemap.xml`, the sitemap
  this release just deployed, keeps only the `https://bullshit.wtf/...` pages, checks that the live
  site serves the key file (200, `text/plain`, the key), then sends one POST to
  `https://api.indexnow.org/indexnow` with the host, the key, the key file's address and the URLs.
  One request per release, nothing else.
- **It never fails a release.** It runs when the site step passed (also when the questions step
  failed), never on a cancelled run, and exits 0 whatever happens: a missing file, a key file that
  is not live, a refusal (400, 403, 422, 429) or a timeout (15 s a request, 60 s in all) is a
  warning in the run's log, titled "IndexNow". 200 and 202 are a yes.
- **Every release sends every page**, also the unchanged ones; the sitemap has no dates to tell
  which changed. If IndexNow starts answering 429, send only on releases that change `game/`.
- **Try it without sending:** after a site build, `node .github/scripts/indexnow.js --dry-run`
  prints the URLs it would send. Tests: `node --test .github/scripts/indexnow.test.js`.
- **To see it worked:** the deploy run's log for that step says "IndexNow: sent N URLs". Bing
  Webmaster Tools (the owner's sign-in) shows the received URLs under IndexNow once the site is
  verified there.

## Challenge another group: the same questions, both scores side by side

A table that just finished has a score to brag about. On the final screen of a game of 2 or more players
(not a taste, not an idle game), every phone shows CHALLENGE ANOTHER GROUP under SHARE RESULTS ("Same
questions, another group. Both scores side by side at the end."). It opens a sheet with WHATSAPP, SHARE
(the phone's share sheet) and COPY LINK. The message quotes the table's best score and the number of
questions, and its link is `/challenge/<PIN>` (`/he/challenge/<PIN>` for a Hebrew game) with
`?via=challenge-whatsapp`, `challenge-share` or `challenge-copy`. The link's page says "YOU'VE BEEN
CHALLENGED", names the table ("Noa's table", or "A table of 4"), its best score to beat, how many played,
and START THE CHALLENGE, which makes a game hosted from that browser on the **same questions in the same
order**, in the same language and length, then the nickname page as after Create. At that game's end every
phone (and the big screen) shows both tables side by side: each table's best score and first five rows, and
"You beat Noa's table by 500 points!", "Noa's table wins by 300 points." or "A dead heat". That final
screen offers CHALLENGE ANOTHER GROUP again, on the same questions, so a challenge can travel on.

- **Where it is built.** `functions/src/controllers/challenge.ts`. The sheet's press calls
  `validateGameName` with `openChallenge: true` (no new function): only a browser that sat at that game
  (its sign-in uid or its last seat) may open it, and it writes `games/<PIN>/challengeOpen`. From then
  on, for 7 days after the game ended (`CHALLENGE_MS`), its PIN's GAME_OVER answer carries `challenge`, the
  card: the host's name as a link preview may show it (`shownName`), the language, the number of questions
  and players, the best score and the final scores (at most 12 rows). `newGame` with `challenge: <PIN>`
  copies that game's question ids, language, length and pack, and the card, to `games/<new PIN>/challenge`.
  At START (`tick.ts`) a challenge game keeps those ids, whatever the room has seen before, and plays no
  About questions; every other game picks its questions again as before. When a challenge game ends, its
  own PIN's GAME_OVER answer carries `versus` (the card it was made with) for 7 days, which the final
  screen reads. A Replay of a challenge game is a plain game with new questions.
- **What can be forged: nothing.** A link carries only a PIN and a tag. Every name and score comes from
  the games' own records on the server; the site reads them as plain strings and numbers (`readCard`) and
  shows them as text. Names lose invisible and right-to-left control characters and are cut to 24
  characters. A game nobody opened shows nothing at `/challenge/<PIN>`: "This challenge is over" and START
  A NEW GAME (tagged `challenge-over`), as it does after the 7 days.
- **What is stored.** `challengeOpen` on a challenged game, and `challenge` (the other table's card) on a
  game made from a challenge. Neither has a database rule, so no phone can read them; they travel only
  through `validateGameName`. **No rules change, no new function, no new column or table.** Hosting serves
  `/challenge/*` and `/he/challenge/*` as the app's pages (`firebase.json`), with no-cache and noindex.
- **Counting.** The games it makes carry the link's tag in `opened_games.campaign` (`challenge-whatsapp`,
  `challenge-share`, `challenge-copy`, or plain `challenge` for a link with no tag). A test game's challenge
  is a test game: it keeps the test tag whatever its link says, and sends no row.

| `shares.method` (`content_type = 'challenge'`, the challenged game's PIN in capitals in `crew_id`) | When |
|---|---|
| `open` | a player pressed CHALLENGE ANOTHER GROUP and the challenge opened |
| `whatsapp`, `native`, `copy` | sent it: WHATSAPP, the phone's share sheet, or COPY LINK (and SHARE on a phone with no share sheet) |
| `seen` | the challenge page showed its card (once per page load) |
| `seen-over` | the page of a challenge that is over, or was never opened, showed |
| `start` | pressed START THE CHALLENGE |
| `seen-versus` | a phone of the challenge game showed the side-by-side scores |

**How to read it.** New groups a week that a challenge brought, and whether they bring the next one:

```sql
SELECT DATE_TRUNC(DATE(time), WEEK(MONDAY)) AS week, campaign,
  COUNT(*) AS games, SUM(players) AS players
FROM `bullshit-wtf-prod.analytics.opened_games`
WHERE campaign LIKE 'challenge%' AND players >= 2 AND time >= TIMESTAMP('2026-11-18')
GROUP BY week, campaign ORDER BY week, campaign
```

The funnel, by challenged game (sent, page seen, started, finished side by side):

```sql
SELECT method, COUNT(DISTINCT crew_id) AS challenged_games, COUNT(*) AS rows
FROM `bullshit-wtf-prod.analytics.shares`
WHERE content_type = 'challenge' AND time >= TIMESTAMP('2026-11-18')
GROUP BY method ORDER BY rows DESC
```

- Deploy functions and hosting together (a merge does both). A browser still on the older site shows no
  button and ignores `versus`.
- A player of the first table can join the second table and knows the answers: nothing stops that.
- **Checked** with `functions/test/challenge.test.js`, `game/test/challenge.test.js`, and a run on the
  Firebase emulators, `node .github/smoke/emulator-challenge.js`: in English and in Hebrew, table A plays a
  whole test game, a guest sends the challenge, table B opens the link, starts it, plays it to the end on
  the same questions, and every phone of table B shows both tables with table A's scores as stored.

## Google tag (the Google Ads container)

Every page a visitor can land on now carries the Google tag the owner's Google Ads setup gave, container
`GTM-K5W8MS9C`, so Google Ads can see the visits its ads send (the Hebrew ads test: links tagged
`ads-he-hanukkah` to `/he/hanukkah`, `ads-he-family` and `ads-he-party` to `/he`). Only the install: no
conversion event, and the game's code never calls the tag.

- **Where.** The snippet is written once, between the `BS:GTAG` markers of `game/src/index.html`, right
  after the visit beacon. `game/seo/google-tag.js` reads it from there for the plain pages (the search
  pages, `/daily` and `/he/daily`, the 404 page), and `copy-shared.js` hands it to the functions for the
  past daily puzzle pages (`dailyPast`). `he.html` is a copy of the built `index.html`, and the join
  preview (`joinPreview`) answers with the site's own page, so both carry it with no code of their own.
  To change or remove the tag, change that one script in `index.html` and nothing else.
- **Held back for Europe.** Google's EU user consent policy asks for consent from visitors in the European
  Economic Area, the United Kingdom and Switzerland before its tags fire, and the site has no consent
  choice. So the block is one script that first reads the browser's time zone
  (`Intl.DateTimeFormat().resolvedOptions().timeZone`) and, for a visitor who seems to be there, stops
  before anything of Google's exists on the page: no request to Google's loader, no `dataLayer`, no
  `gtag`. Everyone else gets what the owner's snippet gave: the loader (async, now added by the script),
  `window.dataLayer` and `gtag('js', new Date())`. Held: every `Europe/` zone (which also covers Turkey,
  Russia, Ukraine and other countries outside the policy); `Atlantic/Reykjavik`, `Atlantic/Canary`,
  `Atlantic/Madeira`, `Atlantic/Azores`, `Atlantic/Jan_Mayen`, `Atlantic/Faroe`, `Arctic/Longyearbyen`,
  `Africa/Ceuta`, `Asia/Nicosia`, `Asia/Famagusta`, and the French overseas regions inside the EU
  (`America/Cayenne`, `America/Guadeloupe`, `America/Martinique`, `America/Marigot`, `Indian/Reunion`,
  `Indian/Mayotte`); and any zone that names no place (none, `UTC`, `GMT`, `Etc/…`, and every name
  without a `/`, such as `CET` or `GB`). The list is from the tz database's `zone.tab` (2026e); the
  test reads the machine's copy and fails if one of those countries has a zone the hold lets through.
  **What it misses:** a visitor in Europe whose device is set to another place's time zone gets the
  tag; so would a browser that reports a merged zone name for Iceland or a French overseas region
  (`Africa/Abidjan`, `Asia/Dubai`, `Africa/Nairobi`, `America/Puerto_Rico`), which today's browsers
  don't. A VPN changes nothing either way: the sign is the device's clock setting, not its address.
  The hold is in the block itself, so every page that carries the tag carries the hold, and
  `game/seo/google-tag.js` refuses a block whose hold is missing. This is not a consent choice.
- **Not on:** `/privacy` and `/he/privacy` (they carry no script at all, by `game/test/privacy.test.js`),
  and the join preview's last-resort page (a blank page that reloads itself after two seconds).
- **Not in the CrazyGames version.** No ads visitor lands inside CrazyGames' frame, so nothing of Google's
  advertising loads there. `game/scripts/build-portal.js` writes that version's two pages,
  `portal/crazygames.html` and `he/portal/crazygames.html`: the built `index.html` and `he.html` without
  the `BS:GTAG` block, and nothing else changed. `firebase.json` now sends `/portal/crazygames` and
  `/he/portal/crazygames` to them (before: to `index.html` and `he.html`); the headers on those
  addresses are as they were. This is the one place the pages differ from the snippet as the owner sent
  it: there it is left out whole, and wherever it loads it is unchanged. The address with a slash on
  the end (`/portal/crazygames/`) now answers with a redirect to the one without, as every page file does.
- **What it does** is set in Tag Manager and Google Ads, not in this repository. The page only loads
  `https://www.googletagmanager.com/gtm.js?id=GTM-K5W8MS9C` (async) and starts `window.dataLayer`, and
  neither for a visitor the hold stops. With the
  container's tags it may set Google's cookies and send the visit to Google: the privacy page's words
  (`game/scripts/privacy-text.js`) are not changed here and need the owner's say.
- **No header stands in its way:** the site sends no Content-Security-Policy but `frame-ancestors` on the
  CrazyGames address, and has no service worker.
- **Deploy** as any merge: functions and hosting together. Until the functions are live, only the past
  daily puzzle pages lack the tag.
- **Test visits reach Google too:** a play-test from `?via=test` loads the tag like any visit. Our own
  counts still leave tests out; Google's do not know the tag.

**How to read it.** Google's side is in Google Ads and Tag Manager (the owner's sign-in). Ours: what the
ads sent, from the visits table, which the tag does not touch:

```sql
WITH v AS (
  SELECT view, ANY_VALUE(tag) AS tag, ANY_VALUE(page) AS page,
    LOGICAL_OR(IFNULL(created, FALSE)) AS created
  FROM `bullshit-wtf-prod.analytics.visits`
  WHERE time >= TIMESTAMP('2026-12-01') AND view IS NOT NULL
    AND tag LIKE 'ads-%' AND NOT IFNULL(bot, FALSE)
  GROUP BY view)
SELECT tag, page, COUNT(*) AS views, COUNTIF(created) AS created_games
FROM v GROUP BY tag, page ORDER BY tag, views DESC
```

A view that opens on `/he/hanukkah` and taps Start becomes a new view on `/create-game` with the same tag,
so read a tag's views and created games together.

- **Checked** with `game/test/google-tag.test.js` (the snippet as the owner sent it, once in `<head>` of
  every built page, after the beacon, the id in one file, none on the privacy page, none on the CrazyGames
  version's pages, which differ from the site's by that block alone, no `gtag` in the app),
  `functions/test/daily-past.test.js`, the browser smoke test (all 70 pages draw with the tag's host
  refused, as an ad blocker would), and by opening `/`, `/he`, `/how-to-play`, `/he/hanukkah`, `/daily` and
  a missing page of the built site in Chromium: each asks for `gtm.js?id=GTM-K5W8MS9C` once, and the visit
  beacon's rows and the `?via=` tag are the same with the tag allowed and refused. `/portal/crazygames` and
  `/he/portal/crazygames` draw the CrazyGames home and ask for nothing of Google's tag.

## The lone planner: plan it for later, and a waiting table of 3 can start

Spec: the project's `plans/lone-planner-fix.md`. Two changes for the step every new host fails at,
getting the group to the table.

**1. PLAN IT FOR LATER** (`game/src/app/pages/game-staging/plan-later.ts`). A host alone in their own
lobby (`LobbyHostView.alone`, phone and computer, every lobby, no 50/50) gets a card: "Nobody with you
right now?" / PLAN IT FOR LATER / "Pick a time and send the link. Friends tap I'M IN." On a phone it
sits above the invite from midnight to 16:59 local time and under it from 17:00; on a computer always
under the QR card (above, it pushes the QR card below a 1280x720 screen). It opens the INVITE ANOTHER
GROUP sheet (`invite-group.component`) in a new `mode="plan"`: tonight at 21:00 (tomorrow's once it
is 20:00), today's invitation with no best lie, the table's link `/c/<id>?via=table`. After a send the
card says "Game night is set: …" with "See who's in"; a reload keeps it (sessionStorage).

- **Functions: one new HTTP function, `planTable`** (`functions/src/controllers/crew.ts`), none removed
  or renamed. `{ pin, hostKey, time, uid }`: the lobby must still be in GameStaging, `hostKey` must be
  the game's, the name is the host's seat (`host: true`), one table per lobby (kept under
  `games/<pin>/tables/<host pid>`, as `createTable` keeps a guest's). It shares `createTable`'s body
  (`makeTable`); `createTable` itself is unchanged. The table's games carry the lobby's own campaign
  when it has one that is not a test (`ads-he-*`, `seo-*`, `peula-net`), else `table`; a test lobby
  makes a test crew.
- **Old and new together.** Functions deploy before the site (deploy.yml), so the site never calls a
  `planTable` that is not there. If it ever does (a hand deploy of the site alone), the call fails with
  no code of ours (404 or a network error): the sheet closes, the card goes for that lobby, and the
  plain invite stays (`planUnavailable`). A refusal of ours (NOT_HOST, BAD_TIME) shows "That did not go
  through" with "Try again", as the guest's sheet does. An old site never calls it.
- **No rule change.** Phones still cannot write `crews/`.

**What it counts** (`shares`, `content_type = 'lobby-plan'`; no new column): `seen` (once per lobby and
tab), `open`, `sent-whatsapp`, `sent-share`, `copied`, `calendar`, `google-calendar`, `see-table`.
`crew_id` is the lobby's PIN in capitals until the table is made, then the table's id, which joins to
`opened_games.crew_id`. A test lobby or a test crew leaves no row.

Also, one `lobby-help` row per host lobby and tab now records the host's device again:
`seen-classic-phone` or `seen-all-computer` (`deviceSeen` in `lone-host.ts`), the names the ended split
used, so old reports still read and the plan's result can be split by phone and computer hosts.

**2. A waiting table of 3 can start** (`start.ts`, `lobby-host.ts`). `GUEST_START_MIN_PLAYERS = 3`:
once a seated host's page has been hidden, guests may start a lobby of 3 or 4 after 90 s
(`GUEST_START_SMALL_MS`) and a lobby of 5 or more after 45 s, counted from the later of the host hiding
and the lobby reaching 3 (`fullSince`, now kept from the third player in; `hostToBigScreen` clears it
below 3). Lobbies of 2 keep waiting for the host. `HOST_AWAY_MIN_PLAYERS = 5` stays for the Replay
(`fork.ts`: only a Replay of 5 or more is full from its first second), the host's own START panel
(`startPanelDue`) and `bigHint`. Guests then get a big START of their own: "{name} stepped away. Start
without waiting?" / "{name} יצא לרגע. אפשר להתחיל בלי לחכות", START / מתחילים. Unchanged: host-only
START in lobbies of 2, the 5-minute host-gone rule, the 20 s nudge.

**BigQuery, the owner's step.** `opened_games` has no `start_by` column (read 2 Dec 2026), so the
`host-away` starts this change makes are dropped from the rows (`ignoreUnknownValues`) until it is added:

```sql
ALTER TABLE `bullshit-wtf-prod.analytics.opened_games`
ADD COLUMN start_by STRING OPTIONS (description = "How the game left the lobby: host, host-away, host-gone, host-missing or open");
```

The code works with or without it.

**Checked** with `functions/test/plan-table.test.js`, `functions/test/full-lobby.test.js`,
`game/test/plan-later.test.js`, `game/test/full-lobby.test.js`, `game/test/lone-host.test.js`, and the
emulator run `.github/smoke/lone-planner.js` (a lone host on a phone and a computer, English and Hebrew,
at two hours of the day; a test lobby; a lobby of 3 whose guest starts after the host stepped away).
Screenshots: `docs/screenshots/lone-planner/`.
