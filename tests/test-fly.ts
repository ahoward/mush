import assert from "node:assert/strict";
import { type FlyMission, transitionFly } from "../extensions/fly.ts";
import { checkRubric, discoverRubrics, evaluateDecision } from "../extensions/rubrics.ts";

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

console.log("fly tests: PASS (continue, yellow/red exhaustion, ask_human, complete, bail, missing-eval gate)");
