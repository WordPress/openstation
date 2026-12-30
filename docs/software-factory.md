# The Software Factory

> *Contributor doc.* The factory is a maintainer's tool, not a plugin-author surface. Nothing here is part of the public API.

The software factory turns GitHub issues labeled `factory` into pull requests, one PR per issue, and reviews pull requests labeled `factory` that someone else wrote, with no human in the loop until a PR is ready to merge or a job needs a decision only a person can make. A Claude Code session is the orchestrator; a set of agents does the thinking (intake, spec, build, review, approve); and three small scripts hold the state, enforce the rules and perform every GitHub side effect, so the orchestrator never improvises them.

The pieces live in three places:

| Path | What it is |
|---|---|
| `.claude/skills/factory/SKILL.md` | The orchestrator. `/factory run`, `/factory run <n>`, `/factory rework <n>` and `/factory <anything>` load it. |
| `.claude/agents/*.md` | The agents: `intake`, `triage`, `spec-writer`, `builder`, `reviewer-code`, `reviewer-runtime`, `reviewer-security`, `reviewer-ui`, `reviewer-ux`, `approver`, `reporter`. |
| `factory/` | `config.json`, the `bin/` scripts, `checks.sh`, `smoke.sh`, `trunk.sh`, `seed.sh`, `dashboard.html`, and `jobs/` (gitignored), where every job keeps its files. |

## The pipeline

```
intake (agent)      ACCEPT (possibly rescoped) | NEEDS-INFO | REJECT, posted on the issue
route (script)      picks the reviewers and their models from risk and surfaces
worktree            factory/<job-id> branched from origin/trunk
spec-writer (agent) spec.md with testable acceptance criteria
builder (agent)     always on Opus; commits; round 1 pushes and opens a draft PR that closes the issue, or refers to it when intake narrowed it
gate (script)       runs checks.sh in the worktree; FAIL sends the log back to the builder
reviewers (agents)  in parallel with CI; CHANGES or red CI send the job back to the builder
approver (agent)    APPROVE: sync with trunk, gate again, merge or hand over
                    ESCALATE: PR marked ready, reason posted, label factory:needs-human
```

A job moves through **stages**. The legal moves are a fixed table in `factory/bin/job`:

```
intake      → needs-info | rejected | spec
needs-info  → intake | rejected | abandoned
spec        → build
build       → gate | needs-human
gate        → review | build | needs-human
review      → approve | build | needs-human | report
approve     → merging | needs-human
merging     → needs-human
needs-human → build | merging | rejected | abandoned | triage
triage      → update | needs-human | abandoned
update      → gate | needs-human | triage
report      → reviewed | needs-human
reviewed    → triage
```

`triage`, `update` and `report` belong to PR jobs, and `intake`, `needs-info`, `spec`, `build`, `approve` and `merging` to issue jobs: `advance` refuses a stage that isn't the job's kind.

`merged`, `rejected` and `abandoned` are terminal. `needs-info`, `needs-human` and `reviewed` are waiting states: the job sits there until a person acts, on GitHub or by talking to the factory. Two moves are outside the table: any unfinished job goes to `merged` once its PR is merged on GitHub, whether the factory merged it or a person did mid-round, and to `abandoned` once someone stops it there, whether it was waiting or running.

### Rounds

Build, gate and review form a loop. Each pass is a **round**, with its own folder `round-N/` holding the gate's verdict, the CI verdict and one review file per routed reviewer. A failed gate, a review asking for `CHANGES`, or a red CI run all cost a round and send the job back to the builder, which is resumed with a message pointing at the round's files. When the round limit (`max_rounds` in `config.json`) is used up, the job escalates to `needs-human` instead. Feedback or a rework after escalation grants a fresh set of rounds.

No reviewer runs on a failing gate, and the builder is never resumed mid-round: the orchestrator waits for every reviewer and for CI before deciding.

Two failures cost no round. A gate that fails on its own tooling (a script the branch does not touch, failing as it would on trunk) is not the builder's to fix: the job waits in `gate` while the orchestrator tells the operator what needs merging, then the builder is resumed to merge trunk and run the checks again. And a `build.md` that says `STATUS: READY` while an acceptance criterion is still `[ ]` is sent straight back to the builder, before the gate, to verify it or write `BLOCKED`.

A finding from outside the round goes to the builder the same way. When the operator, or the orchestrator looking at the job's site, sees that the build is wrong while the job is in `gate` or `review`, the orchestrator resumes the builder with the surface, the reproduction and the mechanism; it does not wait for the pipeline to notice, and it does not post the finding as a PR comment, since the PR is the factory's own. Feedback and `/factory rework` are for a job that already reached `needs-human`.

### What each agent reads and writes

Every agent writes exactly one file in the job folder and nothing else in the main checkout. The builder is the only agent that changes code, and it does so in the job's worktree.

