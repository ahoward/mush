/**
 * flight-log — Human- and machine-readable black-box Flight Recorder for /fly
 *
 * Writes to <cwd>/tmp/mush/fly/<run-id>/ (with <cwd>/tmp/mush/.gitignore = "*" so code repos stay spotless):
 *   - flight.md       live human-readable flight report (updated after every step)
 *   - events.jsonl    live machine-readable event stream (tail -f | jq)
 *   - rubric.md       exact snapshot of the governing rubric
 *   - steps/NN.md     per-step human forensic dossier
 *   - steps/NN.json   per-step structured telemetry
 *   - ../latest       symlink to most recent run dir
 */

import fs from "node:fs";
import path from "node:path";
import type { EvalResult } from "../extensions/rubrics.ts";

export interface ToolTrace {
	ts: string;
	tool: string;
	argsPreview: string;
	isError?: boolean;
	wallMs?: number;
}

export interface StepRecord {
	step: number;
	ts: string;
	wallMs: number;
	gitHeadBefore: string;
	gitHeadAfter: string;
	diffStat: string;
	tools: ToolTrace[];
	decision?: EvalResult;
	action: string;
	summary: string;
}

export interface FlightRecorder {
	runId: string;
	runDir: string;
	eventsPath: string;
	flightMdPath: string;
	recordEvent: (type: string, payload: Record<string, unknown>) => void;
	recordStep: (step: StepRecord) => { mdPath: string; jsonPath: string };
	finalize: (status: "complete" | "bailed", detail?: string, finalDiffStat?: string) => void;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function makeRunId(rubricName: string): string {
	const d = new Date();
	const stamp = [
		d.getUTCFullYear(),
		pad2(d.getUTCMonth() + 1),
		pad2(d.getUTCDate()),
		"-",
		pad2(d.getUTCHours()),
		pad2(d.getUTCMinutes()),
		pad2(d.getUTCSeconds()),
	].join("");
	const slug = rubricName.replace(/[^a-z0-9_-]+/gi, "-").toLowerCase();
	return `${stamp}-${slug}`;
}

export function previewArgs(input: unknown): string {
	try {
		const raw = JSON.stringify(input ?? {});
		return raw.length > 160 ? raw.slice(0, 157) + "..." : raw;
	} catch {
		return "";
	}
}

export function createFlightRecorder(
	cwd: string,
	init: {
		rubricName: string;
		rubricRaw: string;
		goal: string;
		checkpoint: string;
		softSteps: number;
		hardSteps: number;
	},
): FlightRecorder {
	const mushTmpDir = path.join(cwd, "tmp", "mush");
	const baseDir = path.join(mushTmpDir, "fly");
	const runId = makeRunId(init.rubricName);
	const runDir = path.join(baseDir, runId);
	const stepsDir = path.join(runDir, "steps");
	fs.mkdirSync(stepsDir, { recursive: true });

	// Self-ignore so ./tmp/mush/ never dirties git status in any repo
	const giPath = path.join(mushTmpDir, ".gitignore");
	if (!fs.existsSync(giPath)) {
		fs.writeFileSync(giPath, "*\n", "utf8");
	}

	// Update ./tmp/mush/fly/latest symlink
	const latestLink = path.join(baseDir, "latest");
	try {
		fs.rmSync(latestLink, { force: true });
		fs.symlinkSync(runId, latestLink);
	} catch {
		// Symlink best-effort
	}

	// Snapshot exact rubric used for reproducibility
	fs.writeFileSync(path.join(runDir, "rubric.md"), init.rubricRaw.trimEnd() + "\n", "utf8");

	const eventsPath = path.join(runDir, "events.jsonl");
	const flightMdPath = path.join(runDir, "flight.md");
	const startedAt = Date.now();
	const steps: StepRecord[] = [];
	let currentStatus: "flying" | "paused_fork" | "complete" | "bailed" = "flying";
	let finalNote = "";
	let finalDiff = "";

	const recordEvent = (type: string, payload: Record<string, unknown>) => {
		const line = JSON.stringify({ ts: new Date().toISOString(), type, ...payload });
		fs.appendFileSync(eventsPath, line + "\n", "utf8");
	};

	const renderFlightMd = () => {
		const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
		const rows =
			steps.length === 0
				? "| — | — | — | — | — | starting |"
				: steps
						.map((s) => {
							const dec = s.decision ? `${s.decision.decisionId} (r${s.decision.matchedRows.join(",")})` : "none";
							const head =
								s.gitHeadBefore === s.gitHeadAfter ? s.gitHeadAfter : `${s.gitHeadBefore}→${s.gitHeadAfter}`;
							const sum = s.summary.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").slice(0, 120);
							return `| ${pad2(s.step)} | ${s.action} | ${dec} | ${s.tools.length} | ${head} | ${sum} |`;
						})
						.join("\n");

		const lines = [
			`# Flight Report — \`${init.rubricName}\``,
			"",
			`- **Run ID:** \`${runId}\``,
			`- **Status:** \`${currentStatus.toUpperCase()}\`${finalNote ? ` — ${finalNote}` : ""}`,
			`- **Goal:** ${init.goal}`,
			`- **Checkpoint:** \`${init.checkpoint}\` (rollback: \`git reset --hard ${init.checkpoint}\`)`,
			`- **Step budget:** ${steps.length}/${init.hardSteps} (soft warn: ${init.softSteps}) · **Elapsed:** ${elapsedSec}s`,
			`- **Artifacts:** \`rubric.md\` · \`events.jsonl\` · \`steps/NN.md\` · \`steps/NN.json\``,
			"",
			"## Steps",
			"",
			"| step | action | decision | tools | head | tl;dr; |",
			"| --- | --- | --- | --- | --- | --- |",
			rows,
		];

		if (finalDiff.trim()) {
			lines.push("", "## Diff Stat Since Checkpoint", "", "```text", finalDiff.trim(), "```");
		}
		lines.push("");
		fs.writeFileSync(flightMdPath, lines.join("\n"), "utf8");
	};

	const recordStep = (s: StepRecord) => {
		steps.push(s);
		if (s.action === "ask_human" || s.action === "fork" || s.action === "pause") {
			currentStatus = "paused_fork";
		} else if (s.action === "complete" || s.action === "done") {
			currentStatus = "complete";
		} else if (s.action === "bail" || s.action === "abort" || s.action === "stop") {
			currentStatus = "bailed";
		} else {
			currentStatus = "flying";
		}

		const stem = pad2(s.step);
		const jsonPath = path.join(stepsDir, `${stem}.json`);
		const mdPath = path.join(stepsDir, `${stem}.md`);

		fs.writeFileSync(jsonPath, JSON.stringify(s, null, 2) + "\n", "utf8");

		const toolLines =
			s.tools.length === 0
				? "- (none)"
				: s.tools
						.map((t) => `- \`${t.tool}\`${t.isError ? " **[ERR]**" : ""}${t.wallMs ? ` (${t.wallMs}ms)` : ""}: \`${t.argsPreview}\``)
						.join("\n");

		const decLines = s.decision
			? [
					`- **Decision ID:** \`${s.decision.decisionId}\``,
					`- **Table:** \`${s.decision.rubric}::${s.decision.decision}\` → \`${s.decision.outputCol} = ${JSON.stringify(s.decision.result)}\` (row ${s.decision.matchedRows.join(",")})`,
					...Object.entries(s.decision.facts).map(([k, v]) => `  - \`${k}=${v}\` — ${s.decision!.evidence[k]}`),
				].join("\n")
			: "- (no `rub_eval` recorded on this step)";

		const md = [
			`# Step ${stem} — \`${s.action}\``,
			"",
			`- **Time:** ${s.ts} (${(s.wallMs / 1000).toFixed(1)}s)`,
			`- **Git HEAD:** \`${s.gitHeadBefore}\` → \`${s.gitHeadAfter}\``,
			"",
			"## Summary",
			"",
			s.summary || "(no summary)",
			"",
			"## Decision",
			"",
			decLines,
			"",
			`## Tool Calls (${s.tools.length})`,
			"",
			toolLines,
			...(s.diffStat.trim() ? ["", "## Git Diff Stat", "", "```text", s.diffStat.trim(), "```"] : []),
			"",
		].join("\n");

		fs.writeFileSync(mdPath, md, "utf8");
		recordEvent("step_recorded", {
			step: s.step,
			action: s.action,
			decisionId: s.decision?.decisionId,
			tools: s.tools.length,
			wallMs: s.wallMs,
			gitHeadBefore: s.gitHeadBefore,
			gitHeadAfter: s.gitHeadAfter,
		});
		renderFlightMd();
		return { mdPath, jsonPath };
	};

	const finalize = (status: "complete" | "bailed", detail?: string, finalDiffStat?: string) => {
		currentStatus = status;
		if (detail) finalNote = detail;
		if (finalDiffStat) finalDiff = finalDiffStat;
		recordEvent(status, { detail, elapsedMs: Date.now() - startedAt, steps: steps.length });
		renderFlightMd();
	};

	recordEvent("start", {
		runId,
		rubric: init.rubricName,
		goal: init.goal,
		checkpoint: init.checkpoint,
		softSteps: init.softSteps,
		hardSteps: init.hardSteps,
	});
	renderFlightMd();

	return { runId, runDir, eventsPath, flightMdPath, recordEvent, recordStep, finalize };
}
