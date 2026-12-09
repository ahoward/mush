/**
 * memory — Literally git-native Triad Memory (body / mind / spirit) for Mush
 *
 * - Dedicated git data repo ($MUSH_MEMORY, default ~/gh/ahoward/mush-memory) + optional
 *   sibling <project>-memory repo so code repos stay spotless and every write auto-commits.
 * - Hierarchical ima/ro layering (outer -> inner):
 *     1. $MUSH_MEMORY/global/
 *     2. $MUSH_MEMORY/repos/<owner>/<repo>/
 *     3. ../<repo>-memory/           (if present — becomes project write target)
 *     4. <repo>/.mush/               (optional repo-local shared overrides)
 * - Organic growth: reads <plane>.md + sorted <plane>/*.md automatically.
 * - Green / Yellow / Red limits on every plane + pending episodes.
 * - Non-optional rubric gate: admit_memory REQUIRES a live decisionId from
 *   eval_decision("admit-memory", "admit", ...) — impossible to admit by vibes.
 */

import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { appendLog, getPendingEpisodes, makeId } from "../lib/log.ts";
import {
	commitMemoryFiles,
	detectRepoIdentity,
	ensureMemoryGitRepo,
	type MemoryLayerRef,
	resolveRoots,
} from "../lib/roots.ts";
import { type Health, healthOf, healthToNotifyLevel, type Threshold, worstHealth } from "../lib/status.ts";
import { getRecordedDecision } from "./rubrics.ts";

export { commitMemoryFiles, detectRepoIdentity, ensureMemoryGitRepo, healthOf };
export type { Health, Threshold };

export type Plane = "spirit" | "mind" | "body";
export type EpisodeKind = "receipt" | "decision" | "dead-end" | "scar" | "followup";

export const LIMITS: Record<Plane | "pendingEpisodes", Threshold> = {
	spirit: { yellow: 8 * 1024, red: 16 * 1024 },
	mind: { yellow: 16 * 1024, red: 32 * 1024 },
	body: { yellow: 16 * 1024, red: 32 * 1024 },
	pendingEpisodes: { yellow: 25, red: 50 },
};

export interface Episode {
	id: string;
	ts: string;
	origin: string;
	kind: EpisodeKind;
	summary: string;
	evidence: string;
	admitted: boolean | "rejected";
	decisionId?: string;
}

export interface ResolvedMemory {
	memRoot: string;
	repoSlug: string;
	layers: MemoryLayerRef[];
	writeTarget: { dir: string; gitRepo: string };
	globalTarget: { dir: string; gitRepo: string };
}

export interface ComposedMemory {
	resolved: ResolvedMemory;
	planes: Record<Plane, { text: string; bytes: number; health: Health }>;
	pendingEpisodes: Episode[];
	pendingHealth: Health;
}

export function resolveMemoryLayers(cwd: string, memRoot?: string): ResolvedMemory {
	const roots = resolveRoots(cwd, { memRoot });
	return {
		memRoot: roots.memRoot,
		repoSlug: roots.repoSlug,
		layers: roots.memoryLayers,
		writeTarget: { dir: roots.project.dir, gitRepo: roots.project.gitRepo },
		globalTarget: { dir: roots.global.dir, gitRepo: roots.global.gitRepo },
	};
}

/** Organic ima/ro reader: merges <plane>.md + sorted <plane>/*.md */
export function readPlaneFromLayer(layerDir: string, plane: Plane): string {
	const chunks: string[] = [];
	const file = path.join(layerDir, `${plane}.md`);
	if (fs.existsSync(file) && fs.statSync(file).isFile()) {
		const txt = fs.readFileSync(file, "utf8").trim();
		if (txt) chunks.push(txt);
	}
	const subDir = path.join(layerDir, plane);
	if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
		for (const f of fs
			.readdirSync(subDir)
			.filter((x) => x.endsWith(".md"))
			.sort()) {
			const txt = fs.readFileSync(path.join(subDir, f), "utf8").trim();
			if (txt) chunks.push(`<!-- ${plane}/${f} -->\n${txt}`);
		}
	}
	return chunks.join("\n\n");
}

export function readEpisodesFile(layerDir: string): Episode[] {
	const p = path.join(layerDir, "episodes.jsonl");
	if (!fs.existsSync(p)) return [];
	const out: Episode[] = [];
	for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			out.push(JSON.parse(trimmed) as Episode);
		} catch {
			// Skip malformed lines
		}
	}
	return out;
}

