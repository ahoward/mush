/**
 * fly — Full-auto rubric-driven autopilot spike for Mush (#7)
 *
 * - /fly <rubric> <goal>     start full-auto mission using any GREEN rubric w/ ## Decision: next
 * - /fly new <name> <goal>   research + create a tmp rubric via define_rubric, ready to fly
 * - /fly status              inspect active mission & rollback checkpoint
 * - /fly stop                immediate manual oh-shit bail + git reset command
 *
 * Runner owns control flow via before_agent_start + agent_before_settle:
 * - continue   -> auto-rolls into next step until complete, bail, ask_human, or red exhaustion
 * - ask_human  -> pauses autopilot; replies with 1/2/3 or guidance auto-resume flying
 * - complete   -> finishes cleanly + logs episode
 * - bail / Esc -> halts immediately + prints git rollback anchor
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
	createFlightRecorder,
	type FlightRecorder,
	previewArgs,
	type ToolTrace,
} from "../lib/flight-log.ts";
import { appendLog, makeId } from "../lib/log.ts";
import { resolveRoots } from "../lib/roots.ts";
import { type Health, healthOf } from "../lib/status.ts";
import { appendEpisode } from "./memory.ts";
import {
	checkRubric,
	discoverRubrics,
	type EvalResult,
	getDecisionCount,
	getLatestDecision,
} from "./rubrics.ts";

export type FlyStatus = "flying" | "paused_fork" | "complete" | "bailed";

export interface FlyMission {
	rubric: string;
	goal: string;
	checkpoint: string;
	step: number;
	softSteps: number;
	hardSteps: number;
	fails: number;
	hardFails: number;
	status: FlyStatus;
	lastDecisionId?: string;
	lastAction?: string;
	bailReason?: string;
	decisionCursor: number;
}

export interface StepOutcome {
	mission: FlyMission;
	shouldContinue: boolean;
	prompt?: string;
	notice?: { text: string; level: "info" | "warning" | "error" };
}

/** Pure deterministic transition function (unit-tested directly in tests/test-fly.ts) */
export function transitionFly(mission: FlyMission, decision: EvalResult | undefined, nextCursor: number): StepOutcome {
	const next: FlyMission = { ...mission, decisionCursor: nextCursor };

	if (!decision) {
		next.fails++;
		if (next.fails >= next.hardFails) {
			next.status = "bailed";
			next.bailReason = `missing eval_decision(${mission.rubric}::next) ${next.fails}x in a row`;
			return {
				mission: next,
				shouldContinue: false,
				notice: {
					text: `FLY BAILED [RED]: ${next.bailReason}. Rollback: git reset --hard ${next.checkpoint}`,
					level: "error",
				},
			};
		}
		return {
			mission: next,
			shouldContinue: true,
			prompt: `FLY GATE (fail ${next.fails}/${next.hardFails}): You must call \`rub_eval\` with rubric="${next.rubric}", decision="next", and cited facts before this step can settle.`,
		};
	}

	// Reset consecutive missing-eval failures on a valid rubric evaluation
	next.fails = 0;
	next.lastDecisionId = decision.decisionId;
	const action = String(decision.result).trim().toLowerCase();
	next.lastAction = action;

	if (action === "complete" || action === "done") {
		next.status = "complete";
		return {
			mission: next,
			shouldContinue: false,
			notice: {
				text: `FLY COMPLETE: "${next.goal}" in ${next.step} step(s) [${decision.decisionId}]. Checkpoint was ${next.checkpoint}.`,
				level: "info",
			},
		};
	}

	if (action === "bail" || action === "abort" || action === "stop") {
		next.status = "bailed";
		next.bailReason = `rubric ${next.rubric}::next returned ${action} (${decision.decisionId})`;
		return {
			mission: next,
			shouldContinue: false,
			notice: {
				text: `FLY BAILED [RED]: ${next.bailReason}. Rollback: git reset --hard ${next.checkpoint}`,
				level: "error",
			},
		};
	}

	if (action === "ask_human" || action === "fork" || action === "pause") {
		next.status = "paused_fork";
		return {
			mission: next,
			shouldContinue: false,
			notice: {
				text: `FLY PAUSED (fork ${decision.decisionId}): reply 1/2/3 or instructions to resume, or /fly stop to bail.`,
				level: "warning",
			},
		};
	}

	// Default: "continue"
	next.step++;
	if (next.step > next.hardSteps) {
		next.status = "bailed";
		next.bailReason = `hit hard step cap (${next.hardSteps})`;
		return {
			mission: next,
			shouldContinue: false,
			notice: {
				text: `FLY BAILED [RED]: reached step limit ${next.hardSteps}/${next.hardSteps}. Rollback: git reset --hard ${next.checkpoint}`,
				level: "error",
			},
		};
	}

	next.status = "flying";
	const yellowNote =
		next.step >= next.softSteps
			? ` [YELLOW: step ${next.step}/${next.hardSteps} — wrap up remaining verification cleanly or bail]`
			: "";
	return {
		mission: next,
		shouldContinue: true,
		prompt: `FLY AUTOPILOT — step ${next.step}/${next.hardSteps}${yellowNote} (prev: ${decision.decisionId} -> ${action}). Execute the next concrete slice toward "${next.goal}", verify it, then call rub_eval(rubric="${next.rubric}", decision="next", ...). Start your summary with "tl;dr;".`,
	};
}

