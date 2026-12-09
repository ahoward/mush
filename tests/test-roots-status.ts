import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverRubrics, writeValidatedRubric } from "../extensions/rubrics.ts";
import { resolveRoots } from "../lib/roots.ts";
import { healthOf, healthToNotifyLevel, worstHealth } from "../lib/status.ts";

// 1. lib/status.ts
assert.equal(healthOf(5, { yellow: 10, red: 20 }), "green");
assert.equal(healthOf(10, { yellow: 10, red: 20 }), "yellow");
assert.equal(healthOf(20, { yellow: 10, red: 20 }), "red");
assert.equal(worstHealth(["green", "yellow", "green"]), "yellow");
assert.equal(worstHealth(["green", "red", "yellow"]), "red");
assert.equal(worstHealth(["none"]), "none");
assert.equal(healthToNotifyLevel("red"), "error");
assert.equal(healthToNotifyLevel("yellow"), "warning");
assert.equal(healthToNotifyLevel("green"), "info");

// 2. lib/roots.ts + project rubrics stay out of code repos
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mush-roots-test-"));
try {
	const memRoot = path.join(tmpBase, "mush-memory");
	const codeRepo = path.join(tmpBase, "clean-app");
	fs.mkdirSync(codeRepo, { recursive: true });
	execFileSync("git", ["init", "-q"], { cwd: codeRepo });

	const roots = resolveRoots(codeRepo, { memRoot });
	assert.equal(roots.memoryLayers.length, 2);
	assert.equal(roots.project.isSibling, false);
	assert.ok(roots.rubricDirs.includes(path.join(roots.project.dir, "rubrics")));

	const rubricMd = `
# proj-check
## Facts
| fact | values | question |
| --- | --- | --- |
| ok | yes, no | ok? |

## Decision: go
hit: first
| ok | → out |
| --- | --- |
| yes | ship |
| no | hold |
`;
	const written = writeValidatedRubric("proj-check", rubricMd, "project", codeRepo, memRoot);
	assert.ok(written.filePath.startsWith(roots.project.dir), "project rubric must live inside memory repo");
	assert.ok(!fs.existsSync(path.join(codeRepo, ".mush")), "code repo must NOT get a .mush/ dir");

	const codeStatus = execFileSync("git", ["status", "--porcelain"], { cwd: codeRepo }).toString().trim();
	assert.equal(codeStatus, "", "code repo working tree must stay spotless");

	const discovered = discoverRubrics(codeRepo, roots.mushRoot, memRoot);
	assert.ok(discovered.has("proj-check"), "discoverRubrics must find project rubrics from memory repo");

	// Sibling <repo>-memory overrides central project dir cleanly (no double-counting)
	const siblingDir = path.join(tmpBase, "clean-app-memory");
	fs.mkdirSync(siblingDir, { recursive: true });
	const sibRoots = resolveRoots(codeRepo, { memRoot });
	assert.equal(sibRoots.project.dir, siblingDir);
	assert.equal(sibRoots.project.isSibling, true);
	assert.equal(sibRoots.memoryLayers.length, 2);

	console.log("roots & status tests: PASS (shared resolver, spotless code repo, sibling override)");
} finally {
	fs.rmSync(tmpBase, { recursive: true, force: true });
}
