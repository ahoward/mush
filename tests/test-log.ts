import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { admitEpisodeWithDecision, appendEpisode, composeMemory } from "../extensions/memory.ts";
import {
	clearLiveDecisionCache,
	discoverRubrics,
	evaluateDecision,
	getRecordedDecision,
	persistDecision,
} from "../extensions/rubrics.ts";
import { getPendingEpisodes, readLayerLog } from "../lib/log.ts";
import { resolveRoots } from "../lib/roots.ts";

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mush-log-test-"));
try {
	const memRoot = path.join(tmpBase, "mush-memory");
	const codeRepo = path.join(tmpBase, "log-app");
	fs.mkdirSync(codeRepo, { recursive: true });
	execFileSync("git", ["init", "-q"], { cwd: codeRepo });

	// 1. Seed a legacy episodes.jsonl entry to prove zero-migration compatibility
	const roots = resolveRoots(codeRepo, { memRoot });
	fs.mkdirSync(roots.global.dir, { recursive: true });
	fs.writeFileSync(
		path.join(roots.global.dir, "episodes.jsonl"),
		JSON.stringify({
			id: "ep_legacy01",
			ts: "2026-12-01T00:00:00Z",
			origin: "global",
			kind: "receipt",
			summary: "legacy episode from pre-consolidation",
			evidence: "legacy",
			admitted: false,
		}) + "\n",
	);

	// 2. Append a new episode into unified log.jsonl
	const { episode, filePath } = appendEpisode(
		codeRepo,
		{ kind: "receipt", summary: "unified log.jsonl works", evidence: "test-log.ts" },
		memRoot,
	);
	assert.ok(filePath.endsWith("log.jsonl"), `expected log.jsonl, got ${filePath}`);

	const pendingBefore = getPendingEpisodes([roots.global.dir, roots.project.dir]);
	assert.equal(pendingBefore.length, 2, "should see both legacy and new episodes");

	// 3. Evaluate admit-memory, persist decision to disk, then WIPE RAM (simulate /reload!)
	const admitRubric = discoverRubrics(process.cwd()).get("admit-memory")!;
	const dec = evaluateDecision(
		admitRubric,
		"admit",
		{ verified: "yes", reusable: "yes", duplicate: "no", plane: "body" },
		{ verified: "test", reusable: "test", duplicate: "no", plane: "receipt" },
	);
	persistDecision(dec, { cwd: codeRepo, memRoot, scope: "global", commit: true });

	// Simulate /reload wiping in-memory Map
	clearLiveDecisionCache();

	// Disk-backed lookup MUST recover the decisionId
	const hydrated = getRecordedDecision(dec.decisionId, { cwd: codeRepo, memRoot });
	assert.equal(hydrated?.result, "admit_body", "decisionId must survive /reload via log.jsonl");

	// Admit BOTH the new episode AND the legacy episode using append-only ep_status
	const r1 = admitEpisodeWithDecision(
		codeRepo,
		{ episodeId: episode.id, decisionId: dec.decisionId, entry: "Unified log.jsonl verified." },
		memRoot,
	);
	assert.equal(r1.action, "admit_body");

	const r2 = admitEpisodeWithDecision(
		codeRepo,
		{ episodeId: "ep_legacy01", decisionId: dec.decisionId, entry: "Legacy episode promoted cleanly.", scope: "global" },
		memRoot,
	);
	assert.equal(r2.action, "admit_body");

	// Both should now be resolved without rewriting legacy episodes.jsonl
	const mAfter = composeMemory(codeRepo, memRoot);
	assert.equal(mAfter.pendingEpisodes.length, 0);
	assert.ok(mAfter.planes.body.text.includes("Unified log.jsonl verified."));
	assert.ok(mAfter.planes.body.text.includes("Legacy episode promoted cleanly."));

	// Verify log.jsonl contains ep + ep_status records
	const projRecs = readLayerLog(roots.project.dir);
	assert.ok(projRecs.some((r) => r.kind === "ep" && r.id === episode.id));
	assert.ok(projRecs.some((r) => r.kind === "ep_status" && r.episodeId === episode.id && r.status === "admitted"));

	console.log("log tests: PASS (unified log.jsonl, /reload-surviving decisionId, append-only ep_status, legacy compat)");
} finally {
	fs.rmSync(tmpBase, { recursive: true, force: true });
}