function currentGitShortHead(cwd: string): string {
	try {
		return execSync("git rev-parse --short HEAD", { cwd, stdio: ["ignore", "pipe", "ignore"] })
			.toString("utf8")
			.trim();
	} catch {
		return "no-git";
	}
}

function currentGitDiffStat(cwd: string, baseRef?: string): string {
	try {
		const cmd = baseRef && baseRef !== "no-git" ? `git diff --stat ${baseRef}` : "git diff --stat";
		return execSync(cmd, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8").trim();
	} catch {
		return "";
	}
}

export default function flyExtension(pi: ExtensionAPI) {
	let mission: FlyMission | null = null;
	let recorder: FlightRecorder | null = null;
	let stepStartedAt = 0;
	let stepHeadBefore = "";
	let stepTools: ToolTrace[] = [];
	const toolStartTimes = new Map<string, number>();
	let lastAssistantSummary = "";

	const resetStepTelemetry = (cwd: string) => {
		stepStartedAt = Date.now();
		stepHeadBefore = currentGitShortHead(cwd);
		stepTools = [];
		toolStartTimes.clear();
		lastAssistantSummary = "";
	};

	const renderHud = (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		if (!mission || mission.status === "complete" || mission.status === "bailed") {
			ctx.ui.setWidget("mush-fly", undefined);
			ctx.ui.setStatus("fly", undefined);
			return;
		}
		const stepHealth: Health = healthOf(mission.step, { yellow: mission.softSteps, red: mission.hardSteps + 1 });
		const health = (mission.status === "paused_fork" ? "yellow" : stepHealth).toUpperCase();
		const last = mission.lastDecisionId ? `${mission.lastAction} (${mission.lastDecisionId})` : "starting";
		const tag = mission.status === "paused_fork" ? "PAUSED FORK (reply 1/2/3)" : `step ${mission.step}/${mission.hardSteps}`;
		ctx.ui.setStatus("fly", `FLY:${mission.rubric} ${mission.step}/${mission.hardSteps}[${health[0]}]`);
		ctx.ui.setWidget(
			"mush-fly",
			[
				`[FLY:${mission.rubric} · ${tag} · ${health}] ${mission.goal}`,
				`  last: ${last} · log: ./tmp/mush/fly/latest · rollback: ${mission.checkpoint} · /fly stop`,
			],
			{ placement: "aboveEditor" },
		);
	};

	// Live black-box tool & assistant summary capture while flying
	pi.on("tool_call", (event) => {
		if (!mission || !recorder || mission.status !== "flying") return;
		const preview = previewArgs(event.input);
		toolStartTimes.set(event.toolCallId, Date.now());
		stepTools.push({ ts: new Date().toISOString(), tool: event.toolName, argsPreview: preview });
		recorder.recordEvent("tool_call", {
			step: mission.step,
			tool: event.toolName,
			toolCallId: event.toolCallId,
			args: preview,
		});
	});

	pi.on("tool_execution_end", (event) => {
		if (!mission || !recorder || mission.status !== "flying") return;
		const started = toolStartTimes.get(event.toolCallId);
		const wallMs = started ? Date.now() - started : undefined;
		toolStartTimes.delete(event.toolCallId);
		const lastTrace = stepTools[stepTools.length - 1];
		if (lastTrace && lastTrace.tool === event.toolName) {
			lastTrace.isError = event.isError;
			lastTrace.wallMs = wallMs;
		}
		recorder.recordEvent("tool_end", {
			step: mission.step,
			tool: event.toolName,
			toolCallId: event.toolCallId,
			isError: event.isError,
			wallMs,
		});
	});

	pi.on("message_end", (event) => {
		if (!mission || !recorder || mission.status !== "flying") return;
		if (event.message.role !== "assistant") return;
		const content = event.message.content;
		const text =
			typeof content === "string"
				? content
				: Array.isArray(content)
					? content
							.filter((c): c is { type: "text"; text: string } => c.type === "text")
							.map((c) => c.text)
							.join("\n")
					: "";
		if (text.trim()) {
			lastAssistantSummary = text.trim();
		}
	});

	// Inject active mission lens + rules on every turn while flying (or resuming from paused_fork)
	pi.on("before_agent_start", (event, ctx) => {
		if (!mission) {
			delete event.systemPromptOptions.sections["mush-fly"];
			return;
		}
		if (mission.status === "paused_fork") {
			mission.status = "flying";
			mission.decisionCursor = getDecisionCount();
			resetStepTelemetry(ctx.cwd);
			recorder?.recordEvent("resume_fork", { step: mission.step });
			renderHud(ctx);
		}
		if (mission.status !== "flying") {
			delete event.systemPromptOptions.sections["mush-fly"];
			return;
		}

		const rubric = discoverRubrics(ctx.cwd).get(mission.rubric);
		event.systemPromptOptions.sections["mush-fly"] = [
			`ACTIVE /fly AUTOPILOT MISSION`,
			`- Rubric: ${mission.rubric} (decision table: "next")`,
			`- Goal: ${mission.goal}`,
			`- Step: ${mission.step}/${mission.hardSteps} (soft warn at ${mission.softSteps}) · Rollback anchor: ${mission.checkpoint}`,
			`- Flight log: ${recorder ? recorder.runDir : "./tmp/mush/fly/latest"}`,
			`- Loop rules:`,
			`  1. Execute ONE concrete, verifiable slice of work per step.`,
			`  2. Before finishing the step, call \`rub_eval\` with rubric="${mission.rubric}", decision="next", and cited facts.`,
			`  3. Start your reply with a 1-line \`tl;dr;\`.`,
			`  4. If the table returns \`ask_human\`, present exactly 3 numbered choices (1, 2, 3) with 1-line rationale each and mark the recommended default with \`*\`.`,
			rubric ? `\n## Active Rubric (${rubric.sourcePath})\n${rubric.raw}` : "",
		].join("\n");
	});

	const logFlyEvent = (
		cwd: string,
		m: FlyMission,
		ev: "start" | "step" | "pause" | "complete" | "bail",
		detail?: string,
	) => {
		try {
			const roots = resolveRoots(cwd);
			appendLog(
				roots.project,
				{
					kind: "fly",
					id: makeId("fly"),
					ts: new Date().toISOString(),
					origin: roots.repoSlug,
					rubric: m.rubric,
					goal: m.goal,
					step: m.step,
					event: ev,
					decisionId: m.lastDecisionId,
					detail: recorder ? `${detail ? detail + " · " : ""}run=${recorder.runDir}` : detail,
				},
				{ commit: false },
			);
		} catch {
			// never block autopilot on log IO
		}
	};

	// Deterministic autopilot driver on agent_before_settle
	pi.on("agent_before_settle", async (event, ctx) => {
		if (!mission || mission.status !== "flying") return;

		const completedStepNum = mission.step;
		const { decision, index } = getLatestDecision({
			rubric: mission.rubric,
			decision: "next",
			sinceIndex: mission.decisionCursor,
		});

		const outcome = transitionFly(mission, decision, index);
		mission = outcome.mission;

		// Write human + machine step dossier to ./tmp/fly/<run-id>/steps/NN.{md,json}
		if (recorder) {
			try {
				recorder.recordStep({
					step: completedStepNum,
					ts: new Date().toISOString(),
					wallMs: stepStartedAt ? Date.now() - stepStartedAt : 0,
					gitHeadBefore: stepHeadBefore || mission.checkpoint,
					gitHeadAfter: currentGitShortHead(ctx.cwd),
					diffStat: currentGitDiffStat(ctx.cwd),
					tools: [...stepTools],
					decision,
					action: decision ? String(decision.result) : `missing_eval(${mission.fails}/${mission.hardFails})`,
					summary: lastAssistantSummary,
				});
			} catch {
				// never block autopilot on flight-log IO
			}
		}

		renderHud(ctx);

		if (outcome.notice && ctx.hasUI) {
			ctx.ui.notify(outcome.notice.text, outcome.notice.level);
		}

		if (mission.status === "complete") {
			recorder?.finalize("complete", `decision=${mission.lastDecisionId}`, currentGitDiffStat(ctx.cwd, mission.checkpoint));
			logFlyEvent(ctx.cwd, mission, "complete");
			try {
				appendEpisode(ctx.cwd, {
					kind: "receipt",
					summary: `/fly complete: ${mission.rubric} — ${mission.goal} (${mission.step} steps)`,
					evidence: `decision=${mission.lastDecisionId}, checkpoint=${mission.checkpoint}, run=${recorder?.runDir ?? ""}`,
				});
			} catch {
				// never block completion on episode IO
			}
			mission = null;
			recorder = null;
			return;
		}

		if (mission.status === "bailed") {
			recorder?.finalize("bailed", mission.bailReason, currentGitDiffStat(ctx.cwd, mission.checkpoint));
			logFlyEvent(ctx.cwd, mission, "bail", mission.bailReason);
			mission = null;
			recorder = null;
			return;
		}

		if (mission.status === "paused_fork") {
			logFlyEvent(ctx.cwd, mission, "pause");
		} else if (outcome.shouldContinue) {
			logFlyEvent(ctx.cwd, mission, "step");
			resetStepTelemetry(ctx.cwd);
		}

		if (outcome.shouldContinue && outcome.prompt) {
			return {
				entries: [
					...event.entries,
					{
						type: "custom_message",
						customType: "mush-fly-step",
						content: outcome.prompt,
						display: false,
					},
				],
				continue: true,
			};
		}
	});

	// Esc / abort = instant oh-shit bail
	pi.on("agent_settled", (event, ctx) => {
		if (event.aborted && mission && (mission.status === "flying" || mission.status === "paused_fork")) {
			const cp = mission.checkpoint;
			recorder?.finalize("bailed", "aborted by operator (Esc)", currentGitDiffStat(ctx.cwd, cp));
			mission.status = "bailed";
			mission = null;
			recorder = null;
			renderHud(ctx);
			if (ctx.hasUI) {
				ctx.ui.notify(`FLY ABORTED (Esc). Log: ./tmp/mush/fly/latest · Rollback: git reset --hard ${cp}`, "warning");
			}
		}
	});

	pi.registerCommand("fly", {
		description: "Autopilot: /fly <rubric> [goal] | /fly new <name> <goal> | /fly log [step] | /fly status | /fly stop",
		handler: async (args, ctx) => {
			const raw = args.trim();
			if (!raw || raw === "status") {
				if (!mission) {
					ctx.ui.notify("fly: idle (usage: /fly <rubric> [goal] | /fly new <name> <goal> | /fly log [step])", "info");
				} else {
					ctx.ui.notify(
						[
							`FLY [${mission.status.toUpperCase()}]: ${mission.rubric}`,
							`  goal:       ${mission.goal}`,
							`  step:       ${mission.step}/${mission.hardSteps} (soft ${mission.softSteps})`,
							`  checkpoint: ${mission.checkpoint}`,
							`  flight log: ${recorder?.runDir ?? "./tmp/mush/fly/latest"}`,
							`  last:       ${mission.lastAction ?? "—"} (${mission.lastDecisionId ?? "—"})`,
						].join("\n"),
						"info",
					);
				}
				return;
			}

			// /fly log [step] — inspect human-readable flight.md or steps/NN.md
			const logMatch = raw.match(/^log(?:\s+(\d+))?$/);
			if (logMatch) {
				const latestDir = path.join(ctx.cwd, "tmp", "mush", "fly", "latest");
				if (!fs.existsSync(latestDir)) {
					ctx.ui.notify("fly log: no flights recorded yet under ./tmp/mush/fly/", "warning");
					return;
				}
				const stepArg = logMatch[1];
				const targetFile = stepArg
					? path.join(latestDir, "steps", `${String(Number(stepArg)).padStart(2, "0")}.md`)
					: path.join(latestDir, "flight.md");
				if (!fs.existsSync(targetFile)) {
					ctx.ui.notify(`fly log: not found: ${targetFile}`, "warning");
					return;
				}
				const realDir = fs.realpathSync(latestDir);
				ctx.ui.notify(`${targetFile} (${realDir})\n\n${fs.readFileSync(targetFile, "utf8")}`, "info");
				return;
			}

			if (raw === "stop" || raw === "bail" || raw === "abort") {
				if (!mission) {
					ctx.ui.notify("fly: no active mission", "info");
					return;
				}
				const cp = mission.checkpoint;
				recorder?.finalize("bailed", "stopped by operator (/fly stop)", currentGitDiffStat(ctx.cwd, cp));
				mission.status = "bailed";
				mission = null;
				recorder = null;
				renderHud(ctx);
				ctx.ui.notify(`FLY STOPPED. Log: ./tmp/mush/fly/latest · Rollback: git reset --hard ${cp}`, "warning");
				return;
			}

			// /fly new <name> <goal> — research & create a tmp rubric first
			const newMatch = raw.match(/^new\s+(\S+)\s+(.+)$/s);
			if (newMatch) {
				const [, name, goal] = newMatch;
				pi.sendUserMessage(
					[
						`[FLY RUBRIC BOOTSTRAP] Research the repo and create a \`tmp\` rubric named "${name}" for the goal: ${goal}`,
						"",
						"1. Inspect the relevant repo files / tests / git history first (do not guess).",
						"2. Call `rub_put` with scope='tmp', name='" + name + "', containing `## Facts` and `## Decision: next` (`hit: first`, outputting `bail | ask_human | complete | continue`). Must verify GREEN.",
						"3. Show the rubric + any 1–2 real fork questions so the operator can tweak it or run `/fly " + name + " " + goal + "`.",
					].join("\n"),
				);
				return;
			}

			// /fly <rubric> [goal] — goal optional (defaults to rubric's own description line)
			const m = raw.match(/^(\S+)(?:\s+([\s\S]+))?$/);
			if (!m) {
				ctx.ui.notify("usage: /fly <rubric> [goal] | /fly new <name> <goal> | /fly stop", "warning");
				return;
			}
			const rubricName = m[1]!;
			const rubric = discoverRubrics(ctx.cwd).get(rubricName);
			if (!rubric) {
				const avail = [...discoverRubrics(ctx.cwd).keys()].join(", ");
				ctx.ui.notify(
					`fly: rubric "${rubricName}" not found (available: ${avail}). Create a tmp one with /fly new ${rubricName} <goal>`,
					"error",
				);
				return;
			}
			if (!rubric.decisions.has("next")) {
				ctx.ui.notify(`fly: rubric "${rubricName}" has no "## Decision: next" table`, "error");
				return;
			}
			const chk = checkRubric(rubric);
			if (chk.level === "red") {
				ctx.ui.notify(`fly: rubric "${rubricName}" failed static check [RED]: ${chk.errors.join("; ")}`, "error");
				return;
			}

			const inferredGoal =
				rubric.raw
					.split(/\r?\n/)
					.map((l) => l.trim())
					.find((l) => l && !l.startsWith("#") && !l.startsWith("|") && !l.startsWith("-")) ||
				`Complete ${rubric.name}`;
			const goal = (m[2] ?? inferredGoal).trim();

			const checkpoint = currentGitShortHead(ctx.cwd);
			mission = {
				rubric: rubric.name,
				goal,
				checkpoint,
				step: 1,
				softSteps: 6,
				hardSteps: 10,
				fails: 0,
				hardFails: 3,
				status: "flying",
				decisionCursor: getDecisionCount(),
			};
			recorder = createFlightRecorder(ctx.cwd, {
				rubricName: rubric.name,
				rubricRaw: rubric.raw,
				goal,
				checkpoint,
				softSteps: mission.softSteps,
				hardSteps: mission.hardSteps,
			});
			resetStepTelemetry(ctx.cwd);
			logFlyEvent(ctx.cwd, mission, "start");
			renderHud(ctx);
			ctx.ui.notify(
				`FLY ENGAGED: ${mission.rubric} (checkpoint ${checkpoint}, cap ${mission.hardSteps}, log ./tmp/mush/fly/latest)`,
				"info",
			);

			pi.sendUserMessage(
				`[FLY START: ${mission.rubric} · step 1/${mission.hardSteps}] Goal: ${mission.goal}\n\nExecute step 1, verify it, then call rub_eval(rubric="${mission.rubric}", decision="next", ...). Start your summary with "tl;dr;".`,
			);
		},
	});
}
