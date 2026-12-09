import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	admitEpisodeWithDecision,
	appendEpisode,
	appendPlaneDirect,
	buildMemoryPromptSection,
	composeMemory,
	LIMITS,
	resolveMemoryLayers,
} from "../extensions/memory.ts";
import { discoverRubrics, evaluateDecision } from "../extensions/rubrics.ts";

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mush-memory-test-"));
try {
	const memRoot = path.join(tmpBase, "mush-memory");
	const projDir = path.join(tmpBase, "demo-app");
	fs.mkdirSync(projDir, { recursive: true });
	execFileSync("git", ["init", "-q"], { cwd: projDir });

	// 1. Append global + project memory -> auto-commits inside memRoot, code repo stays clean!
	appendPlaneDirect(projDir, "spirit", "never trust inherited $HOME in subshells", {
		scope: "global",
		memRoot,
	});
	appendPlaneDirect(projDir, "mind", "locked: use SQLite for Phase 3 derived index", {
		scope: "project",
		memRoot,
	});

	// Code repo working tree must stay 100% clean
	const codeStatus = execFileSync("git", ["status", "--porcelain"], { cwd: projDir }).toString().trim();
	assert.equal(codeStatus, "", "code repo should never be dirtied by memory writes");

	// Memory git repo must have real commits
	const memLog = execFileSync("git", ["log", "--oneline"], { cwd: memRoot }).toString().trim().split("\n");
	assert.ok(memLog.length >= 3, `expected >=3 commits in memory repo, got ${memLog.length}`);

	// 2. Organic plane/*.md directory merge
	const extraSpiritDir = path.join(memRoot, "global", "spirit");
	fs.mkdirSync(extraSpiritDir, { recursive: true });
	fs.writeFileSync(path.join(extraSpiritDir, "01-scar.md"), "- war story: 3 weeks lost to phantom HOME\n");

	const m1 = composeMemory(projDir, memRoot);
	assert.ok(m1.planes.spirit.text.includes("never trust inherited $HOME"));
	assert.ok(m1.planes.spirit.text.includes("war story: 3 weeks lost"));
	assert.ok(m1.planes.mind.text.includes("SQLite for Phase 3"));
	assert.equal(m1.planes.spirit.health, "green");

	// 3. Cache-stability & raw byte measurement (logging episodes MUST NOT mutate prompt section!)
	const promptBeforeEp = buildMemoryPromptSection(m1);
	const rawMindFile = fs.readFileSync(path.join(memRoot, "repos", "local", "demo-app", "mind.md"), "utf8").trim();
	assert.equal(
		m1.planes.mind.bytes,
		Buffer.byteLength(rawMindFile, "utf8"),
		"plane bytes must measure raw content only, excluding <!-- layer: --> wrappers",
	);

	// Auto-logged episode + non-optional rubric gate
	const { episode } = appendEpisode(
		projDir,
		{ kind: "receipt", summary: "node runs .ts natively on v24", evidence: "node tests/test-xenv.ts -> 0" },
		memRoot,
	);
	const promptAfterEp = buildMemoryPromptSection(composeMemory(projDir, memRoot));
	assert.equal(promptAfterEp, promptBeforeEp, "<mush-memory> prompt section must stay byte-identical after log_episode");

	// Spoofed decisionId must be rejected
	assert.throws(() =>
		admitEpisodeWithDecision(
			projDir,
			{ episodeId: episode.id, decisionId: "dec_fake1234", entry: "should fail" },
			memRoot,
		),
	);

	// Real eval_decision("admit-memory", "admit", ...) succeeds and promotes to body.md
	const admitRubric = discoverRubrics(process.cwd()).get("admit-memory")!;
	const dec = evaluateDecision(
		admitRubric,
		"admit",
		{ verified: "yes", reusable: "yes", duplicate: "no", plane: "body" },
		{
			verified: "ran node v24 directly",
			reusable: "true for all tests",
			duplicate: "not in body.md",
			plane: "operational receipt",
		},
	);
	const admitted = admitEpisodeWithDecision(
		projDir,
		{ episodeId: episode.id, decisionId: dec.decisionId, entry: "Node v24 executes .ts files natively." },
		memRoot,
	);
	assert.equal(admitted.action, "admit_body");

	const m2 = composeMemory(projDir, memRoot);
	assert.ok(m2.planes.body.text.includes("Node v24 executes .ts files natively."));
	assert.equal(m2.pendingEpisodes.length, 0);

	// 4. RED hard-limit blocks automated admit_memory until compressed
	const bigSpirit = "x".repeat(LIMITS.spirit.red + 100);
	fs.writeFileSync(path.join(memRoot, "global", "spirit.md"), bigSpirit);
	const { episode: ep2 } = appendEpisode(
		projDir,
		{ kind: "scar", summary: "another scar", evidence: "test" },
		memRoot,
	);
	const decSpirit = evaluateDecision(
		admitRubric,
		"admit",
		{ verified: "yes", reusable: "yes", duplicate: "no", plane: "spirit" },
		{ verified: "yes", reusable: "yes", duplicate: "no", plane: "scar" },
	);
	assert.throws(
		() =>
			admitEpisodeWithDecision(
				projDir,
				{ episodeId: ep2.id, decisionId: decSpirit.decisionId, entry: "blocked by red cap" },
				memRoot,
			),
		/RED/,
	);

	// 5. Sibling <project>-memory repo takes precedence as project layer + write target
	const siblingDir = path.join(tmpBase, "demo-app-memory");
	fs.mkdirSync(siblingDir, { recursive: true });
	const resolvedWithSibling = resolveMemoryLayers(projDir, memRoot);
	assert.equal(resolvedWithSibling.writeTarget.dir, siblingDir);
	assert.ok(resolvedWithSibling.layers.some((l) => l.kind === "project" && l.isSibling === true));

	console.log("memory tests: PASS (git auto-commit, organic merge, rubric gate, RED cap, sibling repo)");
} finally {
	fs.rmSync(tmpBase, { recursive: true, force: true });
}
