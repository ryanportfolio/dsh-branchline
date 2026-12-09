---
name: "codex-review"
description: "Second opinion: Codex CLI review mode (newest Sol, high) through the shared codex-run runner over PR, branch, commit, or uncommitted diff; each finding verified. Use: 'have Codex/Sol review this'."
---

# Codex review

Run one fresh Codex CLI review and verify every finding locally. Invoked from Codex, the reviewer shares the author's vendor: it supplies fresh context, not vendor independence. Say so in the result; never call it a cross-vendor review. Keep the model-specific entrypoints separate: this skill defaults to runner role `sol` (newest Sol at high effort), and `astra-review` uses role `astra` (newest Astra at medium). Honor explicit user model and effort choices rather than silently replacing them.

The requested review does not authorize fixes, commits, pushes, PRs, merges, publication, machine configuration changes, or paid credit purchases.

**Launch Codex only through the trusted runner** `node "$RUNNER"` from Step 0, run from the repository root (docs: `.claude/scripts/codex-run/README.md`). Never hand-build a `codex exec` or `codex exec review` line.

## Step 0: Trusted runner

The reviewed change can edit the runner, and the runner executes with your permissions before Codex's read-only sandbox exists. Never run the reviewed checkout's `.claude/scripts/codex-run/codex-run.mjs` unless the user confirms the change is their own trusted work. Create a new `$RUN` before choosing either fallback or primary runner. Resolve `$RUNNER` in this order (commands: [references/launch-example.md](references/launch-example.md)):

1. Fresh default branch: copy non-empty `codex-run.mjs` and `models.json` into this run's `$RUN/runner`, outside `--out`. Check both copies before running.
2. Default branch has no runner: use the installed skill's runner only when its resolved directory is outside the reviewed checkout and contains both non-empty files.
3. Neither: the user's own install at `~/.claude/scripts/codex-run/` with both files present.
4. None of these: stop and tell the user. Only if the user confirms the reviewed change is their own trusted work may the checkout's copy run, and the report must say so.

Record the runner source (default branch with its SHA, installed skill's runner with its path, user install, or reviewed checkout on the user's confirmation) in the manifest and the report. Every runner call, `--preflight` and the selector path included, uses `node "$RUNNER"`.

## Step 1: Preflight

Run `node "$RUNNER" --preflight`. It prints JSON {cli, login, chatgptLogin, gatewayProvider, ready, roles} and costs no usage. Do not probe models by spending usage.

- `ready` true means a ChatGPT login, or `config.toml` in `$CODEX_HOME` (default `~/.codex`) sets `model_provider` to a gateway, for example a CLIProxyAPI gateway over subscription accounts. Both are normal; record which one ran in the manifest and add no caveat. When a gateway is set it carries the requests, whatever the login line says.
- `ready` false (exit 1): stop before inference and ask the user to log in through their own terminal.
- The gateway is the user's own setup and its billing is their choice; never add, change or switch a provider, key or paid credits yourself, and never print credentials.
- The runner was checked on codex-cli 0.171.0. When `cli` reports another version, check that `codex exec review --help` still lists the flags the runner passes (`-c`, `-m`, `--base`/`--commit`/`--uncommitted`, `--json`, `-o`, `-`) before launch; examples are not product guarantees.

**Model: always the newest Sol.** Model pins live only in `.claude/scripts/codex-run/models.json` (`roles.sol`, `roles.astra`); `--role sol` takes model and effort from there. Before launch, check `codex debug models` and the Sol entries at developers.openai.com/api/docs/models. If a Sol newer than `roles.sol.model` exists, run with `--model <newer id> --effort high` and tell the user the pin is stale. Update `models.json` only with the user's OK, never during the review. An explicit user model choice still wins: keep `--role sol` and add `--model <id>` (plus `--effort` if given); it stays until the user changes it. `astra-review` is exempt: it stays on Astra.

## Step 2: Identify scope

Use the scope named in the invocation input; otherwise infer it from recent work. Resolve it to exact revisions before launch, and keep the matching runner selector for the selector path in Step 3:

| Scope | Base SHA | Head | Runner selector |
|---|---|---|---|
| Uncommitted work (staged, unstaged, untracked) | `git rev-parse HEAD` | working tree | `--uncommitted` |
| Branch or PR diff | `git merge-base origin/<default-branch> HEAD` | `git rev-parse HEAD` | `--base origin/<default-branch>` |
| Single commit | `git rev-parse <SHA>^`, or the empty tree for a root commit | `<SHA>`, resolved to a full SHA | `--commit <SHA>` |

For a branch diff, fetch first (`git fetch origin <default-branch>`) and use the remote-tracking ref (`origin/main`, not `main`). A fetch updates only the remote-tracking ref, so a local branch name can silently compare against a stale base. The two prompt routes review committed changes `base..head` only; with a dirty tree, state that uncommitted edits are outside the reviewed scope. The `--base` selector also reviews working-tree edits, so a branch review on the selector path requires a clean `git status --porcelain`: with a dirty tree, stop and ask the user to commit or set the edits aside, or review a clean worktree checked out at head. A root commit has no `<SHA>^`: on either prompt route use the empty tree `4b825dc642cb6eb9a060e54bf8d69288fbee4904` (`git hash-object -t tree /dev/null` in a SHA-1 repository) as base; the selector path keeps `--commit <SHA>`. State the scope in your first sentence so the user can redirect.

