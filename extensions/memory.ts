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
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";
import { getRecordedDecision } from "./rubrics.ts";

export type Plane = "spirit" | "mind" | "body";
export type EpisodeKind = "receipt" | "decision" | "dead-end" | "scar" | "followup";
export type Health = "green" | "yellow" | "red";

export interface Threshold {
	yellow: number;
	red: number;
}

export const LIMITS: Record<Plane | "pendingEpisodes", Threshold> = {
	spirit: { yellow: 8 * 1024, red: 16 * 1024 },
	mind: { yellow: 16 * 1024, red: 32 * 1024 },
	body: { yellow: 16 * 1024, red: 32 * 1024 },
	pendingEpisodes: { yellow: 25, red: 50 },
};

export function healthOf(value: number, limit: Threshold): Health {
	if (value >= limit.red) return "red";
	if (value >= limit.yellow) return "yellow";
	return "green";
}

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

export interface MemoryLayer {
	kind: "global" | "central-project" | "sibling-project" | "repo-local";
	dir: string;
	gitRepo?: string;
}

export interface ResolvedMemory {
	memRoot: string;
	repoSlug: string;
	layers: MemoryLayer[];
	writeTarget: { dir: string; gitRepo: string };
	globalTarget: { dir: string; gitRepo: string };
}

export interface ComposedMemory {
	resolved: ResolvedMemory;
	planes: Record<Plane, { text: string; bytes: number; health: Health }>;
	pendingEpisodes: Episode[];
	pendingHealth: Health;
}

function runGit(cwd: string, args: string[]): string | null {
	try {
		return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] })
			.toString("utf8")
			.trim();
	} catch {
		return null;
	}
}

export function detectRepoIdentity(cwd: string): { gitRoot?: string; repoSlug: string; repoBase: string } {
	const gitRoot = runGit(cwd, ["rev-parse", "--show-toplevel"]) || undefined;
	const baseDir = gitRoot || path.resolve(cwd);
	const repoBase = path.basename(baseDir);

	if (gitRoot) {
		const remote = runGit(gitRoot, ["remote", "get-url", "origin"]);
		if (remote) {
			const m = remote.match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?$/);
			if (m) {
				return { gitRoot, repoSlug: `${m[1]}/${m[2]}`, repoBase: m[2]! };
			}
		}
	}
	return { gitRoot, repoSlug: `local/${repoBase}`, repoBase };
}

export function resolveMemoryLayers(
	cwd: string,
	memRoot = process.env.MUSH_MEMORY || path.join(os.homedir(), "gh/ahoward/mush-memory"),
): ResolvedMemory {
	const resolvedMemRoot = path.resolve(memRoot);
	const { gitRoot, repoSlug, repoBase } = detectRepoIdentity(cwd);

	const globalDir = path.join(resolvedMemRoot, "global");
	const centralProjDir = path.join(resolvedMemRoot, "repos", repoSlug);

	const layers: MemoryLayer[] = [
		{ kind: "global", dir: globalDir, gitRepo: resolvedMemRoot },
		{ kind: "central-project", dir: centralProjDir, gitRepo: resolvedMemRoot },
	];

	let writeTarget = { dir: centralProjDir, gitRepo: resolvedMemRoot };

	// Optional dedicated sibling <project>-memory repo next to the project root
	const projectBase = gitRoot || path.resolve(cwd);
	const siblingDir = path.join(path.dirname(projectBase), `${repoBase}-memory`);
	if (siblingDir !== resolvedMemRoot && fs.existsSync(siblingDir) && fs.statSync(siblingDir).isDirectory()) {
		layers.push({ kind: "sibling-project", dir: siblingDir, gitRepo: siblingDir });
		writeTarget = { dir: siblingDir, gitRepo: siblingDir };
	}

	// Optional repo-local .mush/ shared overrides (read-only layer)
	const repoLocalDir = path.join(projectBase, ".mush");
	if (fs.existsSync(repoLocalDir) && fs.statSync(repoLocalDir).isDirectory()) {
		layers.push({ kind: "repo-local", dir: repoLocalDir });
	}

	return {
		memRoot: resolvedMemRoot,
		repoSlug,
		layers,
		writeTarget,
		globalTarget: { dir: globalDir, gitRepo: resolvedMemRoot },
	};
}