export function composeMemory(cwd: string, memRoot?: string): ComposedMemory {
	const resolved = resolveMemoryLayers(cwd, memRoot);
	const planes = {} as Record<Plane, { text: string; bytes: number; health: Health }>;

	for (const plane of ["spirit", "mind", "body"] as const) {
		const parts: string[] = [];
		let rawBytes = 0;
		for (const layer of resolved.layers) {
			const content = readPlaneFromLayer(layer.dir, plane);
			if (content) {
				rawBytes += Buffer.byteLength(content, "utf8");
				parts.push(`<!-- layer: ${layer.kind} (${layer.dir}) -->\n${content}`);
			}
		}
		const text = parts.join("\n\n");
		planes[plane] = { text, bytes: rawBytes, health: healthOf(rawBytes, LIMITS[plane]) };
	}

	// Collect pending episodes from unified log.jsonl (+ legacy episodes.jsonl) across layers
	const pendingEpisodes: Episode[] = getPendingEpisodes([
		resolved.globalTarget.dir,
		resolved.writeTarget.dir,
	]).map((ep) => ({
		id: ep.id,
		ts: ep.ts,
		origin: ep.origin,
		kind: ep.kind,
		summary: ep.summary,
		evidence: ep.evidence,
		admitted: false,
	}));

	return {
		resolved,
		planes,
		pendingEpisodes,
		pendingHealth: healthOf(pendingEpisodes.length, LIMITS.pendingEpisodes),
	};
}

export function appendEpisode(
	cwd: string,
	input: { kind: EpisodeKind; summary: string; evidence: string; scope?: "project" | "global" },
	memRoot?: string,
): { episode: Episode; filePath: string } {
	const roots = resolveRoots(cwd, { memRoot });
	const target = input.scope === "global" ? roots.global : roots.project;

	const episode: Episode = {
		id: makeId("ep"),
		ts: new Date().toISOString(),
		origin: input.scope === "global" ? "global" : roots.repoSlug,
		kind: input.kind,
		summary: input.summary.trim(),
		evidence: input.evidence.trim(),
		admitted: false,
	};

	const filePath = appendLog(
		target,
		{
			kind: "ep",
			id: episode.id,
			ts: episode.ts,
			origin: episode.origin,
			epKind: episode.kind,
			summary: episode.summary,
			evidence: episode.evidence,
		},
		{
			commitMsg: `episode(${episode.origin}/${episode.kind}): ${episode.summary.slice(0, 60)}`,
		},
	);
	return { episode, filePath };
}

export function appendPlaneDirect(
	cwd: string,
	plane: Plane,
	entry: string,
	opts: { scope?: "project" | "global"; memRoot?: string; commitMsg?: string } = {},
): { filePath: string; bytes: number; health: Health } {
	const resolved = resolveMemoryLayers(cwd, opts.memRoot);
	const target = opts.scope === "global" ? resolved.globalTarget : resolved.writeTarget;
	ensureMemoryGitRepo(target.gitRepo);
	fs.mkdirSync(target.dir, { recursive: true });

	const filePath = path.join(target.dir, `${plane}.md`);
	const date = new Date().toISOString().slice(0, 10);
	const header = fs.existsSync(filePath) ? "" : `# ${plane} (${opts.scope === "global" ? "global" : resolved.repoSlug})\n\n`;
	const line = entry.trim().startsWith("-") ? entry.trim() : `- [${date}] ${entry.trim()}`;
	fs.appendFileSync(filePath, `${header}${line}\n`, "utf8");

	commitMemoryFiles(
		target.gitRepo,
		[filePath],
		opts.commitMsg || `${plane}(${opts.scope === "global" ? "global" : resolved.repoSlug}): ${entry.trim().slice(0, 60)}`,
	);

	const composed = composeMemory(cwd, opts.memRoot);
	return { filePath, bytes: composed.planes[plane].bytes, health: composed.planes[plane].health };
}

/**
 * Non-optional rubric-gated admission:
 * Requires a verified decisionId issued by eval_decision("admit-memory", "admit", ...)
 * (loaded from RAM or unified log.jsonl on disk so it survives /reload).
 */