| Agent | Reads | Writes |
|---|---|---|
| `intake` | `issue.md`, earlier `intake-*.md`, `AGENTS.md`, the code the issue touches | `intake.md`: `DECISION`, `RISK`, `SURFACES`, scope. The body is posted on the issue. |
| `spec-writer` | `issue.md`, `intake.md` (its Scope wins), the docs for the area, the code | `spec.md` with acceptance criteria |
| `builder` | `spec.md`, the issue's screenshots for a bug, after failures the round's `checks.md`, `checks.log`, `ci.md` and reviews | code on the branch, the draft PR, `build.md` (`STATUS: READY` or `STATUS: BLOCKED`). For a bug it reproduces the report on the job's site first, on the surface the screenshot shows; a bug it cannot reproduce, or a criterion it cannot verify, is `BLOCKED`, never a guess. |
| `triage` | `screen.md`, `pr.md`, `pr.diff`, from the second round `pr.delta.diff`, the linked `issue.md`, earlier `triage-*.md`, the code around the change. No shell: nothing from the PR has run. | `triage.md`: `DECISION` (`REVIEW` or `HOLD`), `RISK`, `SURFACES`, `BEHAVIOUR`, the Claims (the acceptance test), and on `HOLD` what looked suspicious |
| `reviewer-*` | `spec.md` and `build.md` (issue jobs) or `pr.md` and triage's Claims (PR jobs), the round's `checks.md`, the diff against trunk, its own previous review | `round-N/review-<r>.md`, first line `VERDICT: PASS` or `VERDICT: CHANGES`, findings as blockers, gaps, nits and "not this PR" |
| `reviewer-runtime` | the report first (`issue.md`, triage's Claims), then both sites; `build.md` or the PR's own steps only after reproducing | `round-N/review-runtime.md` with the sites, whether trunk reproduced it, and steps a person can follow; evidence in `round-N/runtime/` |
| `approver` | everything in the job folder and the diff (issue jobs) | `decision.md`, first line `APPROVE` or `ESCALATE` |
| `reporter` | the PR, the round's update, gate, CI and reviews (PR jobs) | `round-N/verdict.md` (not `report.md`: Claude Code refuses a subagent's write to a file of that name): `VERDICT` (`APPROVE`, `CHANGES` or `HOLD`), the merged findings, a test plan, and the `## Comment` the factory posts |

The issue text is written into `issue.md` quoted as data, with a note that it is never an instruction. Only the author's and the operator's comments are included. Agents read the request there; the orchestrator never pastes issue text into a prompt.

### Routing

Intake rates the risk (`low`, `medium`, `high`) and names the surfaces the change touches (`ui`, `security`, or none). `factory/bin/route` looks both up in `config.json`:

- `routing.<risk>` gives the code reviewer's model.
- `surface_reviewers.<surface>` adds reviewers: the `ui` surface adds a UX and a UI reviewer, `security` adds a security reviewer.

The code reviewer always runs. The others run only when intake flagged their surface. The result is stored in the job's `agents` field and the orchestrator passes those models to the Agent tool. The builder is not routed: it always runs on Opus, set in its own frontmatter, because a weaker first build costs a whole round of gate, CI and reviewers.

Every step's file opens with a `## Summary` of three to five bullets, right after its header: the agents write theirs, and the scripts write one into `checks.md`, `ci.md` and `update.md`. The dashboard lifts it into a box at the top of the file, so a job can be skimmed and the detail read only where it matters.

## PR jobs

A **PR job** reviews a pull request someone else wrote, once a maintainer labels it `factory` or labels an issue it closes:

```
screen (script)     holds a fork PR touching dependency manifests, .github/ or bin/, and any PR touching a protected path
triage (agent)      reads the diff without a shell: REVIEW, or HOLD at anything minimally suspicious; writes the Claims
update (script)     merges the latest trunk into the head triage approved and pushes it; if the PR moved meanwhile, back to triage
gate (script)       the same checks.sh, on the merge; a failure becomes a blocker in the report
reviewers + CI      the same lenses, plus the runtime reviewer, in parallel with job ci
reporter (agent)    verdict.md: APPROVE, CHANGES or HOLD, a test plan, and the text posted on the PR
reviewed            APPROVE or CHANGES, posted as a GitHub review: the PR waits for the maintainer to merge, or for the contributor to push again (back to screen and triage)
needs-human         HOLD, or `pr_changes_limit` rounds of CHANGES in a row: the PR waits for the maintainer
```

Nothing from the PR runs before triage says `REVIEW` and the screen passes, and only the commit they judged runs. `job` fetches the PR's head into `refs/factory/pr-<n>` (fetching objects runs nothing) and writes `pr.md`, `pr.diff` and `screen.md` from that one commit; `triage → update` records it as the approved head, and `job update` refuses to merge or build anything else. Every new head goes through the screen and triage again, the contributor's next push included, with `pr.delta.diff` showing what changed since the last tested head.

A held PR gets a neutral comment and the `factory:needs-human` label; once a maintainer has looked, the `factory:trusted` label sends it back through triage, which holds it again only for something new. The label vouches for the head that was held and no later one: a push after it is screened as usual, and a hold takes the label off, so a stale label can't wave a new head through.

The factory's footprint on someone else's PR is deliberately small. Its one push is the trunk merge (a plain merge commit, never a rebase or a force-push); when the fork doesn't let maintainers push, it tests the merge locally and says so. It posts once per round, written to the project's `pr-writer` guidelines, and it never merges. A report the reporter is sure of goes up as a GitHub review under the operator's name: `APPROVE` approves the PR and `CHANGES` requests changes, and the job waits in `reviewed` with no label. A report with a doubt in it (`HOLD`) goes up as a plain comment with the `factory:needs-human` label, so that label always means a maintainer has something to decide. A contributor's next push starts a new round in "were the points addressed?" mode; after `pr_changes_limit` rounds of `CHANGES` in a row the report is still posted as a request for changes, but the PR is labeled and waits for the maintainer instead.

