/**
 * log — Unified append-only JSONL event stream (log.jsonl) for Mush
 *
 * One stream per memory layer (<layer>/log.jsonl) holding:
 *   - ep         raw episode evidence (replaces episodes.jsonl)
 *   - ep_status  append-only admission/rejection transition (no full-file rewrites!)
 *   - dec        deterministic rubric decision record (replaces decisions.jsonl; survives /reload!)
 *   - fly        autopilot mission step/completion/bail events
 *   - turn       session turn stats (future #4 folds / #5 web)
 *
 * Backward compatible: readLayerLog() also folds in any legacy episodes.jsonl / decisions.jsonl
 * so existing ~/gh/ahoward/mush-memory data keeps working seamlessly.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { commitMemoryFiles, ensureMemoryGitRepo, type MemoryLayerRef } from "./roots.ts";

export type LogKind = "ep" | "ep_status" | "dec" | "fly" | "turn";

export interface EpisodeRecord {
	kind: "ep";
	id: string;
	ts: string;
	origin: string;
	epKind: "receipt" | "decision" | "dead-end" | "scar" | "followup";
	summary: string;
	evidence: string;
}

export interface EpisodeStatusRecord {
	kind: "ep_status";
	id: string;
	ts: string;
	origin: string;
	episodeId: string;
	status: "admitted" | "rejected";
	decisionId: string;
}

export interface DecisionRecord {
	kind: "dec";
	id: string; // decisionId (dec_xxxxxxxx)
	ts: string;
	origin: string;
	rubric: string;
	decision: string;
	outputCol: string;
	hit: "first" | "all";
	result: string | string[];
	matchedRows: number[];
	facts: Record<string, string>;
	evidence: Record<string, string>;
}

export interface FlyRecord {
	kind: "fly";
	id: string;
	ts: string;
	origin: string;
	rubric: string;
	goal: string;
	step: number;
	event: "start" | "step" | "pause" | "complete" | "bail";
	decisionId?: string;
	detail?: string;
}

export interface TurnRecord {
	kind: "turn";
	id: string;
	ts: string;
	origin: string;
	summary: string;
	tools?: number;
	tokens?: number;
	lines?: number;
}

export type LogRecord = EpisodeRecord | EpisodeStatusRecord | DecisionRecord | FlyRecord | TurnRecord;

export function makeId(prefix: string): string {
	return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

function readJsonlRaw(filePath: string): Record<string, unknown>[] {
	if (!fs.existsSync(filePath)) return [];
	const out: Record<string, unknown>[] = [];
	for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			out.push(JSON.parse(trimmed) as Record<string, unknown>);
		} catch {
			// Skip malformed lines
		}
	}
	return out;
}

/**
 * Read unified log.jsonl plus any legacy episodes.jsonl / decisions.jsonl in layerDir.
 */
export function readLayerLog(layerDir: string): LogRecord[] {
	const records: LogRecord[] = [];

	// Legacy episodes.jsonl (read-only compatibility)
	for (const raw of readJsonlRaw(path.join(layerDir, "episodes.jsonl"))) {
		if (typeof raw.id === "string" && typeof raw.summary === "string") {
			records.push({
				kind: "ep",
				id: raw.id,
				ts: String(raw.ts ?? ""),
				origin: String(raw.origin ?? "legacy"),
				epKind: (raw.kind as EpisodeRecord["epKind"]) || "receipt",
				summary: raw.summary,
				evidence: String(raw.evidence ?? ""),
			});
			if (raw.admitted === true || raw.admitted === "rejected") {
				records.push({
					kind: "ep_status",
					id: `st_legacy_${raw.id}`,
					ts: String(raw.ts ?? ""),
					origin: String(raw.origin ?? "legacy"),
					episodeId: raw.id,
					status: raw.admitted === true ? "admitted" : "rejected",
					decisionId: String(raw.decisionId ?? "legacy"),
				});
			}
		}
	}

	// Legacy decisions.jsonl (read-only compatibility)
	for (const raw of readJsonlRaw(path.join(layerDir, "decisions.jsonl"))) {
		if (typeof raw.decisionId === "string" && typeof raw.rubric === "string") {
			records.push({
				kind: "dec",
				id: raw.decisionId,
				ts: String(raw.ts ?? ""),
				origin: "global",
				rubric: raw.rubric,
				decision: String(raw.decision ?? ""),
				outputCol: String(raw.outputCol ?? ""),
				hit: raw.hit === "all" ? "all" : "first",
				result: raw.result as string | string[],
				matchedRows: Array.isArray(raw.matchedRows) ? (raw.matchedRows as number[]) : [],
				facts: (raw.facts as Record<string, string>) ?? {},
				evidence: (raw.evidence as Record<string, string>) ?? {},
			});
		}
	}

	// Canonical unified log.jsonl
	for (const raw of readJsonlRaw(path.join(layerDir, "log.jsonl"))) {
		if (typeof raw.kind === "string" && typeof raw.id === "string") {
			records.push(raw as unknown as LogRecord);
		}
	}

	return records;
}

export function appendLog(
	target: MemoryLayerRef,
	record: LogRecord,
	opts: { commitMsg?: string; commit?: boolean } = {},
): string {
	ensureMemoryGitRepo(target.gitRepo);
	fs.mkdirSync(target.dir, { recursive: true });
	const filePath = path.join(target.dir, "log.jsonl");
	fs.appendFileSync(filePath, JSON.stringify(record) + "\n", "utf8");
	if (opts.commit !== false) {
		commitMemoryFiles(target.gitRepo, [filePath], opts.commitMsg || `log(${record.kind}/${record.origin}): ${record.id}`);
	}
	return filePath;
}

export interface PendingEpisode {
	id: string;
	ts: string;
	origin: string;
	kind: EpisodeRecord["epKind"];
	summary: string;
	evidence: string;
	layerDir: string;
}

export function getPendingEpisodes(layerDirs: string[]): PendingEpisode[] {
	const episodes = new Map<string, PendingEpisode>();
	const resolvedIds = new Set<string>();

	for (const dir of layerDirs) {
		for (const rec of readLayerLog(dir)) {
			if (rec.kind === "ep") {
				if (!episodes.has(rec.id)) {
					episodes.set(rec.id, {
						id: rec.id,
						ts: rec.ts,
						origin: rec.origin,
						kind: rec.epKind,
						summary: rec.summary,
						evidence: rec.evidence,
						layerDir: dir,
					});
				}
			} else if (rec.kind === "ep_status") {
				resolvedIds.add(rec.episodeId);
			}
		}
	}

	return [...episodes.values()].filter((ep) => !resolvedIds.has(ep.id));
}

export function findDecisionInDirs(decisionId: string, layerDirs: string[]): DecisionRecord | undefined {
	for (const dir of layerDirs) {
		const recs = readLayerLog(dir);
		for (let i = recs.length - 1; i >= 0; i--) {
			const rec = recs[i]!;
			if (rec.kind === "dec" && rec.id === decisionId) {
				return rec;
			}
		}
	}
	return undefined;
}
