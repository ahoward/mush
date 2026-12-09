import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runMechanicalVitals } from "../extensions/evolve.ts";
import { checkRubric, parseRubric } from "../extensions/rubrics.ts";
import { createDualCheckpoint, touchedGateFiles } from "../lib/checkpoint.ts";

// 1. rubrics/evolve.md checks GREEN
const evolveRaw = fs.readFileSync(path.resolve("rubrics/evolve.md"), "utf8");
assert.equal(checkRubric(parseRubric(evolveRaw, "rubrics/evolve.md")).level, "green");

// 2. Dual-repo clean-tree checkpoint + frozen-judge test in isolated temp repos
const realMemDir = path.join(os.homedir(), "gh/ahoward/mush-memory");
const hasRealMemGit = fs.existsSync(path.join(realMemDir, ".git"));
const realMemHeadBefore = hasRealMemGit
	? execFileSync("git", ["rev-parse", "HEAD"], { cwd: realMemDir }).toString("utf8").trim()
	: null;
const realMemStatusBefore = hasRealMemGit
	? execFileSync("git", ["status", "--porcelain"], { cwd: realMemDir }).toString("utf8")
	: null;

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mush-evolve-test-"));
try {
	const memRoot = path.join(tmpBase, "mush-memory");
	const codeRepo = path.join(tmpBase, "mush-sim");
	fs.mkdirSync(path.join(codeRepo, "rubrics"), { recursive: true });
	fs.mkdirSync(path.join(codeRepo, "extensions"), { recursive: true });
	fs.writeFileSync(path.join(codeRepo, "rubrics/evolve.md"), evolveRaw);
	fs.writeFileSync(path.join(codeRepo, "extensions/demo.ts"), "export const x = 1;\nexport const y = 2;\n");

	execFileSync("git", ["init", "-q"], { cwd: codeRepo });
	execFileSync("git", ["config", "user.name", "mush-test"], { cwd: codeRepo });
	execFileSync("git", ["config", "user.email", "test@local"], { cwd: codeRepo });
	execFileSync("git", ["add", "."], { cwd: codeRepo });
	execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: codeRepo });

	// Dirty tree must be refused
	fs.writeFileSync(path.join(codeRepo, "extensions/demo.ts"), "export const x = 99;\n");
	assert.throws(() => createDualCheckpoint(codeRepo, { memRoot, requireClean: true }), /uncommitted/);

	// Restore clean tree -> dual checkpoint tags BOTH code & memory repos
	execFileSync("git", ["checkout", "--", "extensions/demo.ts"], { cwd: codeRepo });
	const cp = createDualCheckpoint(codeRepo, { memRoot, requireClean: true });
	assert.ok(cp.tag.startsWith("pre-evolve-"));

	// Without critics -> block
	const rBlock = runMechanicalVitals(codeRepo, {
		checkpoint: cp,
		highDefectsClear: "yes",
		highDefectsEvidence: "none",
		runTests: false,
		memRoot,
	});
	assert.equal(rBlock.frozenJudgeUsed, true);
	assert.equal(rBlock.decision.result, "block");

	// With both critics ok + net simpler (deleted 1 line) -> ship!
	fs.writeFileSync(path.join(codeRepo, "extensions/demo.ts"), "export const x = 1;\n");
	const mockCritic = {
		packetHash: "abc123",
		packetPath: "/tmp/p.md",
		bothOk: true,
		grok: { model: "grok" as const, exitCode: 0, wallMs: 100, outPath: "/tmp/g.md", bytes: 50, sha256: "111", text: "ok" },
		claude: { model: "claude" as const, exitCode: 0, wallMs: 100, outPath: "/tmp/c.md", bytes: 50, sha256: "222", text: "ok" },
	};
	const rShip = runMechanicalVitals(codeRepo, {
		checkpoint: cp,
		lastCritic: mockCritic,
		highDefectsClear: "yes",
		highDefectsEvidence: "0 high defects from grok+claude",
		runTests: false,
		memRoot,
	});
	assert.equal(rShip.netSimpler, true);
	assert.equal(rShip.decision.result, "ship");

	// Anti-self-corruption: weakening rubrics/evolve.md in working tree STILL uses frozen tag AND routes to operator_approval!
	fs.writeFileSync(
		path.join(codeRepo, "rubrics/evolve.md"),
		"# evolve\n## Facts\n| fact | values | question |\n|---|---|---|\n| a | yes, no | q |\n## Decision: ship\n| a | → action |\n|---|---|\n| - | ship |\n",
	);
	assert.deepEqual(touchedGateFiles(codeRepo, cp.tag), ["rubrics/evolve.md"]);
	const rFrozen = runMechanicalVitals(codeRepo, {
		checkpoint: cp,
		lastCritic: mockCritic,
		highDefectsClear: "yes",
		highDefectsEvidence: "clean",
		runTests: false,
		memRoot,
	});
	assert.equal(rFrozen.frozenJudgeUsed, true, "must evaluate frozen pre-evolve rubric, not weakened live file");
	assert.equal(rFrozen.decision.result, "operator_approval", "touching gate files must route to operator_approval");

	// Verify real ~/gh/ahoward/mush-memory was NEVER mutated (neither HEAD nor working tree)!
	if (realMemHeadBefore) {
		const realMemHeadAfter = execFileSync("git", ["rev-parse", "HEAD"], { cwd: realMemDir }).toString("utf8").trim();
		const realMemStatusAfter = execFileSync("git", ["status", "--porcelain"], { cwd: realMemDir }).toString("utf8");
		assert.equal(realMemHeadAfter, realMemHeadBefore, "test-evolve must never commit to real ~/gh/ahoward/mush-memory");
		assert.equal(realMemStatusAfter, realMemStatusBefore, "test-evolve must never dirty real ~/gh/ahoward/mush-memory");
	}

	console.log("evolve tests: PASS (dual-repo checkpoint, dirty refuse, frozen judge, gate-touch approval, ship, real-mem untouched)");
} finally {
	fs.rmSync(tmpBase, { recursive: true, force: true });
}