export function admitEpisodeWithDecision(
	cwd: string,
	params: { episodeId: string; decisionId: string; entry?: string; scope?: "project" | "global" },
	memRoot?: string,
): { action: string; filePath?: string; planeHealth?: Health } {
	const decision = getRecordedDecision(params.decisionId, { cwd, memRoot });
	if (!decision) {
		throw new Error(
			`admit_memory rejected: unknown decisionId "${params.decisionId}". Run eval_decision("admit-memory", "admit", ...) first.`,
		);
	}
	if (decision.rubric !== "admit-memory" || decision.decision !== "admit") {
		throw new Error(
			`admit_memory rejected: decisionId "${params.decisionId}" came from "${decision.rubric}::${decision.decision}", expected "admit-memory::admit".`,
		);
	}

	const action = String(decision.result);
	const roots = resolveRoots(cwd, { memRoot });
	const composed = composeMemory(cwd, memRoot);
	const target = params.scope === "global" ? roots.global : roots.project;

	if (action === "reject") {
		appendLog(
			target,
			{
				kind: "ep_status",
				id: makeId("st"),
				ts: new Date().toISOString(),
				origin: target.kind === "global" ? "global" : roots.repoSlug,
				episodeId: params.episodeId,
				status: "rejected",
				decisionId: params.decisionId,
			},
			{ commitMsg: `reject(${params.episodeId}) via ${params.decisionId}` },
		);
		return { action };
	}

	const planeMap: Record<string, Plane> = {
		admit_body: "body",
		admit_mind: "mind",
		admit_spirit: "spirit",
	};
	const plane = planeMap[action];
	if (!plane) {
		throw new Error(`admit_memory: unexpected decision action "${action}"`);
	}

	// Enforce RED hard limit on automated admission (forces compression before growing further)
	if (composed.planes[plane].health === "red") {
		throw new Error(
			`admit_memory blocked [RED]: ${plane} is at ${composed.planes[plane].bytes}B (red limit ${LIMITS[plane].red}B). Compress ${plane}.md before admitting more.`,
		);
	}

	const text = params.entry?.trim();
	if (!text) {
		throw new Error(`admit_memory: "entry" text is required when action is ${action}`);
	}

	ensureMemoryGitRepo(target.gitRepo);
	fs.mkdirSync(target.dir, { recursive: true });
	const planePath = path.join(target.dir, `${plane}.md`);
	const date = new Date().toISOString().slice(0, 10);
	const header = fs.existsSync(planePath) ? "" : `# ${plane} (${params.scope === "global" ? "global" : roots.repoSlug})\n\n`;
	const bullet = text.startsWith("-") ? text : `- [${date}] ${text} (${params.decisionId})`;
	fs.appendFileSync(planePath, `${header}${bullet}\n`, "utf8");

	const logPath = appendLog(
		target,
		{
			kind: "ep_status",
			id: makeId("st"),
			ts: new Date().toISOString(),
			origin: target.kind === "global" ? "global" : roots.repoSlug,
			episodeId: params.episodeId,
			status: "admitted",
			decisionId: params.decisionId,
		},
		{ commit: false },
	);

	commitMemoryFiles(target.gitRepo, [planePath, logPath], `admit(${plane}/${params.episodeId}) via ${params.decisionId}`);

	const after = composeMemory(cwd, memRoot);
	return { action, filePath: planePath, planeHealth: after.planes[plane].health };
}

/**
 * Cache-stable prompt section builder: contains ONLY admitted planes (spirit/mind/body),
 * never dynamic pending episode counts so logging an episode never busts the prompt cache.
 */
export function buildMemoryPromptSection(m: ComposedMemory): string {
	const blocks: string[] = [
		`Memory repo: ${m.resolved.writeTarget.dir} (repo: ${m.resolved.repoSlug})`,
		"Auto-learning: when you verify a non-obvious command/gotcha, lock an architectural decision, disprove a dead-end, or hit a real scar, call `mem_ep` so Mush remembers across sessions.",
	];

	if (m.planes.spirit.text) blocks.push(`## SPIRIT (System 1 worldview & scars)\n${m.planes.spirit.text}`);
	if (m.planes.mind.text) blocks.push(`## MIND (locked decisions & dead-ends)\n${m.planes.mind.text}`);
	if (m.planes.body.text) blocks.push(`## BODY (verified operational receipts)\n${m.planes.body.text}`);

	return blocks.join("\n\n");
}

function fmtBytes(n: number): string {
	return n < 1024 ? `${n}B` : `${(n / 1024).toFixed(1)}KB`;
}