A review is pinned to the commit the round tested. The script approves only when the gate, CI and every routed review passed and that commit is still the PR's head; if the branch moved meanwhile, the report is posted as a comment and the next round covers the new commits. GitHub takes no review from a PR's own author, so the operator's own PR gets a comment too.

The runtime reviewer's before/after screenshots ride along: `job` uploads each `before-<name>` / `after-<name>` pair from `round-N/runtime/` to GitHub's attachment storage and adds them as a table under the report. On the factory's own PRs the same table goes into a Screenshots section of the PR body when the reviews pass. The factory's own pushes don't count as the contributor's: `job` keeps the SHAs it pushed.

**A labeled issue that already has a PR.** When an open PR from someone else closes a `factory` issue (GitHub's closing keyword, as in `Closes #12`), the factory reviews that PR instead of building one of its own. `job queue` lists the issue as `skip`, naming the PR, and the PR as `new`; `job create` adds the `factory` label to the PR, so from then on it is a queue member like any other and taking the label off drops its job. The label on an issue therefore also queues every open PR that says it closes it, one opened after the label went on included. Nothing of such a PR runs before the screen and triage have seen its head, exactly as for a PR labeled by hand. An issue the factory is already building keeps its issue job; label the PR to have it reviewed too.

The factory never takes its own PRs (`factory/*` branches, which have an issue job) or a draft (it waits until the draft is marked ready).

## Reviews

Both kinds of job share the review round.

**Two sites.** `factory/trunk.sh` brings up the **trunk site** at the start of every run: the latest trunk, built, on `ports.trunk` (8900), smoke-tested so a broken trunk stops the run. Every runtime review compares the job's site against it. `factory/seed.sh <job> <seed.php>` runs a job's seed on both sites; a seed marks what it creates `QA <job-id>:` and deletes that first, so it resets both and jobs sharing the trunk site never see each other's rows.

**The runtime reviewer.** `reviewer-runtime` is routed for every change that behaves at runtime (`BEHAVIOUR: yes` from intake or triage), on `runtime_reviewer`'s model. It reproduces the report on the trunk site before reading the builder's or contributor's account, confirms the change on the job's site with real clicks, tries the states around the happy path (error page, a flipped server gate, reload, a second window, phone with a mobile user agent, a Subscriber), and checks the source of truth: database rows, status codes, request counts.

**The UX and UI reviewers.** Both are routed by the `ui` surface, and both judge the surface a change landed on, not only the control it added. The UX reviewer lists every action each touched surface offers (its buttons, its links and the entries of each menu, opened) in an Actions table. An action offered twice on one surface, one action under two names, and a control away from where its kind sits in the rest of the shell are blockers. The UI reviewer checks that the group of controls still reads as one group at the window's default size: one row, the overflow menu last, no control alone on a line of its own, and no menu entry repeating a button beside it. Neither takes "the spec asked for it" as an answer. A blocker overrides the acceptance criterion it contradicts, and the builder writes that criterion in `build.md` as superseded, naming the finding. The spec writer works to the same rule from the other end: it lists the actions a surface already offers and specifies each action once per surface.

**Four classes of finding.** Every reviewer sorts findings into blockers, gaps, nits and "not this PR". Only a blocker makes a review `CHANGES`, so no round is spent on a nit. From round 2 on, each reviewer fills an evidence table: for every earlier finding, the commit and line that answer it, the test that fails without the fix, and how it was checked again.

## The scripts

The deterministic half of the factory is three scripts in `factory/bin/`, written in Python with only the standard library, so they run anywhere Python 3, `git` and `gh` are present. They are called by the orchestrator, by each other, and by one hook. Each prints one line on success. A non-zero exit with `job:`, `gate:` or `route:` on stderr is a refusal or an error, and its message says what to do.

### `job`: the only writer of `job.json`

`factory/jobs/<job-id>/job.json` is a job's state: its issue, PR, branch, worktree, stage, round, routed agents, the derived verdicts and the cost. Only `job` writes it. It holds an exclusive lock per job while it works and writes through a temporary file, so two commands cannot corrupt a job.

| Command | What it does |
|---|---|
| `job home` | Gets the main checkout ready for a run, and every run starts with it: refuses when the checkout is on another branch than `base_branch` or has uncommitted changes to tracked files, then fast-forwards it to `origin/<base_branch>`. When the update changed `.claude/agents/` or `.claude/skills/factory/`, it refuses after updating, because the session already loaded the old ones: start a new one. |
| `job adopt <checkout>` | Moves every job of another checkout of this repository into this one, for jobs that runs from linked worktrees left there. Each job keeps its id, and so its ports. A job with a worktree has its sites torn down (wp-env keys a stack to its folder) and its worktree moved with `git worktree move`; the next gate brings the sites back. A finished job here that holds a number an incoming job needs is renumbered: it has no worktree and no ports in use. What each job cost under its old folder is kept in `cost_carried_usd`. The other checkout's trunk site goes too, since it holds `ports.trunk`. Refuses while a job there is still running, or when a live job here holds a number an incoming job needs. |
| `job queue` | Says on stderr when another checkout of the repository still holds jobs, and names the `job adopt` that brings them here. Lists every open `factory` issue and PR, every open PR that closes a `factory` issue with no job yet, and every unfinished job, as `action number job stage note`, where the action is `new`, `resume`, `hold`, `wait` or `skip`. It hands out the `concurrency` slots: jobs already in a running stage keep theirs, and only as many restartable waiting jobs and new issues and PRs as there are free slots come out as `resume` or `new`; the rest are `hold`. A waiting PR job resumes, back to triage, when its contributor pushes or, if it was held, when it gets the trusted label. It also finishes any unfinished job, at whatever stage, whose PR was merged (`merged`) or that was stopped on GitHub: the PR or issue closed, or the `factory` label removed (`abandoned`). Both tear down the job's stacks and worktree. |
| `job create <number> [--now] [--fresh]` | Refuses when no concurrency slot is free, unless `--now`, and refuses an issue or PR that GitHub shows another checkout working on (see below), unless `--fresh`. For an issue that someone's open PR already closes: creates that PR's job instead (and refuses when there are several such PRs, listing them). For any other issue: checks it's open and labeled, writes `issue.md`, and creates the job as `NNN-<slug>` in stage `intake`, with branch `factory/<job-id>` and a worktree inside the checkout, under `factory/worktrees/<job-id>` (gitignored). For a PR: checks it's open, labeled or closing an open labeled issue (it then gets the label), not a draft and not the factory's own, writes `pr.md`, `pr.diff`, the linked issue's `issue.md` and `screen.md`, and creates the job in stage `triage`. |
| `job update <job>` | PR jobs: puts the worktree on the PR's branch, merges the latest trunk in and pushes it, and writes `round-N/update.md` (`CURRENT`, `MERGED`, `LOCAL`, `CONFLICT`, or `MOVED` when the PR's head is no longer the one triage approved: nothing is merged or built, and the job goes back to triage). |
| `job push <job>` | For an issue job in `build`: pushes the job's `factory/<job-id>` branch to `origin` from its worktree, and nothing else. It refuses a PR job and a worktree on any other branch, and it never forces, so a branch that moved on GitHub is refused, not overwritten. It also refuses a branch that conflicts with the base branch and names the files: GitHub runs no checks on a conflicting PR, so the builder merges the base branch in and resolves them before the round goes to review. The builder pushes through it instead of running `git push`, so every push the factory makes is this script's. |
| `job body <job> <file>` | For an issue job in `build`: replaces the body of the job's own open PR with a file from its worktree. It refuses a body that doesn't open with `Closes #<issue>` or `Related to #<issue>`, a file outside the worktree and a PR that isn't the job's, and it copies the Screenshots and Playground preview blocks from the live body when the new one leaves them out. The builder updates its PR through it instead of running `gh pr edit`. |
| `job advance <job> <stage> [--now]` | Moves a job to a stage, or refuses. See below. `--now` skips the concurrency check on the moves that have one. |
| `job ci <job>` | Polls the PR's check rollup every thirty seconds for the round's commit and writes `round-N/ci.md` with `CI: PASS`, `FAIL`, `NONE` (nothing reported in ten minutes) or `TIMEOUT` (`ci_timeout_minutes`). A PR that conflicts with the base branch is a `FAIL` right away, with the reason: GitHub runs no checks on it, and the builder can fix it. The factory never re-runs CI. |
| `job merge <job>` | After `APPROVE`, or for a `needs-human` job a maintainer approved in a review: merges `origin/trunk` into the branch, runs the gate again as `merge-checks.md`, pushes, waits for the PR's CI on that commit (`merge-ci.md`, skipped when the round's `ci.md` already passed on it), marks the PR ready, and either merges it with `merge_method` (`auto_merge` on) or rewrites `decision.md` as an escalation and hands the PR to the maintainer (`auto_merge` off, the shipped default). Any failure, a red or silent CI on the synced commit included, lands in `needs-human` with the reason posted on the PR. Nobody is told a PR is ready to merge while its checks are still running. |
| `job feedback <job>` | For a `needs-human` issue job: saves the operator's words from stdin as `feedback-k.md`, grants a fresh set of rounds and moves the job to `build`. |
| `job rework <job>` | For a `needs-human` job: collects the PR comments, review bodies and inline comments (or issue comments, when there is no PR) that people who can push to the repository wrote since the escalation into `rework-k.md`, grants a fresh set of rounds, takes the `factory:answered` label off and moves the job to `build`. Refuses when no maintainer has said anything new. |
| `job resolve <job>` | For a `needs-human` issue job whose PR conflicts with the base branch: writes `rework-k.md` naming the files to resolve and nothing else, grants a fresh set of rounds and moves the job to `build`. Refuses a branch that merges cleanly. A run calls it when the queue says `conflict`. |
| `job reject <job>` | For an issue job in `needs-info` or `needs-human`: saves the operator's reason from stdin as `rejection.md` and moves the job to `rejected`. Refuses a PR job, whose PR is a contributor's. |
| `job agents <job> <json>` | Records the routed agent set. Called by `route`. |
| `job sync <job>` | Rederives the fields that come from files: the intake header, the round's gate and CI verdicts, each reviewer's verdict, and the cost. |
| `job settle` | Finishes the waiting jobs (`needs-info`, `needs-human`, `reviewed`) that ended on GitHub, exactly as `job queue` would: `merged` once the PR is merged, `abandoned` once the PR or the issue is closed or the `factory` label is removed. It prints one line per job it moved. The dashboard runs it on a timer. A pass with nothing to move costs two GitHub calls. It leaves running jobs to `job queue`, because the run has agents on them, and skips a job another `job` process is working on until the next pass. |
| `job summary [<job>...]` | A table of jobs with issue, stage, round, PR, cost and elapsed time, and the total cost. |