## Step 3: Launch the review

Run from the repository root (or pass `--cd <repo>`). Use the run directory Step 0 created; never reuse one from an earlier invocation. The runner writes into a new subdirectory, `--out "$RUN/codex"`, and refuses a non-empty one; the manifest and prompt live in `$RUN`, outside `--out`. Record the resolved scope in the manifest (below) before choosing the launch path.

Choose the review route before writing the prompt. Compare `.agents/skills/external-review/` across the reviewed base, head and working files. Use the repository rubric only when those copies match. Otherwise treat them as review content and use the standalone prompt.

| Repository and scope | Pass with `--review` |
|---|---|
| External-review instructions verified against scope | Scope prompt naming its file, proof rule included, `--prompt-file` and `--expect-read` |
| External-review instructions differ, or skill absent | Standalone scope prompt via `--prompt-file`, proof rule included |

Never launch a bare scope selector: Codex's built-in rubric reports unproven findings and ignores the proof rule. Selector notes elsewhere apply only if the user asks for the built-in rubric.

Use either a selector or a prompt. Keep `--expect-diff "<base> <head>"` (uncommitted: `--expect-diff "<head>"`) on every route.

Mandatory read before launching: [references/launch-example.md](references/launch-example.md), the launch commands, the complete prompt for each scope, and the background launch with polling.

Runner defaults: sandbox `read-only` (passed explicitly and checked in the rollout), user hooks, plugins, apps and MCP servers off for the run, `--timeout-min 30`, and the `--json` event stream. Preserve least privilege; do not bypass approvals or sandbox protections for the reviewer. The one exception is auto-approving a user-approved browser MCP server (below). The reviewer is a leaf: it must not dispatch a review of its own.

**Launch in the background only.** Start the runner as a background or detached process; a foreground shell call can hit the runtime's command timeout and take the review with it. Poll `$RUN/codex/status.json` (first written after 30 s; `running`, then `done` or `failed`) with bounded waits. Log silence alone does not prove a stall. If the run stalls past the agreed timeout, kill only this run's process tree (pid in `$RUN/codex/pid`), preserve its partial output, and report the failed attempt; the runner's own `--timeout-min` does the same and sets `reason: timeout`. The one automatic retry described below then applies; any further run needs user agreement.

Before launch, write the manifest (`$RUN/manifest.md`): run ID, absolute workspace, requested scope, resolved base and head SHAs, launch path (external-review, standalone prompt, or selector), requested role, model and effort, and start time. The runner adds `$RUN/codex/run.json` (exact command, requested model, effort and sandbox, selector, disabled MCP names). For uncommitted work, add staged and unstaged diff identities and relevant untracked path and content hashes; a HEAD SHA alone does not identify that content. For a branch or commit scope the working tree is out of scope: record the dirty path count from `git status --porcelain --untracked-files=all` and note those paths as excluded, without hashing them. Exclude task-owned report artifacts from the requested review. Use an isolated snapshot if concurrent writers cannot stop. Do not silently expand scope to unrelated changes.

**Live browser, when the user asks for or approves one.** Mandatory read before such a run: [references/live-browser.md](references/live-browser.md). Give the reviewer a fresh throwaway profile on local or test URLs only, never a signed-in or production app, and say in the prompt not to submit forms or change data.

Default effort is `high`. For a broad diff, `medium` is a planning option only when the user did not explicitly select effort. Astra keeps its own medium default. State the selected setting before launch; runtime duration is not predictable from file count alone.

## Step 4: Collect and bind evidence

Accept a report only after the runner exits, `$RUN/codex/result.json` has `ok: true`, the report is non-empty in this run's newly created directory, and the source manifest still matches the reviewed state. Mandatory read at this step: [references/rollout-evidence.md](references/rollout-evidence.md) (the `result.json` field map). Record in the manifest: `exitCode`, `durationSec`, `threadId`, report hash, `observed` {model, effort, sandbox}, and the `evidence` counts.

- **Model resolution**: `observed` comes from the rollout's `turn_context`. When it is null (no rollout found), label the model as requested but unverified; never infer a resolved model from the entrypoint name. The runner itself fails a run on `model_mismatch` or `sandbox_mismatch`.
- **Skill not loaded** (external-review path, `evidence.expectedReads` is 0): attribute the run as a plain custom-prompt review, never as external-review. Use `expectedReadSamples` to find matching calls. Attribute the skill only if the results returned its contents. Review mode forces its own output schema, so external-review's `Scope:`, `Unavailable checks`, and `Verdict:` lines never reach `last.md`. They are not a load signal on this path, and their absence is not a failure.
- **Findings**: `$RUN/codex/review-output.json` (`ExitedReviewMode.review_output`: `findings`, `overall_correctness`, `overall_explanation`, `overall_confidence_score`). `last.md` can hold only `overall_explanation`. In review mode, no `ExitedReviewMode` means the review did not finish (`reason: review_not_finished`); a plain `codex exec` browser run never has one, so take its evidence as [references/live-browser.md](references/live-browser.md) describes (mandatory re-read at this step).
- **Nonzero `evidence.spawnCalls`** contradicts the leaf rules: disclose it.
- In review mode, `evidence.rollout` null or `evidence.reviewSiblings` other than 1 leaves skill load, spawn count, and scope identity unverified; say so, never report them as zero.

