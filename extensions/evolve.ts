/**
 * evolve — First-class Harness Evolution & Compaction command (/evolve, #11)
 *
 * Composes existing Mush primitives (no second engine):
 * - lib/checkpoint.ts  : dual-repo clean-tree snapshot & tagging (code + memory)
 * - lib/critic.ts      : fresh parallel Grok (grok-4.6) + Claude (--no-session-persistence)
 * - lib/flight-log.ts  : black-box human/machine record under ./tmp/mush/fly/latest/
 * - rubrics/evolve.md  : frozen-judge fitness rubric evaluated on mechanical TS vitals
 *
 * Tools:
 * - evo_critics : run fresh parallel Grok + Claude critics over repo context or git diff
 * - evo_vitals  : mechanically compute all vitals + frozen-judge check and evaluate evolve::ship
 */

import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import {
	createDualCheckpoint,
	type DualCheckpoint,
	measureCodeMetrics,
	readFileAtTag,
	tagExists,
	touchedGateFiles,
} from "../lib/checkpoint.ts";
import { type CriticRunResult, runFreshCritics } from "../lib/critic.ts";
import { createFlightRecorder, type FlightRecorder } from "../lib/flight-log.ts";
import { resolveRoots } from "../lib/roots.ts";
import {
	discoverRubrics,
	evaluateDecision,
	type EvalResult,
	parseRubric,
	persistDecision,
} from "./rubrics.ts";

export interface VitalsReport {
	dualTagged: boolean;
	gateTouched: string[];
	testsPass: boolean;
	consistencyPass: boolean;
	criticsRan: boolean;
	locDelta: number;
	fileDelta: number;
	netSimpler: boolean;
	frozenJudgeUsed: boolean;
	decision: EvalResult;
}

function runNpmCheck(cwd: string, cmd: string, args: string[]): { ok: boolean; output: string } {
	try {
		const out = execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 })
			.toString("utf8")
			.trim();
		return { ok: true, output: out };
	} catch (err) {
		const e = err as { stdout?: Buffer; stderr?: Buffer; message?: string };
		const msg = [e.stdout?.toString("utf8"), e.stderr?.toString("utf8"), e.message].filter(Boolean).join("\n");
		return { ok: false, output: msg.slice(0, 1200) };
	}
}

/**
 * Mechanically evaluate all evolution vitals in TypeScript (never LLM-asserted)
 * and run the frozen-judge evolve::ship decision table.
 */