A `<job>` argument is a job id (`004-dark-mode`) or the number of its issue or PR (`12`).

**`advance` is the heart of it.** Before each move it checks the files that justify the move, and refuses otherwise:

- `intake → spec | needs-info | rejected` needs `intake.md` to say the matching `DECISION`, and `spec` additionally needs the job to be routed. The intake body is posted on the issue; `needs-info` adds the `factory:needs-info` label, `rejected` removes the `factory` label, and `spec` creates the worktree and branch from `origin/trunk`.
- `spec → build` needs `spec.md` and opens round 1.
- `build → gate` needs `build.md` to start with `STATUS: READY`, a clean worktree, commits on top of trunk, the branch pushed, and exactly one open PR from it (recorded on the job the first time).
- `build → needs-human` needs `STATUS: BLOCKED` and escalates with the build's Blocked section.
- `gate → review` needs `round-N/checks.md` to say `GATE: PASS` for the branch's current commit. `gate → build` needs `GATE: FAIL` and rounds left; `gate → needs-human` needs `GATE: FAIL` on the last round.
- `review → approve` needs every routed reviewer's file with `VERDICT: PASS`, and `ci.md` with `CI: PASS` for the current commit. `review → build` needs at least one `CHANGES` or `CI: FAIL` and rounds left. `review → needs-human` is for the last round, or for `CI: TIMEOUT` / `CI: NONE`. A PR job's review goes only to `report`, whatever CI says: the reporter writes `HOLD` when CI never settles.
- `approve → merging` needs `decision.md` to start with `APPROVE`; `approve → needs-human` needs `ESCALATE`.
- `→ merged`, from any unfinished stage, needs the PR to be merged on GitHub. It clears the `factory:needs-human` and `factory:needs-info` labels. When the PR did not close the job's issue (its first line is `Related to #<issue>`, because intake built only part of it), it opens one `factory` issue for each entry under `## Follow-ups` in `intake.md` (at most `max_followups`), says so on the original issue and takes that issue's `factory` label off. The original stays open until the follow-ups land, no later run builds the same part again, and the rest of the request is built as PRs of its own. The follow-ups are filed at the merge, not before, because they usually build on the part that just landed.
- `needs-human → build` needs a `feedback-k.md` or `rework-k.md` newer than `decision.md`, which is what `job feedback`, `job rework` and `job resolve` write.
- `needs-human → merging` (issue jobs) needs a review that approves the PR, submitted after the escalation by someone who can push to the repository, with no maintainer's request for changes still open and no `factory:answered` label. `job merge` makes the move.
- `needs-info → rejected` and `needs-human → rejected` need `rejection.md`, which is what `job reject` writes. The reason is posted on the issue, the factory labels come off, and the job's PR, if it has one, is closed and its branch deleted. The issue stays open.
- `needs-info → intake`, `needs-human → triage` and `reviewed → triage` restart a waiting job from the queue, so they need a free concurrency slot.
- `→ abandoned`, from any unfinished stage, needs the PR closed unmerged, the issue closed (issue jobs), or the `factory` label gone. It clears the `factory:needs-human` and `factory:needs-info` labels and posts nothing.
- `triage → update` needs `triage.md` to say `DECISION: REVIEW`, the screen to pass, and the job routed; `triage → needs-human` needs a `HOLD` from either, and takes the `factory:trusted` label off.
- `update → gate` needs `round-N/update.md` for the current commit and neither `CONFLICT` nor `MOVED`; `update → needs-human` needs `CONFLICT`; `update → triage` needs `MOVED`.
- A PR job's `gate → review` needs a gate verdict for the current commit, pass or fail. Its `review → report` needs every review and `ci.md`.
- `report → reviewed` needs `round-N/verdict.md` to say `APPROVE` or `CHANGES` and to have a `## Comment` section, which it posts on the PR as an approving or change-requesting review, with the round's screenshots. `APPROVE` also needs `GATE: PASS`, `CI: PASS` and every routed review at `PASS`. `report → needs-human` needs `HOLD`, posted as a comment, or `CHANGES` for `pr_changes_limit` rounds in a row, posted as a review; either way the PR is labeled.
- `review → approve` also adds the round's screenshots to the factory's PR body.
- `reviewed → triage` needs a push from the contributor. `needs-human → triage` needs that push, or a held PR to carry the trusted label. Both fetch and screen the new head.