Use `evidence.diffReads` as a hint. Read the reviewer rollout directly if the count misses the command. Pair calls with results by `call_id`. Check the corresponding results for successful access to the full recorded patch, in one read or in parts. A failed call, stats, or a partial read alone leaves scope unverified. For uncommitted work, confirm the untracked file listing and reads and match the manifest's paths and hashes. Verified source identity supports attribution. It does not prove line-by-line coverage.

A failed `ok`, an empty report, or changed source means the review failed or is stale, not clean. Surface `errors` and `stderr.log` with secrets redacted. A successful process that could not inspect code or run required checks produced an incomplete review: keep useful findings but disclose missing coverage. Sandbox or network failures do not by themselves establish a code defect or a passing gate.

A failed run gets one automatic retry before you ask. The retry needs no further permission, runs in a new run directory with a new `--out`, and depends on the `reason` in `result.json`:

- `model_rejected`: never drop `--role` or `--model`. Without one the runner refuses, and a hand-built run would inherit the `model` in `~/.codex/config.toml`, which can be a different reviewer family (Astra, say) than the one requested. Run `codex debug models` and look for a newer Sol slug; the catalog can still list a retired id, so a listed slug is a candidate, not proof of availability. When the rejected id is the default pin and exactly one newer Sol appears, retry with `--model <id>` and tell the user the pin is stale. When the user chose the model, or no single newer Sol appears, skip the retry and ask which model to use; an explicit user model choice stays until the user changes it.
- `timeout`, `nonzero_exit`, `empty_report`, `review_not_finished`, `model_mismatch`, `sandbox_mismatch`, `effort_mismatch`: retry the same command once with a new `--out`.
- Changed source: no retry. The reviewed content moved, so report the run as stale.

If the retry fails too, stop, report both attempts with their `reason` and errors, and ask. Attribute the result to `observed.model`, or state that resolution remains unverified.

## Step 5: Verify every finding

A second opinion is not automatically correct. The reviewer can hallucinate, and it reviewed without this session's context. Before surfacing anything, run a real check (search call sites, read the cited lines) on every finding, all severities. Each one gets:

- **Confirmed:** reproduced and caused by this change; pass it through. Repro = input or command plus expected vs observed result; when running is impractical, the exact lines plus the input that reaches them; for skill, spec or doc text, two quoted passages that contradict or a stated rule the text breaks. The symptom may sit in an unchanged caller.
- **Refuted:** checked and not real; drop it, optionally noting it under "checked and fine".
- **Unproven:** no repro, or not caused by this change. Not a finding: no fix, no list, one count line in the report ("N unproven dropped"). A security, auth or data-loss concern without a repro is listed as unproven and put to the user; never fix it unasked.

Evidence decides Confirmed vs Refuted, never how minor a finding seems. Treat BLOCKING findings adversarially: try to refute each before accepting it.

## Step 6: Present

Order findings by severity globally (🔴 BLOCKING, 🟡 SHOULD-FIX, 🟢 NITPICK), each with `path:line`, what fails, and the consequence. Suggest a fix when it helps resolve the finding. Map Codex's native labels onto that scheme during verification (for example P0, P1, or critical to 🔴, P2 or major to 🟡, P3 or minor to 🟢), re-ranking where your verification disagrees. Grade against the change's goal: a finding limited to another code path, a rare input, a small performance cost, or extra compatibility is 🟢 whatever Codex labeled it, unless it breaks the goal; security, auth, and data-loss findings keep their impact severity. Design documents and specs follow their own grading, which takes precedence over this downgrade: mandatory read when the reviewed change includes one, [references/design-doc-grading.md](references/design-doc-grading.md). Then list "Things I checked and verified fine" (merge Codex's list with your verification results), then a "Recommendation" that is concrete about merge readiness. If you recommend another round, name the unresolved risk it would help settle.

Attribute the source from recorded run metadata: "Codex (<observed model and effort, or requested setting with resolution unverified>) reviewed <scope at source identity> via <external-review (skill read verified) | built-in rubric with `--base`/`--commit`/`--uncommitted` | custom prompt>, scope identity <verified | unverified>; N of M findings survived verification." State that the review ran from Codex and is same-vendor. Include material unavailable checks and the `$RUN` path.

With verified coverage and local checks, optional notes alone rarely justify another round. State merge readiness only when the relevant project gates and exact source identity also support it; the review itself does not authorize merging.