export default function memoryExtension(pi: ExtensionAPI) {
	const updateMemStatus = (ctx: { cwd: string; ui: { setStatus: (id: string, text?: string) => void } }) => {
		const m = composeMemory(ctx.cwd);
		const worst = worstHealth([
			m.planes.spirit.health,
			m.planes.mind.health,
			m.planes.body.health,
			m.pendingHealth,
		]);
		if (m.pendingEpisodes.length > 0 || worst !== "green") {
			ctx.ui.setStatus("mem", `mem:${m.pendingEpisodes.length}ep[${worst[0]?.toUpperCase()}]`);
		} else {
			ctx.ui.setStatus("mem", undefined);
		}
	};

	pi.on("session_start", (_event, ctx) => updateMemStatus(ctx));
	pi.on("turn_end", (_event, ctx) => updateMemStatus(ctx));

	// Auto-learning tool: mem_ep
	pi.registerTool({
		name: "mem_ep",
		label: "Log Memory Episode",
		description:
			"Record raw high-salience evidence (verified command/receipt, locked decision, dead-end, war story/scar, or follow-up) into unified log.jsonl. Episodes are evidence, not durable memory; use /mem admit + rub_eval('admit-memory', 'admit', ...) + mem_admit to promote.",
		parameters: Type.Object({
			kind: StringEnum(["receipt", "decision", "dead-end", "scar", "followup"] as const),
			summary: Type.String({ description: "Concise 1-2 line summary of what happened or was verified" }),
			evidence: Type.String({ description: "Concrete proof: command output, file:line, commit hash, or operator directive" }),
			scope: Type.Optional(StringEnum(["project", "global"] as const, { description: "Default: project" })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const { episode, filePath } = appendEpisode(ctx.cwd, {
				kind: params.kind,
				summary: params.summary,
				evidence: params.evidence,
				scope: params.scope,
			});
			updateMemStatus(ctx);
			return {
				content: [
					{
						type: "text",
						text: `logged [${episode.id}] (${episode.origin}/${episode.kind}) -> ${filePath}`,
					},
				],
				details: episode,
			};
		},
	});

	// Non-optional rubric-gated admission tool: mem_admit
	pi.registerTool({
		name: "mem_admit",
		label: "Admit Episode to Memory",
		description:
			"Promote or reject a pending episode in log.jsonl into body.md, mind.md, or spirit.md. NON-OPTIONAL GATE: requires a verified decisionId returned by rub_eval('admit-memory', 'admit', ...). Refuses RED planes until compressed.",
		parameters: Type.Object({
			episodeId: Type.String({ description: "Episode id (e.g. ep_a1b2c3d4)" }),
			decisionId: Type.String({ description: "Verified decisionId from rub_eval('admit-memory', 'admit', ...)" }),
			entry: Type.Optional(Type.String({ description: "Tight markdown bullet to append (required when admitting)" })),
			scope: Type.Optional(StringEnum(["project", "global"] as const, { description: "Default: project" })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			try {
				const res = admitEpisodeWithDecision(ctx.cwd, {
					episodeId: params.episodeId,
					decisionId: params.decisionId,
					entry: params.entry,
					scope: params.scope,
				});
				updateMemStatus(ctx);
				const msg =
					res.action === "reject"
						? `episode ${params.episodeId} rejected via ${params.decisionId}`
						: `episode ${params.episodeId} -> ${res.action} (${res.filePath}) [${res.planeHealth?.toUpperCase()}]`;
				return {
					content: [{ type: "text", text: msg }],
					details: res,
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return {
					content: [{ type: "text", text: msg }],
					details: { error: msg },
					isError: true,
				};
			}
		},
	});

	// Inject composed triad memory (spirit -> mind -> body) on every turn (strictly cache-stable)
	pi.on("before_agent_start", (event, ctx) => {
		const m = composeMemory(ctx.cwd);
		event.systemPromptOptions.sections["mush-memory"] = buildMemoryPromptSection(m);
	});

	// Log compaction boundary as an episode so history is preserved in git even across compaction
	pi.on("session_before_compact", async (event, ctx) => {
		try {
			appendEpisode(ctx.cwd, {
				kind: "followup",
				summary: `Session compacted (${event.reason}, ${event.preparation.tokensBefore} tokens before)`,
				evidence: `compaction boundary at ${new Date().toISOString()}`,
				scope: "project",
			});
		} catch {
			// Never block compaction on episode IO
		}
		return undefined;
	});

	// /mem — unified short-word memory command (/mem [ls | add <ep|body|mind|spirit> [@global] <note> | admit])
	pi.registerCommand("mem", {
		description: "Memory: /mem [ls | add <ep|body|mind|spirit> [@global] <note> | admit]",
		handler: async (args, ctx) => {
			const raw = args.trim();
			const [verb, ...rest] = raw ? raw.split(/\s+/) : ["ls"];

			if (!raw || verb === "ls") {
				const m = composeMemory(ctx.cwd);
				const lines = [
					`MUSH MEMORY (${m.resolved.repoSlug})`,
					`  write target: ${m.resolved.writeTarget.dir}`,
					`  layers:       ${m.resolved.layers.map((l) => `${l.kind}:${l.dir}`).join("\n                ")}`,
					`  spirit:       ${fmtBytes(m.planes.spirit.bytes)} / ${fmtBytes(LIMITS.spirit.yellow)}y ${fmtBytes(LIMITS.spirit.red)}r [${m.planes.spirit.health.toUpperCase()}]`,
					`  mind:         ${fmtBytes(m.planes.mind.bytes)} / ${fmtBytes(LIMITS.mind.yellow)}y ${fmtBytes(LIMITS.mind.red)}r [${m.planes.mind.health.toUpperCase()}]`,
					`  body:         ${fmtBytes(m.planes.body.bytes)} / ${fmtBytes(LIMITS.body.yellow)}y ${fmtBytes(LIMITS.body.red)}r [${m.planes.body.health.toUpperCase()}]`,
					`  pending eps:  ${m.pendingEpisodes.length} / ${LIMITS.pendingEpisodes.yellow}y ${LIMITS.pendingEpisodes.red}r [${m.pendingHealth.toUpperCase()}]`,
				];
				const worst = worstHealth([
					m.planes.spirit.health,
					m.planes.mind.health,
					m.planes.body.health,
					m.pendingHealth,
				]);
				ctx.ui.notify(lines.join("\n"), healthToNotifyLevel(worst));
				return;
			}

			if (verb === "admit") {
				const m = composeMemory(ctx.cwd);
				if (m.pendingEpisodes.length === 0) {
					ctx.ui.notify("mem admit: no pending episodes", "info");
					return;
				}
				const list = m.pendingEpisodes
					.map((e) => `- ${e.id} [${e.origin}/${e.kind}] ${e.summary} (evidence: ${e.evidence})`)
					.join("\n");
				pi.sendUserMessage(
					[
						`[RUBRIC-GATED MEMORY ADMISSION] Review these ${m.pendingEpisodes.length} pending episode(s):`,
						list,
						"",
						"For each episode:",
						"1. Call `rub_eval` with rubric='admit-memory', decision='admit', and cited facts.",
						"2. Call `mem_admit` with the episodeId, returned decisionId, and concise bullet entry (when admitting).",
						"Report a tight table of episodeId | decisionId | action.",
					].join("\n"),
				);
				return;
			}

			if (verb === "add") {
				const target = rest[0]?.toLowerCase();
				const payload = rest.slice(1).join(" ").trim();
				if (!target || !payload) {
					ctx.ui.notify("usage: /mem add <ep|body|mind|spirit> [@global] <note>", "warning");
					return;
				}
				const isGlobal = payload.startsWith("@global ");
				const entry = isGlobal ? payload.slice("@global ".length).trim() : payload;
				const scope = isGlobal ? "global" : "project";

				if (target === "ep") {
					const parts = entry.split(/\s+/);
					const validKinds: EpisodeKind[] = ["receipt", "decision", "dead-end", "scar", "followup"];
					const kind = validKinds.includes(parts[0] as EpisodeKind) ? (parts[0] as EpisodeKind) : "receipt";
					const summary = validKinds.includes(parts[0] as EpisodeKind) ? parts.slice(1).join(" ").trim() : entry;
					if (!summary) {
						ctx.ui.notify("usage: /mem add ep [@global] [receipt|decision|dead-end|scar|followup] <summary>", "warning");
						return;
					}
					const { episode } = appendEpisode(ctx.cwd, { kind, summary, evidence: "operator /mem add ep", scope });
					updateMemStatus(ctx);
					ctx.ui.notify(`logged [${episode.id}] (${episode.origin}/${kind})`, "info");
					return;
				}

				if (target === "body" || target === "mind" || target === "spirit") {
					const res = appendPlaneDirect(ctx.cwd, target, entry, { scope });
					updateMemStatus(ctx);
					ctx.ui.notify(
						`${target} updated (${fmtBytes(res.bytes)} [${res.health.toUpperCase()}]) -> ${res.filePath}`,
						healthToNotifyLevel(res.health),
					);
					return;
				}
			}

			ctx.ui.notify("usage: /mem [ls | add <ep|body|mind|spirit> [@global] <note> | admit]", "warning");
		},
	});
}