export function ensureMemoryGitRepo(repoDir: string) {
	fs.mkdirSync(repoDir, { recursive: true });
	const gitignorePath = path.join(repoDir, ".gitignore");
	if (!fs.existsSync(gitignorePath)) {
		fs.writeFileSync(
			gitignorePath,
			"# Derived Phase 3 SQLite + vector indexes (rebuildable from git)\nbrane.db*\n*.db\n*.db-wal\n*.db-shm\n*.sqlite*\n",
			"utf8",
		);
	}
	if (!fs.existsSync(path.join(repoDir, ".git"))) {
		runGit(repoDir, ["init", "-q"]);
		// Ensure local identity exists even in clean CI/temp environments
		if (!runGit(repoDir, ["config", "user.name"])) {
			runGit(repoDir, ["config", "user.name", "mush"]);
		}
		if (!runGit(repoDir, ["config", "user.email"])) {
			runGit(repoDir, ["config", "user.email", "mush@local"]);
		}
		runGit(repoDir, ["add", ".gitignore"]);
		runGit(repoDir, ["commit", "-q", "-m", "init mush memory data repo"]);
	}
}

export function commitMemoryFiles(repoDir: string, absPaths: string[], message: string) {
	ensureMemoryGitRepo(repoDir);
	const rels = absPaths.map((p) => path.relative(repoDir, p)).filter((r) => !r.startsWith(".."));
	if (rels.length === 0) return;
	runGit(repoDir, ["add", "--", ...rels]);
	const status = runGit(repoDir, ["status", "--porcelain", "--", ...rels]);
	if (status) {
		runGit(repoDir, ["commit", "-q", "-m", message, "--", ...rels]);
	}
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
		for (const layer of resolved.layers) {
			const content = readPlaneFromLayer(layer.dir, plane);
			if (content) {
				parts.push(`<!-- layer: ${layer.kind} (${layer.dir}) -->\n${content}`);
			}
		}
		const text = parts.join("\n\n");
		const bytes = Buffer.byteLength(text, "utf8");
		planes[plane] = { text, bytes, health: healthOf(bytes, LIMITS[plane]) };
	}

	// Collect pending episodes from active write target + global
	const seenIds = new Set<string>();
	const pendingEpisodes: Episode[] = [];
	for (const dir of [resolved.globalTarget.dir, resolved.writeTarget.dir]) {
		for (const ep of readEpisodesFile(dir)) {
			if (ep.admitted === false && !seenIds.has(ep.id)) {
				seenIds.add(ep.id);
				pendingEpisodes.push(ep);
			}
		}
	}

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
	const resolved = resolveMemoryLayers(cwd, memRoot);
	const target = input.scope === "global" ? resolved.globalTarget : resolved.writeTarget;
	ensureMemoryGitRepo(target.gitRepo);
	fs.mkdirSync(target.dir, { recursive: true });

	const episode: Episode = {
		id: `ep_${crypto.randomBytes(4).toString("hex")}`,
		ts: new Date().toISOString(),
		origin: input.scope === "global" ? "global" : resolved.repoSlug,
		kind: input.kind,
		summary: input.summary.trim(),
		evidence: input.evidence.trim(),
		admitted: false,
	};

	const filePath = path.join(target.dir, "episodes.jsonl");
	fs.appendFileSync(filePath, JSON.stringify(episode) + "\n", "utf8");
	commitMemoryFiles(target.gitRepo, [filePath], `episode(${episode.origin}/${episode.kind}): ${episode.summary.slice(0, 60)}`);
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

function markEpisodeStatus(dir: string, episodeId: string, status: true | "rejected", decisionId: string): string | null {
	const filePath = path.join(dir, "episodes.jsonl");
	if (!fs.existsSync(filePath)) return null;
	const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
	let updated = false;
	const nextLines = lines.map((line) => {
		try {
			const ep = JSON.parse(line) as Episode;
			if (ep.id === episodeId) {
				ep.admitted = status;
				ep.decisionId = decisionId;
				updated = true;
				return JSON.stringify(ep);
			}
		} catch {
			// keep line as-is
		}
		return line;
	});
	if (!updated) return null;
	fs.writeFileSync(filePath, nextLines.join("\n") + "\n", "utf8");
	return filePath;
}

