# codex-fullreview: session-file evidence shapes and counting snippet

Mandatory read from `../SKILL.md` Step 4. The session file is `rollout-*-<id>.jsonl`, where `<id>` is the runner's `result.json` `threadId` (the same file as `evidence.rollout`). The runner writes no `run.log`; the snippet passes the `result.json` path as an argument because Git Bash converts `/c/...` paths only in arguments.

In it:

- **Skill load**: set `MANAGER_SKILL` to the absolute path recorded in the manifest. The snippet identifies matching call IDs and whether results are present. Confirm the paired result returned that exact file's contents.
- **Spawn calls**: records with `"type":"response_item"` whose payload has `"type":"function_call"` and `"name":"spawn_agent"` (namespace `collaboration`); the `arguments` string holds `fork_turns`, `model`, and `reasoning_effort`. A call can fail, so calls are not sub-reviewers. Arguments that do not parse as JSON leave that call's settings unverified; the snippet reports them instead of crashing.
- **Spawned children**: other session files whose `session_meta` source carries `"thread_spawn":{"parent_thread_id":"<id>"`. Match that exact prefix: a bare `"parent_thread_id"` match also counts `guardian` sessions (`"subagent":{"other":"guardian"}`), which are not reviewers.
- **Completed reviewers**: corroborate the child's terminal assistant report with that report in the Manager's delivery records or a successful wait result. A spawn or status-only notification is insufficient. When either side is unavailable, report completion as unverified.

This format was confirmed on codex-cli 0.156.0: spawn calls and spawned children matched the shapes above, and the skill load appeared as a `custom_tool_call` exec read, with no injected block. Recheck it when the CLI version changes.

```bash
SID=$(node -p "require(process.argv[1]).threadId" "$RUN/codex/result.json")
node -e '
const fs = require("fs"), path = require("path");
const [sid, root, rawMarker, managerSkill] = process.argv.slice(1);
if (!managerSkill) throw new Error("Pass the absolute Manager skill path from the manifest");
const marker = (rawMarker ?? "").trim();
const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/^rollout-.*\.jsonl$/.test(e.name)) files.push(p); } };
walk(root);
const own = files.find(f => f.endsWith(`-${sid}.jsonl`));
if (!own) { console.log("session file missing: spawn count and skill load unverified"); process.exit(2); }
const recs = fs.readFileSync(own, "utf8").split("\n").flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
const parse = s => { try { return JSON.parse(s); } catch { return null; } };
const calls = recs.filter(j => j.payload?.type === "function_call" && j.payload.name === "spawn_agent").map(j => parse(j.payload.arguments));
const toolText = j => j.payload?.type === "custom_tool_call" && j.payload.name === "exec" ? String(j.payload.input ?? "") : j.payload?.type === "function_call" ? String(j.payload.arguments ?? "") : "";
const normalize = value => value.replace(/[\\/]+/g, "/");
const chosenPath = normalize(managerSkill);
const skillReads = recs.filter(j => normalize(toolText(j)).includes(chosenPath)).map(j => j.payload);
const outputs = new Map(recs.filter(j => ["function_call_output", "custom_tool_call_output"].includes(j.payload?.type)).map(j => [j.payload.call_id, j.payload]));
const injected = recs.filter(j => j.payload?.type === "message" && j.payload.role === "user" && JSON.stringify(j.payload.content).includes("<name>impartial-review</name>")).length;
const stamp = path.basename(own).slice(8, 27);
const firstLine = f => { const fd = fs.openSync(f, "r"), b = Buffer.alloc(65536), parts = []; try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) { const i = b.subarray(0, n).indexOf(10); parts.push(Buffer.from(b.subarray(0, i < 0 ? n : i))); if (i >= 0) break; } } finally { fs.closeSync(fd); } return Buffer.concat(parts).toString("utf8"); };
const children = files.filter(f => f !== own && path.basename(f).slice(8, 27) >= stamp && firstLine(f).includes(`"thread_spawn":{"parent_thread_id":"${sid}"`));
const briefed = marker ? children.filter(f => fs.readFileSync(f, "utf8").includes(marker)).length : null;
console.log({ session: own, spawnCalls: calls.length, malformedSpawnArgs: calls.filter(a => !a).length, spawnedChildren: children.length, failedSpawns: calls.length - children.length, briefedChildren: briefed, skillReads: skillReads.length, skillInjected: injected });
for (const a of calls) console.log(a ? [a.task_name, a.fork_turns, a.model, a.reasoning_effort].join(" ") : "malformed spawn arguments: settings unverified");
for (const call of skillReads) console.log("skill read candidate:", call.call_id, outputs.has(call.call_id) ? "paired result" : "result missing");
' "$SID" "${CODEX_HOME:-$HOME/.codex}/sessions" "$(head -n 1 "$RUN/brief.md" 2>/dev/null)" "$MANAGER_SKILL"
```