export function runMechanicalVitals(
	cwd: string,
	params: {
		checkpoint: DualCheckpoint;
		lastCritic?: CriticRunResult;
		highDefectsClear: "yes" | "no";
		highDefectsEvidence: string;
		runTests?: boolean;
		memRoot?: string;
	},
): VitalsReport {
	const { checkpoint } = params;
	const dualTagged = tagExists(checkpoint.codeRepo, checkpoint.tag) && tagExists(checkpoint.memoryRepo, checkpoint.tag);
	const gateTouched = touchedGateFiles(checkpoint.codeRepo, checkpoint.tag);
	const gateUntouched = gateTouched.length === 0;

	let testsPass = true;
	let consistencyPass = true;
	let testEvidence = "skipped (unit test mode)";
	let consEvidence = "skipped (unit test mode)";

	if (params.runTests !== false) {
		const cons = runNpmCheck(checkpoint.codeRepo, "node", ["tests/test-consistency.ts"]);
		consistencyPass = cons.ok;
		consEvidence = cons.ok ? "node tests/test-consistency.ts exit 0" : `FAILED: ${cons.output.slice(0, 200)}`;

		const full = runNpmCheck(checkpoint.codeRepo, "npm", ["test"]);
		testsPass = full.ok;
		testEvidence = full.ok ? "npm test exit 0" : `FAILED: ${full.output.slice(0, 200)}`;
	}

	const nowMetrics = measureCodeMetrics(checkpoint.codeRepo);
	const locDelta = nowMetrics.codeLoc - checkpoint.baseline.codeLoc;
	const fileDelta = nowMetrics.codeFiles - checkpoint.baseline.codeFiles;
	const netSimpler = (locDelta <= 0 || fileDelta <= 0) && consistencyPass;

	const criticsRan = Boolean(params.lastCritic?.bothOk);
	const criticEv = params.lastCritic
		? `grok=${params.lastCritic.grok.exitCode}(${params.lastCritic.grok.sha256}) claude=${params.lastCritic.claude.exitCode}(${params.lastCritic.claude.sha256}) packet=${params.lastCritic.packetHash}`
		: "no critic run recorded";

	// Freeze the judge: prefer rubrics/evolve.md read from the pre-evolve git tag!
	const frozenRaw = readFileAtTag(checkpoint.codeRepo, checkpoint.tag, "rubrics/evolve.md");
	const frozenJudgeUsed = Boolean(frozenRaw);
	const evolveRubric = frozenRaw
		? parseRubric(frozenRaw, `${checkpoint.tag}:rubrics/evolve.md`)
		: discoverRubrics(cwd, undefined, params.memRoot).get("evolve");

	if (!evolveRubric) {
		throw new Error("rubrics/evolve.md not found (neither at pre-evolve tag nor in live rubrics/)");
	}

	const facts: Record<string, string> = {
		dual_tagged: dualTagged ? "yes" : "no",
		gate_untouched: gateUntouched ? "yes" : "no",
		tests_pass: testsPass ? "yes" : "no",
		consistency_pass: consistencyPass ? "yes" : "no",
		critics_ran: criticsRan ? "yes" : "no",
		high_defects_clear: params.highDefectsClear,
		net_simpler: netSimpler ? "yes" : "no",
	};

	const evidence: Record<string, string> = {
		dual_tagged: `tag=${checkpoint.tag} code=${checkpoint.codeHead} mem=${checkpoint.memoryHead}`,
		gate_untouched: gateUntouched ? "0 protected gate files modified" : `touched: ${gateTouched.join(", ")}`,
		tests_pass: testEvidence,
		consistency_pass: consEvidence,
		critics_ran: criticEv,
		high_defects_clear: params.highDefectsEvidence,
		net_simpler: `locDelta=${locDelta >= 0 ? "+" : ""}${locDelta}, fileDelta=${fileDelta >= 0 ? "+" : ""}${fileDelta}, consistency=${consistencyPass}`,
	};

	const decision = evaluateDecision(evolveRubric, "ship", facts, evidence);
	persistDecision(decision, { cwd, memRoot: params.memRoot, scope: "global", commit: true });

	return {
		dualTagged,
		gateTouched,
		testsPass,
		consistencyPass,
		criticsRan,
		locDelta,
		fileDelta,
		netSimpler,
		frozenJudgeUsed,
		decision,
	};
}

