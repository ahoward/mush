import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type FlyMission, transitionFly } from "../extensions/fly.ts";
import { checkRubric, discoverRubrics, evaluateDecision } from "../extensions/rubrics.ts";
import { createFlightRecorder } from "../lib/flight-log.ts";

// 1. fly-default rubric checks GREEN
const flyDefault = discoverRubrics(process.cwd()).get("fly-default");
assert.ok(flyDefault, "missing rubrics/fly-default.md");
assert.equal(checkRubric(flyDefault).level, "green");

const baseMission = (): FlyMission => ({
	rubric: "fly-default",
	goal: "test mission",
	checkpoint: "abc1234",
	step: 1,
	softSteps: 2,
	hardSteps: 3,
	fails: 0,
	hardFails: 2,
	status: "flying",
	decisionCursor: 0,
});

// 2. continue -> advances step and requests continuation
const decContinue = evaluateDecision(
	flyDefault,
	"next",
	{ danger: "no", fork_hit: "no", goal_met: "no", verified: "no" },
	{ danger: "safe local edit", fork_hit: "clear path", goal_met: "step 1 only", verified: "not yet" },
);
const o1 = transitionFly(baseMission(), decContinue, 1);
assert.equal(o1.shouldContinue, true);
assert.equal(o1.mission.step, 2);
assert.equal(o1.mission.status, "flying");
assert.ok(o1.prompt?.includes("YELLOW"));

// 3. RED step exhaustion bails cleanly
const o2 = transitionFly({ ...o1.mission, step: 3 }, decContinue, 2);
assert.equal(o2.shouldContinue, false);
assert.equal(o2.mission.status, "bailed");
assert.ok(o2.notice?.text.includes("git reset --hard abc1234"));

// 4. ask_human pauses autopilot (does not continue)
const decFork = evaluateDecision(
	flyDefault,
	"next",
	{ danger: "no", fork_hit: "yes", goal_met: "no", verified: "no" },
	{ danger: "safe", fork_hit: "two valid storage options", goal_met: "no", verified: "no" },
);
const oFork = transitionFly(baseMission(), decFork, 3);
assert.equal(oFork.shouldContinue, false);
assert.equal(oFork.mission.status, "paused_fork");

// 5. complete finishes cleanly
const decDone = evaluateDecision(
	flyDefault,
	"next",
	{ danger: "no", fork_hit: "no", goal_met: "yes", verified: "yes" },
	{ danger: "safe", fork_hit: "no", goal_met: "all deliverables written", verified: "npm test exited 0" },
);
const oDone = transitionFly(baseMission(), decDone, 4);
assert.equal(oDone.shouldContinue, false);
assert.equal(oDone.mission.status, "complete");

// 6. bail stops immediately
const decBail = evaluateDecision(
	flyDefault,
	"next",
	{ danger: "yes", fork_hit: "no", goal_met: "no", verified: "no" },
	{ danger: "would drop prod table", fork_hit: "no", goal_met: "no", verified: "no" },
);
const oBail = transitionFly(baseMission(), decBail, 5);
assert.equal(oBail.shouldContinue, false);
assert.equal(oBail.mission.status, "bailed");

// 7. Missing eval_decision bounces once, then bails on hardFails
const oMiss1 = transitionFly(baseMission(), undefined, 5);
assert.equal(oMiss1.shouldContinue, true);
assert.equal(oMiss1.mission.fails, 1);
const oMiss2 = transitionFly(oMiss1.mission, undefined, 5);
assert.equal(oMiss2.shouldContinue, false);
assert.equal(oMiss2.mission.status, "bailed");

// 8. Flight recorder writes human + machine artifacts under ./tmp/fly/ without dirtying git
const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "mush-flylog-test-"));
try {
	execFileSync("git", ["init", "-q"], { cwd: tmpRepo });
	const rec = createFlightRecorder(tmpRepo, {
		rubricName: "fly-default",
		rubricRaw: flyDefault.raw,
		goal: "test black-box flight recorder",
		checkpoint: "abc1234",
		softSteps: 6,
		hardSteps: 10,
	});
	rec.recordEvent("tool_call", { step: 1, tool: "bash", args: '{"command":"npm test"}' });
	const { mdPath, jsonPath } = rec.recordStep({
		step: 1,
		ts: new Date().toISOString(),
		wallMs: 1234,
		gitHeadBefore: "abc1234",
		gitHeadAfter: "def5678",
		diffStat: "1 file changed, 10 insertions(+)",
		tools: [{ ts: new Date().toISOString(), tool: "bash", argsPreview: '{"command":"npm test"}', wallMs: 420 }],
		decision: decDone,
		action: "complete",
		summary: "tl;dr; all green",
	});
	rec.finalize("complete", "done", "1 file changed, 10 insertions(+)");

	assert.ok(fs.existsSync(path.join(tmpRepo, "tmp/mush/fly/latest/flight.md")));
	assert.ok(fs.existsSync(path.join(tmpRepo, "tmp/mush/fly/latest/rubric.md")));
	assert.ok(fs.existsSync(path.join(tmpRepo, "tmp/mush/fly/latest/events.jsonl")));
	assert.ok(fs.existsSync(mdPath));
	assert.ok(fs.existsSync(jsonPath));

	const stepJson = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
	assert.equal(stepJson.decision.decisionId, decDone.decisionId);
	const flightMd = fs.readFileSync(rec.flightMdPath, "utf8");
	assert.ok(flightMd.includes("COMPLETE") && flightMd.includes(decDone.decisionId));

	// Must not dirty git working tree thanks to ./tmp/mush/.gitignore
	const gitStatus = execFileSync("git", ["status", "--porcelain"], { cwd: tmpRepo }).toString().trim();
	assert.equal(gitStatus, "", "./tmp/mush/ must be self-ignored by git");
} finally {
	fs.rmSync(tmpRepo, { recursive: true, force: true });
}

console.log("fly tests: PASS (continue, yellow/red exhaustion, ask_human, complete, bail, missing-eval gate, flight recorder)");