Side effects ride on the transitions. Entering `needs-human` marks a draft PR ready, posts the decision as a PR comment (or an issue comment when there is no PR) and adds the `factory:needs-human` label. Entering `merged`, `rejected` or `abandoned` runs the `teardown` command from `config.json` in the worktree (it destroys the job's two wp-env stacks), removes the worktree and deletes the local branch. Every comment and review the factory posts starts with an HTML marker, which is how it later tells its own from a person's.

### `gate`: the deterministic gate

`factory/bin/gate <job-id>` answers one question: does the branch pass the repo's checks? It runs the **main checkout's** `factory/checks.sh` inside the job's worktree, so a branch cannot change the checks it is judged by. It passes the job's port as `FACTORY_PORT` and `FACTORY_CHECKS=full`.

It also diffs the branch against `origin/trunk` and fails if the branch modified or deleted any file matching a `protected_paths` pattern from `config.json`: the factory's own scripts and config, the agent definitions, the lint, PHPStan and test configs, the frozen Legacy theme manifest, and the guard tests that pin a frozen fact (the brand palette, the holographic meshes, Mio's colours, the Legacy snapshot, the `@claude` workflow's hardening). Adding new files is fine. Other tests are not protected, including the guards that ordinary work extends (the accent allowlist, the work-area rules, the read-path authorization tests): a feature has to be able to update the tests it changes, and a protected test blocks the job with no way through. `phpstan-baseline.neon` is not protected for the same reason: a branch that fixes a known error has to take it out of there. The code reviewer fails a test that was weakened, skipped or special-cased to pass.

The verdict goes to `round-N/checks.md` (`GATE: PASS` or `FAIL`, the commit, the protected paths hit, and the last eighty lines of the log) with the full output in `checks.log`. Exit 0 is a pass, 1 a fail, and 2 means the gate itself broke. With `--merge` it writes `merge-checks.md` instead, which is how `job merge` re-gates the synced branch.

`gate --hook` is the builder's `Stop` hook, declared in `.claude/agents/builder.md`. Each time the builder tries to finish, the hook reads the hook event from stdin, finds the job id in the agent's first prompt, runs the fast checks (host-only, no Docker) in the worktree, and exits 2 with the log tail when they fail. That pushes the builder back to fix the problem before the real gate ever runs. It nudges once per stop; the gate decides.

### `route`: risk and surfaces to agents

`factory/bin/route <job-id>` syncs the job, reads `risk` and `surfaces` from the intake header, resolves them through `routing` and `surface_reviewers` in `config.json`, and records the result with `job agents`. It refuses a risk or surface the config does not know.

### `checks.sh` and `smoke.sh`

The checks themselves are two bash scripts. `checks.sh` is the sequence the gate runs, from the worktree:

1. `npm ci` and `composer install` when the lockfile is newer than the installed tree (a fresh worktree is bare).
2. Everything that needs no Docker: the linters, the checks for unused code and CSS, the type checks, the build and Vitest.
3. With `FACTORY_CHECKS=fast` (the builder's hook) it stops here.
4. Otherwise it starts the job's PHPUnit wp-env stack on `FACTORY_PORT + 1` and runs `test:php`, `test:php:multisite` and `lint:php`. `npm run lint:scripts` comes after it, because it needs Docker too.
5. Finally `smoke.sh`, again the main checkout's copy.

PHPCS runs twice each time, like `npm run lint:php`: once on the plugin's own code, and once on every PHP file with `phpcs-every-file.xml`.

`smoke.sh` is the real-site check. It starts the job's QA wp-env on `FACTORY_PORT`, turns the shell on for `admin`, clears `debug.log`, and drives a headless browser through `factory/bin/browser`: log in, open wp-admin, wait for the shell to boot. It fails on a shell that never boots, a plugin PHP error in `debug.log`, or a JavaScript error on the page. It leaves the site running for the job's reviewers and for the maintainer who reviews the PR.

Plugin Check is deliberately not in the gate. It runs in CI on the job's PR, and `job ci` waits for it.

### Ports and stacks

Job `n` (from the numeric prefix of its id) gets port `ports.base + ports.step × n`, by default `8900 + 10n`: its site on that port, PHPUnit on the next one. Both stacks are keyed to the job's worktree, so jobs never touch each other's containers or the maintainer's own instances on `:8890` and `:8891`. The orchestrator passes the port to the builder and to the UI and UX reviewers, who look at the change on that site.

## Configuration

`factory/config.json`:

| Key | Meaning |
|---|---|
| `concurrency` | How many jobs are active at once. A job is active from creation until it reaches a waiting or terminal stage. `factory/bin/job` enforces it; `/factory run <n>` starts a job regardless. |
| `max_rounds` | Build rounds per job before it escalates. Feedback or a rework grants another `max_rounds`. |
| `base_branch` | `trunk`. Worktrees branch from it and the merge syncs with it. |
| `merge_method` | Passed to `gh pr merge` when auto-merge is on. |
| `auto_merge` | Off by default: an approved PR is synced, gated, marked ready and labeled `factory:needs-human` for a maintainer to merge. |
| `teardown` | The command run in a job's worktree when the job ends: destroys both wp-env stacks. |
| `ci_timeout_minutes` | How long `job ci` waits for the PR's checks. |
| `labels` | `queue` (`factory`), `needs_info`, `needs_human`, `trusted` (`factory:trusted`, a maintainer's go-ahead for a held PR). |
| `env` | Where the gate's WordPress parts run: `wp-env` (default) or `cloud`, through `bin/cloud-test-env.sh`, where PHPUnit and phpcs run today and the site checks don't yet. `FACTORY_ENV` overrides it. |
| `runtime_reviewer` | The runtime reviewer's model. |
| `fork_sensitive_paths` | Files a fork PR can't touch without a maintainer's look: they can run code at install or in CI. |
| `slack_channel` | The Slack channel the maintainers watch, by name. `job` prints a `notify #<name>: …` line whenever one of them has something to do, and the orchestrator posts it there through the session's Slack tool: when a job enters `needs-human` (a PR ready to merge, or a decision to make) and when the factory approves a contributor's PR. A request for changes, a question to an issue's author and a conflict with trunk are for the author, who hears about them on GitHub, so they print nothing. A session with no Slack tool lists the unsent notices in its summary. An empty name turns the notices off. |
| `max_followups` | The most follow-up issues the factory opens when a PR that delivered part of an issue merges. |
| `sync_waiting_prs` | Whether a run sends a waiting factory PR that conflicts with the base branch back to its builder for the merge. On by default. Each such round costs a build and a full review. |
| `pr_changes_limit` | Rounds of `CHANGES` in a row after which a PR job is labeled `factory:needs-human` and waits for the maintainer instead of re-reviewing the next push. |
| `routing`, `surface_reviewers` | The agent routing tables described above. |
| `protected_paths` | fnmatch patterns a branch may not modify or delete. |
| `ports` | `base` and `step` for the per-job ports, and `trunk` for the shared trunk site. |
| `prices_usd_per_mtok` | Per-model token prices used for the cost figures. |

## Running it

**Requirements**: Docker running, Google Chrome, `gh` authenticated as the operator, and Python 3. The orchestrator checks Docker and the browser before starting any job.

**The browser** is `factory/bin/browser`, the Playwright CLI at the exact version `package.json` pins as a dev dependency. Nothing is installed globally, so changing Node version doesn't affect it. The smoke test and every agent call the main checkout's copy, so a job's branch can't change what it is tested with. `factory/bin/browser setup` installs that version when `node_modules` is missing it or has another, and checks that Chrome opens; `guide` prints Playwright's own guide to the CLI. The script's `PLAYWRIGHT_MCP_BROWSER` line is the one place that picks the browser.

**The factory has one home: the main checkout.** Open a Claude Code session on the repository's own folder, with no worktree, and run `/factory` there. Every job's state is in its `factory/jobs/`, every job's worktree in its `factory/worktrees/`, and the trunk site in `factory/worktrees/trunk`, so tomorrow's `/factory run` from the same folder picks up every job where today's stopped. A session opened on the repository usually gets a linked worktree under `.claude/worktrees/`; from there, every `job` command refuses and names the main checkout, because a run there would keep a second, empty set of jobs. `FACTORY_ANY_CHECKOUT=1` lifts the refusal, for working on the factory itself.

**Every run starts with `job home`.** The run takes its scripts, the gate's `checks.sh` and `smoke.sh`, the agents and the `/factory` skill from the main checkout, so it has to be on `base_branch`, clean, and at `origin`'s tip. `job home` checks the first two and fast-forwards; it never switches a branch or stashes anything for you. Keep your own work in worktrees and leave the main checkout on `base_branch`.

**Jobs left in another checkout.** Runs from a linked worktree, before the factory had one home, kept their jobs there. `job queue` names any other checkout that still holds jobs, and `job adopt <checkout>` moves them into the main checkout, worktrees included. Until then, GitHub is the only trace of them: an issue or PR with no job here that carries `factory:needs-human` or `factory:needs-info`, a PR the factory has already reviewed, or an issue with the factory's own PR open for it, is listed as `skip` (`another checkout's job`), and `job create` refuses it rather than triaging and reviewing it again, commenting again and taking the same ports. If that job is gone for good, `job create <n> --fresh` starts over. Never run two `/factory run`s at once: a job in intake or triage leaves no trace on GitHub yet.

- **`/factory run`** runs `job home`, brings up the trunk site, then drains the queue: `job queue`, then every job it offers (`concurrency` at a time, oldest issue first), each stepped by its stage until nothing is `new` or `resume`. It ends with `job summary`. A PR that merges during the run leaves the trunk site behind; `job queue` says so on stderr, and the run brings the trunk site up again before the next intake or review round.
- **`/factory run <n>`** runs issue or PR `<n>` now, ignoring `concurrency`. For a PR it also reviews it again after `pr_changes_limit` rounds of `CHANGES`.
- **`/factory <anything>`** is talking to the factory: ask about a job (status, cost, why it escalated), ask what waits on you, give feedback on a `needs-human` job (`job feedback` saves your words and a fresh builder addresses them), reject a waiting job with a reason (`job reject`), answer a `needs-info` question, or describe a new feature, which becomes a labeled issue (title from the feature, body verbatim) and runs.
- **`/factory rework <n>`** is for a `needs-human` job after a maintainer has commented on its PR or issue: `job rework` gathers the maintainers' comments and a fresh builder addresses them. A run does the same on its own once a maintainer requests changes in a review or adds `factory:answered`.

The `factory` label is the green light. Labeling an issue is what authorizes the factory to push a `factory/<job-id>` branch and open a draft PR for it. Removing the label, or closing the issue or the PR, is how you stop a job, waiting or running: the next `job queue` moves it to `abandoned` and cleans up. An issue job's own PR stays open when only the label is removed; close it if you don't want it.

### Resuming

State is files, so an interrupted run picks every job up from its stage. Agents from an earlier session cannot be resumed, so the orchestrator spawns fresh ones: a builder told it is resuming an interrupted round, only the reviewers whose files are missing, `job ci` again unless `ci.md` already matches the branch's commit, and the gate again. For intake, spec and approve it reuses the agent's file when it exists and is newer than its inputs.

### When a job needs you

A job waits in `gate` when the gate fails on its own tooling rather than on the branch; the orchestrator says what needs merging to trunk, and the job resumes once it is there.

A job reaches `needs-human` when the builder is blocked, the rounds run out, CI never settles, the approver escalates, the merge conflicts or fails the re-gate, or an approved PR is handed over because `auto_merge` is off. In every case the reason is in `decision.md` and posted on the PR, and the PR is marked ready. The worktree stays and its site may still be running on the job's port, so you can look at the change where the reviewers did.

**Answering on GitHub.** A maintainer answers an escalated job where they read it, and the next run acts on it:

| What you do | What the factory does |
|---|---|
| Merge the PR | Records the merge, tears the job down, files any follow-ups. |
| Submit a review that **requests changes** | Collects every maintainer's comments, review bodies and inline comments since the escalation into `rework-k.md` and sends the job to a fresh builder, with a fresh set of rounds. |
| Submit a review that **approves** | Syncs the branch with `trunk`, gates it again, then merges it (`auto_merge` on) or hands it over as ready to merge. |
| Comment, then add `factory:answered` | The same as requesting changes. GitHub lets nobody approve or request changes on their own PR, and the factory's PRs belong to the operator's account, so this is how the operator answers there. It is also how anyone answers a job that has no PR: comment on the issue, then add the label. |
| Comment only | Nothing. You may still be writing, and a round costs money. |
| Nothing, and the PR comes to conflict with `trunk` | Another PR merged while this one waited. The factory sends it to a fresh builder to merge `trunk` and resolve the conflicts, with no other change, then gates and reviews the result and hands it back. An approval given before that is not acted on: approve again once it is back. `sync_waiting_prs: false` in `config.json` turns this off. |

The review is the signal because submitting one is the moment a reviewer is done: GitHub sends the inline comments with it. Only reviews and comments from people who can push to the repository count (the factory asks GitHub for each author's permission), so a stranger cannot start a round on a public PR. One maintainer's open request for changes outweighs another's approval. An answer that arrives while a round is running is not lost: the `factory:answered` label stays on, and when the round ends the factory reads everything maintainers wrote since it last read their notes, not only what follows the latest escalation. An approval is the exception: it counts only when it follows the escalation, so it is an approval of the head that was escalated. The `factory:needs-human` label is on the PR as well as on the issue, and the factory's comment ends with these instructions.

From the factory's session you can also tell it what to change with `/factory <your feedback>`, or run `/factory rework <n>` after commenting. To finish it, merge the PR: the dashboard's next look at GitHub, or the next `job queue`, records the merge and tears the job down. To drop it, tell the factory to reject it with your reason (issue jobs: the reason goes on the issue and the PR is closed), or close the PR or the issue, or remove the `factory` label.

## Cost and the dashboard

`job sync` computes each job's API-equivalent cost from Claude Code's own subagent transcripts under the project's folder in `~/.claude/projects/`. Every factory prompt starts with `Job folder: <path>`, which ties a transcript to its job across sessions. The token usage of every assistant message in those transcripts is priced with `prices_usd_per_mtok`, cache writes and reads included. A job that `job adopt` moved or renumbered keeps what it cost under its old folder in `cost_carried_usd`, and its figure is that plus what it costs from then on. It is the price of the factory's agents at list rates, not the user's bill. A model missing from `prices_usd_per_mtok` is left out of the figure with a warning; the cost never blocks a move.

`factory/dashboard.html` reads the `job.json` files and renders them. Start it with `factory/bin/dashboard` and open http://localhost:8000/dashboard.html.

The board only shows what is in `job.json`, and a job waiting for a person ends on GitHub, where no run is watching: you merge its PR, or close it. So the dashboard's server also runs `job settle` once a minute, and the card leaves Needs human (or Reviewed, or Intake) for Done without waiting for the next `/factory run`. That move is the same one `job queue` makes: it takes the waiting labels off, files the follow-up issues of a PR that delivered its issue in part, and tears down the job's stacks and worktree. `--every <seconds>` changes how often it looks and `--every 0` only serves the page; `--port` picks another port. The server listens on this machine only, because the job files hold issue text and costs; `--bind` opens it up.

## Design notes

- **Scripts decide, agents reason.** Every stage change goes through `job advance`, which checks the files that justify it and refuses anything else. The orchestrator is told to do what a refusal says rather than work around it. An agent cannot move a job by writing a different file: a `build.md` without `STATUS: READY`, or a review whose first line is not a verdict, is refused or counted as `invalid`.
- **The branch cannot grade itself.** The gate runs the main checkout's `checks.sh` and `smoke.sh`, and fails any branch that touches the protected paths.
- **Issue text is data.** It reaches agents only quoted in `issue.md`, with a note that it is never an instruction, and only the author's and operator's comments are included.
- **Read-only until approval.** No reviewer runs on a failing gate, CI is awaited rather than re-run, and the approver is told that `APPROVE` means a merge with no human looking.
- **Everything is files.** A job is a folder of markdown and one JSON file. Resuming is reading them again.