export default function evolveExtension(pi: ExtensionAPI) {
	let activeCheckpoint: DualCheckpoint | null = null;
	let activeRecorder: FlightRecorder | null = null;
	let lastCriticRun: CriticRunResult | null = null;

	// Tool 1: evo_critics — run fresh parallel Grok (grok-4.6) + Claude (--no-session-persistence)
	pi.registerTool({
		name: "evo_critics",
		label: "Run Fresh Critics (Grok + Claude)",
		description:
			"Run fresh parallel adversarial review with BOTH Grok (grok-4.6) and Claude (--no-session-persistence) over either the live repo context ('diagnose') or the current git diff ('diff'). Saves packet and both outputs under ./tmp/mush/fly/latest/critics/.",
		parameters: Type.Object({
			mode: StringEnum(["diagnose", "diff"] as const, {
				description: "'diagnose' reviews repo architecture/docs/vitals; 'diff' reviews exact changes since pre-evolve tag",
			}),
			question: Type.String({ description: "Specific focus question for both fresh critics" }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const roots = resolveRoots(ctx.cwd);
			const codeRepo = roots.gitRoot ?? ctx.cwd;
			const outDir = activeRecorder
				? path.join(activeRecorder.runDir, "critics")
				: path.join(ctx.cwd, "tmp", "mush", "critics");

			const sections: string[] = [
				`# Fresh Adversarial Critic Request (${params.mode})`,
				"",
				`## Focus Question`,
				params.question,
				"",
			];

			if (params.mode === "diff") {
				const ref = activeCheckpoint?.tag ?? "HEAD";
				const diff = execFileSync("git", ["diff", ref], { cwd: codeRepo, stdio: ["ignore", "pipe", "ignore"] })
					.toString("utf8")
					.slice(0, 40_000);
				const status = execFileSync("git", ["status", "-s"], { cwd: codeRepo, stdio: ["ignore", "pipe", "ignore"] })
					.toString("utf8")
					.trim();
				sections.push("## git status -s", "```text", status || "(clean)", "```", "");
				sections.push(`## git diff ${ref}`, "```diff", diff || "(no diff)", "```", "");
			} else {
				const files = execFileSync("git", ["ls-files"], { cwd: codeRepo, stdio: ["ignore", "pipe", "ignore"] })
					.toString("utf8")
					.trim();
				sections.push("## Tracked Files", "```text", files, "```", "");

				// Include docs, rubrics, and source code (budgeted) so critics can perform real file:line audits
				const includePaths = [
					"README.md",
					"DESIGN.md",
					...files
						.split(/\r?\n/)
						.filter((f) => /^(lib|extensions)\/[^/]+\.ts$|^rubrics\/[^/]+\.md$/.test(f))
						.sort(),
				];
				let budget = 140_000;
				const omitted: string[] = [];
				for (const rel of includePaths) {
					const full = path.join(codeRepo, rel);
					if (!fs.existsSync(full)) continue;
					const content = fs.readFileSync(full, "utf8");
					if (budget <= 0) {
						omitted.push(rel);
						continue;
					}
					if (content.length > budget) {
						sections.push(`## ${rel} (truncated to fit packet budget)`, "~~~~", content.slice(0, budget), "~~~~", "");
						budget = 0;
						continue;
					}
					budget -= content.length;
					sections.push(`## ${rel}`, "~~~~", content, "~~~~", "");
				}
				if (omitted.length > 0) {
					sections.push(`## Omitted Due To Budget`, omitted.map((p) => `- ${p}`).join("\n"), "");
				}
			}

			sections.push(
				"## Output Rules",
				"Be brutal, concrete, terse. List any HIGH-severity defects first (crash, data loss, broken load, false verification, security/egress hole) with exact file/line, then simplifications. Zero praise or filler.",
			);

			const res = await runFreshCritics(sections.join("\n"), outDir, { label: params.mode });
			lastCriticRun = res;
			activeRecorder?.recordEvent("critics_run", {
				mode: params.mode,
				packetHash: res.packetHash,
				bothOk: res.bothOk,
				grok: { exit: res.grok.exitCode, bytes: res.grok.bytes, sha: res.grok.sha256, wallMs: res.grok.wallMs },
				claude: { exit: res.claude.exitCode, bytes: res.claude.bytes, sha: res.claude.sha256, wallMs: res.claude.wallMs },
			});

			const summary = [
				`evo_critics (${params.mode}) [${res.bothOk ? "BOTH OK" : "INCOMPLETE"}] packet=${res.packetHash}`,
				`- grok-4.6: exit=${res.grok.exitCode}, ${res.grok.bytes}B, ${(res.grok.wallMs / 1000).toFixed(1)}s -> ${res.grok.outPath}`,
				`- claude:   exit=${res.claude.exitCode}, ${res.claude.bytes}B, ${(res.claude.wallMs / 1000).toFixed(1)}s -> ${res.claude.outPath}`,
				"",
				"### Grok Review (preview)",
				res.grok.text.slice(0, 2500) || res.grok.error || "(empty)",
				"",
				"### Claude Review (preview)",
				res.claude.text.slice(0, 2500) || res.claude.error || "(empty)",
			].join("\n");

			return {
				content: [{ type: "text", text: summary }],
				details: {
					bothOk: res.bothOk,
					packetHash: res.packetHash,
					grokPath: res.grok.outPath,
					claudePath: res.claude.outPath,
				},
				isError: !res.bothOk,
			};
		},
	});

	// Tool 2: evo_vitals — mechanically compute all vitals + frozen-judge evolve::ship evaluation
	pi.registerTool({
		name: "evo_vitals",
		label: "Check Evolution Vitals (Frozen Judge)",
		description:
			"Mechanically run all self-consistency vitals (dual tags, protected gate files, tests/test-consistency.ts, npm test, LOC/file delta, fresh critic artifacts) and evaluate the FROZEN pre-evolve rubrics/evolve.md decision table in TypeScript. Returns decisionId and action (block | operator_approval | compact_first | ship).",
		parameters: Type.Object({
			high_defects_clear: StringEnum(["yes", "no"] as const, {
				description: "Are zero unresolved HIGH-severity defects remaining from BOTH Grok and Claude diff reviews?",
			}),
			high_defects_evidence: Type.String({
				description: "Concise citation of Grok + Claude diff review outcomes (and any resolved findings)",
			}),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			if (!activeCheckpoint) {
				return {
					content: [{ type: "text", text: "evo_vitals rejected: no active /evolve dual-repo checkpoint. Run /evolve first." }],
					details: { error: "no_checkpoint" },
					isError: true,
				};
			}

			try {
				const report = runMechanicalVitals(ctx.cwd, {
					checkpoint: activeCheckpoint,
					lastCritic: lastCriticRun ?? undefined,
					highDefectsClear: params.high_defects_clear,
					highDefectsEvidence: params.high_defects_evidence,
				});

				activeRecorder?.recordEvent("vitals_checked", {
					decisionId: report.decision.decisionId,
					action: report.decision.result,
					frozenJudgeUsed: report.frozenJudgeUsed,
					testsPass: report.testsPass,
					consistencyPass: report.consistencyPass,
					criticsRan: report.criticsRan,
					gateTouched: report.gateTouched,
					locDelta: report.locDelta,
					fileDelta: report.fileDelta,
				});

				const lines = [
					`[${report.decision.decisionId}] evolve::ship → ${JSON.stringify(report.decision.result)} (row ${report.decision.matchedRows.join(",")}, frozenJudge=${report.frozenJudgeUsed})`,
					`  dual_tagged:        ${report.dualTagged ? "yes" : "no"} (${activeCheckpoint.tag})`,
					`  gate_untouched:     ${report.gateTouched.length === 0 ? "yes" : `no (${report.gateTouched.join(", ")})`}`,
					`  tests_pass:         ${report.testsPass ? "yes" : "no"}`,
					`  consistency_pass:   ${report.consistencyPass ? "yes" : "no"}`,
					`  critics_ran:        ${report.criticsRan ? "yes" : "no"}`,
					`  high_defects_clear: ${params.high_defects_clear}`,
					`  net_simpler:        ${report.netSimpler ? "yes" : "no"} (loc ${report.locDelta >= 0 ? "+" : ""}${report.locDelta}, files ${report.fileDelta >= 0 ? "+" : ""}${report.fileDelta})`,
					`  rollback:           ${activeCheckpoint.rollbackCmd}`,
				];

				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: report,
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return {
					content: [{ type: "text", text: `evo_vitals error: ${msg}` }],
					details: { error: msg },
					isError: true,
				};
			}
		},
	});

	// /evolve [status | cancel] — interactive 6-step Harness Evolution & Compaction
	pi.registerCommand("evolve", {
		description: "Harness evolution & compaction: /evolve | /evolve status | /evolve cancel",
		handler: async (args, ctx) => {
			const raw = args.trim().toLowerCase();

			if (raw === "status") {
				if (!activeCheckpoint) {
					ctx.ui.notify("evolve: idle (run /evolve to start a checkpointed evolution cycle)", "info");
				} else {
					ctx.ui.notify(
						[
							`EVOLVE ACTIVE (${activeCheckpoint.tag})`,
							`  code:     ${activeCheckpoint.codeRepo} @ ${activeCheckpoint.codeHead} (${activeCheckpoint.baseline.codeLoc} LOC, ${activeCheckpoint.baseline.codeFiles} files)`,
							`  memory:   ${activeCheckpoint.memoryRepo} @ ${activeCheckpoint.memoryHead}`,
							`  critics:  ${lastCriticRun ? (lastCriticRun.bothOk ? "BOTH OK" : "incomplete") : "not run yet"}`,
							`  rollback: ${activeCheckpoint.rollbackCmd}`,
						].join("\n"),
						"info",
					);
				}
				return;
			}

			if (raw === "cancel" || raw === "stop") {
				if (!activeCheckpoint) {
					ctx.ui.notify("evolve: no active cycle", "info");
					return;
				}
				const rb = activeCheckpoint.rollbackCmd;
				activeRecorder?.finalize("bailed", "cancelled by operator");
				activeCheckpoint = null;
				activeRecorder = null;
				lastCriticRun = null;
				ctx.ui.setStatus("evolve", undefined);
				ctx.ui.notify(`EVOLVE CANCELLED. Dual rollback:\n  ${rb}`, "warning");
				return;
			}

			// Step 1: Dual-repo clean-tree snapshot (refuses dirty trees)
			let cp: DualCheckpoint;
			try {
				cp = createDualCheckpoint(ctx.cwd, { prefix: "pre-evolve", requireClean: true });
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				ctx.ui.notify(`evolve blocked [RED]: ${msg}`, "error");
				return;
			}

			const evolveRubric = discoverRubrics(ctx.cwd).get("evolve");
			activeCheckpoint = cp;
			lastCriticRun = null;
			activeRecorder = createFlightRecorder(ctx.cwd, {
				rubricName: "evolve",
				rubricRaw: evolveRubric?.raw ?? "# evolve",
				goal: `Harness evolution & compaction (${cp.tag})`,
				checkpoint: cp.tag,
				softSteps: 4,
				hardSteps: 6,
			});
			ctx.ui.setStatus("evolve", `EVOLVE:${cp.tag}`);
			ctx.ui.notify(
				`EVOLVE SNAPSHOT READY (${cp.tag})\n  code:   ${cp.codeHead} (${cp.baseline.codeLoc} LOC, ${cp.baseline.codeFiles} files)\n  memory: ${cp.memoryHead}\n  log:    ./tmp/mush/fly/latest`,
				"info",
			);

			pi.sendUserMessage(
				[
					`[HARNESS EVOLUTION CYCLE: ${cp.tag}]`,
					`Dual-repo clean snapshot tagged on BOTH code (${cp.codeHead}) and memory (${cp.memoryHead}).`,
					`Baseline: ${cp.baseline.codeLoc} LOC across ${cp.baseline.codeFiles} files in extensions/ + lib/.`,
					`Rollback: \`${cp.rollbackCmd}\``,
					"",
					"Follow the interactive 6-step /evolve playbook:",
					"1. **Diagnose:** Call `evo_critics(mode='diagnose', ...)` (fresh parallel Grok + Claude), inspect pending episodes (`/mem`), recent `./tmp/mush/fly/` logs, and `git log -n 10`.",
					"2. **Compact first:** Propose concrete harness compaction cuts (memory admission/compression, dead code, doc drift, simplifications) BEFORE proposing growth.",
					"3. **Mutate (interactive):** Present 1–3 high-leverage evolutionary options (`1`, `2`, `3`) and **STOP for operator selection**.",
					"4. **Vital Gate (after applying chosen change):** Call `evo_critics(mode='diff', ...)` on the real diff, then call `evo_vitals(...)` which mechanically runs `npm test`, `test-consistency.ts`, and the FROZEN pre-evolve `rubrics/evolve.md`.",
					"5. **Seal:** Only commit + tag `evolve-vN` when `evo_vitals` returns `ship` (or operator explicitly approves `operator_approval`). Record the lesson via `mem_ep` (never bypass `mem_admit`), then tell the operator to `/reload`.",
				].join("\n"),
			);
		},
	});
}
