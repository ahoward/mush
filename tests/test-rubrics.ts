import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	checkRubric,
	discoverRubrics,
	evaluateDecision,
	getRecordedDecision,
	parseRubric,
	writeValidatedRubric,
} from "../extensions/rubrics.ts";

// 1. All shipped rubrics under rubrics/ must check GREEN
const rubricsDir = path.resolve("rubrics");
const shipped = discoverRubrics(process.cwd());
assert.ok(shipped.has("admit-memory"), "missing admit-memory rubric");
assert.ok(shipped.has("finding"), "missing finding rubric");
assert.ok(shipped.has("verify"), "missing verify rubric");

for (const [name, parsed] of shipped.entries()) {
	const chk = checkRubric(parsed);
	assert.equal(chk.level, "green", `rubric ${name} not green: ${JSON.stringify(chk)}`);
	console.log(`  [GREEN] ${name} (${parsed.decisions.size} table(s))`);
}

// 2. Deterministic evaluation + live decision ledger recording
const admit = shipped.get("admit-memory")!;
const res1 = evaluateDecision(
	admit,
	"admit",
	{ verified: "yes", reusable: "yes", duplicate: "no", plane: "spirit" },
	{ verified: "observed in run", reusable: "applies across repos", duplicate: "checked spirit.md", plane: "scar/instinct" },
);
assert.equal(res1.result, "admit_spirit");
assert.deepEqual(res1.matchedRows, [6]);
assert.ok(res1.decisionId.startsWith("dec_"));
assert.equal(getRecordedDecision(res1.decisionId)?.result, "admit_spirit");

const res2 = evaluateDecision(
	admit,
	"admit",
	{ verified: "no", reusable: "yes", duplicate: "no", plane: "body" },
	{ verified: "untested guess", reusable: "maybe", duplicate: "no", plane: "body" },
);
assert.equal(res2.result, "reject");
assert.deepEqual(res2.matchedRows, [1]);

// 3. Reject invalid enum & missing evidence
assert.throws(() =>
	evaluateDecision(
		admit,
		"admit",
		{ verified: "kinda", reusable: "yes", duplicate: "no", plane: "body" },
		{ verified: "x", reusable: "x", duplicate: "x", plane: "x" },
	),
);
assert.throws(() =>
	evaluateDecision(
		admit,
		"admit",
		{ verified: "yes", reusable: "yes", duplicate: "no", plane: "body" },
		{ verified: "x", reusable: "", duplicate: "x", plane: "x" },
	),
);

// 4. Static checker catches coverage gaps (RED) and shadowed rows (YELLOW)
const gapMd = `
## Facts
| fact | values | question |
| --- | --- | --- |
| a | yes, no | q |

## Decision: d
hit: first
| a | → out |
| --- | --- |
| yes | ok |
`;
const gapChk = checkRubric(parseRubric(gapMd, "gap.md"));
assert.equal(gapChk.level, "red");
assert.ok(gapChk.errors.some((e) => e.includes("uncovered")));

const shadowMd = `
## Facts
| fact | values | question |
| --- | --- | --- |
| a | yes, no | q |

## Decision: d
hit: first
| a | → out |
| --- | --- |
| - | always |
| yes | never |
`;
const shadowChk = checkRubric(parseRubric(shadowMd, "shadow.md"));
assert.equal(shadowChk.level, "yellow");
assert.ok(shadowChk.warnings.some((w) => w.includes("unreachable")));

// 5. writeValidatedRubric accepts GREEN tmp rubrics and refuses RED ones
const tmpMem = fs.mkdtempSync(path.join(os.tmpdir(), "mush-rubric-test-"));
try {
	assert.throws(() => writeValidatedRubric("bad-tmp", gapMd, "tmp", process.cwd(), tmpMem));

	const goodTmpMd = `
# tmp-choice
## Facts
| fact | values | question |
| --- | --- | --- |
| fast | yes, no | is it fast? |

## Decision: pick
hit: first
| fast | → choice |
| --- | --- |
| yes | ship |
| no | optimize |
`;
	const created = writeValidatedRubric("tmp-choice", goodTmpMd, "tmp", process.cwd(), tmpMem);
	assert.equal(created.check.level, "green");
	assert.ok(fs.existsSync(created.filePath));
	const ev = evaluateDecision(created.parsed, "pick", { fast: "yes" }, { fast: "benchmarked 2ms" });
	assert.equal(ev.result, "ship");
} finally {
	fs.rmSync(tmpMem, { recursive: true, force: true });
}

console.log(`rubrics tests: PASS (${fs.readdirSync(rubricsDir).length} shipped rubrics verified)`);