/**
 * Non-optional rubric-gated admission:
 * Requires a live decisionId issued by eval_decision("admit-memory", "admit", ...).
 */
export function admitEpisodeWithDecision(
	cwd: string,
	params: { episodeId: string; decisionId: string; entry?: string; scope?: "project" | "global" },
	memRoot?: string,
): { action: string; filePath?: string; planeHealth?: Health } {
	const decision = getRecordedDecision(params.decisionId);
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
	const composed = composeMemory(cwd, memRoot);
	const target = params.scope === "global" ? composed.resolved.globalTarget : composed.resolved.writeTarget;

	if (action === "reject") {
		const epPath =
			markEpisodeStatus(target.dir, params.episodeId, "rejected", params.decisionId) ||
			markEpisodeStatus(composed.resolved.globalTarget.dir, params.episodeId, "rejected", params.decisionId);
		if (epPath) {
			const gitRepo = epPath.startsWith(composed.resolved.globalTarget.dir)
				? composed.resolved.globalTarget.gitRepo
				: target.gitRepo;
			commitMemoryFiles(gitRepo, [epPath], `reject(${params.episodeId}) via ${params.decisionId}`);
		}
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
	const header = fs.existsSync(planePath) ? "" : `# ${plane} (${params.scope === "global" ? "global" : composed.resolved.repoSlug})\n\n`;
	const bullet = text.startsWith("-") ? text : `- [${date}] ${text} (${params.decisionId})`;
	fs.appendFileSync(planePath, `${header}${bullet}\n`, "utf8");

	const epPath =
		markEpisodeStatus(target.dir, params.episodeId, true, params.decisionId) ||
		markEpisodeStatus(composed.resolved.globalTarget.dir, params.episodeId, true, params.decisionId);

	const toCommit = [planePath, ...(epPath ? [epPath] : [])];
	commitMemoryFiles(target.gitRepo, toCommit, `admit(${plane}/${params.episodeId}) via ${params.decisionId}`);

	const after = composeMemory(cwd, memRoot);
	return { action, filePath: planePath, planeHealth: after.planes[plane].health };
}

function fmtBytes(n: number): string {
	return n < 1024 ? `${n}B` : `${(n / 1024).toFixed(1)}KB`;
}

export default function memoryExtension(pi: ExtensionAPI) {
	// Auto-learning tool: log raw evidence to episodes.jsonl (auto-committed in data repo)
	pi.registerTool({
		name: "log_episode",
		label: "Log Memory Episode",
		description:
			"Record raw high-salience evidence (verified command/receipt, locked decision, dead-end, war story/scar, or follow-up) into the dedicated git memory repo's episodes.jsonl. Episodes are evidence, not durable memory; use /admit + eval_decision('admit-memory', 'admit', ...) + admit_memory to promote.",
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

	// Non-optional rubric-gated admission tool
	pi.registerTool({
		name: "admit_memory",
		label: "Admit Episode to Memory",
		description:
			"Promote or reject a pending episode in episodes.jsonl into body.md, mind.md, or spirit.md. NON-OPTIONAL GATE: requires a live decisionId returned by eval_decision('admit-memory', 'admit', ...). Refuses RED planes until compressed.",
		parameters: Type.Object({
			episodeId: Type.String({ description: "Episode id (e.g. ep_a1b2c3d4)" }),
			decisionId: Type.String({ description: "Verified decisionId from eval_decision('admit-memory', 'admit', ...)" }),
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

	// Inject composed triad memory (spirit -> mind -> body) on every turn (cache-stable)
	pi.on("before_agent_start", (event, ctx) => {
		const m = composeMemory(ctx.cwd);
		const blocks: string[] = [
			`Memory repo: ${m.resolved.writeTarget.dir} (repo: ${m.resolved.repoSlug}; pending episodes: ${m.pendingEpisodes.length} [${m.pendingHealth}])`,
			"Auto-learning: when you verify a non-obvious command/gotcha, lock an architectural decision, disprove a dead-end, or hit a real scar, call `log_episode` so Mush remembers across sessions.",
		];

		if (m.planes.spirit.text) blocks.push(`## SPIRIT (System 1 worldview & scars)\n${m.planes.spirit.text}`);
		if (m.planes.mind.text) blocks.push(`## MIND (locked decisions & dead-ends)\n${m.planes.mind.text}`);
		if (m.planes.body.text) blocks.push(`## BODY (verified operational receipts)\n${m.planes.body.text}`);

		event.systemPromptOptions.sections["mush-memory"] = blocks.join("\n\n");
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

	// /mem — inspect layers, green/yellow/red plane sizes, and pending episodes
	pi.registerCommand("mem", {
		description: "Show Mush triad memory layers, green/yellow/red sizes, and pending episodes",
		handler: async (_args, ctx) => {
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
			const worst = [m.planes.spirit.health, m.planes.mind.health, m.planes.body.health, m.pendingHealth].includes("red")
				? "error"
				: [m.planes.spirit.health, m.planes.mind.health, m.planes.body.health, m.pendingHealth].includes("yellow")
					? "warning"
					: "info";
			ctx.ui.notify(lines.join("\n"), worst);
		},
	});

	// /ep <kind> <summary> — manual raw episode log
	pi.registerCommand("ep", {
		description: "Log raw episode: /ep <receipt|decision|dead-end|scar|followup> <summary>",
		handler: async (args, ctx) => {
			const parts = args.trim().split(/\s+/);
			const rawKind = parts[0] as EpisodeKind | undefined;
			const validKinds: EpisodeKind[] = ["receipt", "decision", "dead-end", "scar", "followup"];
			let kind: EpisodeKind = "receipt";
			let summary = args.trim();
			if (rawKind && validKinds.includes(rawKind)) {
				kind = rawKind;
				summary = parts.slice(1).join(" ").trim();
			}
			if (!summary) {
				ctx.ui.notify("usage: /ep [receipt|decision|dead-end|scar|followup] <summary>", "warning");
				return;
			}
			const { episode } = appendEpisode(ctx.cwd, { kind, summary, evidence: "operator /ep" });
			ctx.ui.notify(`logged [${episode.id}] (${episode.origin}/${kind})`, "info");
		},
	});

	// Direct operator writes: /body, /mind, /spirit
	for (const plane of ["body", "mind", "spirit"] as const) {
		pi.registerCommand(plane, {
			description: `Append directly to ${plane}.md in active memory repo (prefix with @global for global layer)`,
			handler: async (args, ctx) => {
				const raw = args.trim();
				if (!raw) {
					ctx.ui.notify(`usage: /${plane} [@global] <note>`, "warning");
					return;
				}
				const isGlobal = raw.startsWith("@global ");
				const entry = isGlobal ? raw.slice("@global ".length).trim() : raw;
				const res = appendPlaneDirect(ctx.cwd, plane, entry, { scope: isGlobal ? "global" : "project" });
				ctx.ui.notify(
					`${plane} updated (${fmtBytes(res.bytes)} [${res.health.toUpperCase()}]) -> ${res.filePath}`,
					res.health === "red" ? "error" : res.health === "yellow" ? "warning" : "info",
				);
			},
		});
	}

	// /admit — trigger rubric-gated consolidation over pending episodes.jsonl
	pi.registerCommand("admit", {
		description: "Run rubric-gated admission over pending episodes.jsonl",
		handler: async (_args, ctx) => {
			const m = composeMemory(ctx.cwd);
			if (m.pendingEpisodes.length === 0) {
				ctx.ui.notify("admit: no pending episodes", "info");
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
					"1. Call `eval_decision` with rubric='admit-memory', decision='admit', and cited facts.",
					"2. Call `admit_memory` with the episodeId, returned decisionId, and concise bullet entry (when admitting).",
					"Report a tight table of episodeId | decisionId | action.",
				].join("\n"),
			);
		},
	});
}
