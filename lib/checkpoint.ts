/**
 * checkpoint — Dual-repo clean-tree snapshot, tagging, rollback & baseline metrics
 *
 * Shared by /fly and /evolve so code repo + memory repo stay atomic across mutations.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ensureMemoryGitRepo, resolveRoots } from "./roots.ts";

export const GATE_PROTECTED_PATHS = [
	"rubrics/evolve.md",
	"tests/test-consistency.ts",
	"lib/checkpoint.ts",
	"lib/critic.ts",
	"extensions/evolve.ts",
];

export interface RepoMetrics {
	head: string;
	codeLoc: number;
	codeFiles: number;
	memoryHead: string;
}

export interface DualCheckpoint {
	tag: string;
	ts: string;
	codeRepo: string;
	memoryRepo: string;
	codeHead: string;
	memoryHead: string;
	baseline: RepoMetrics;
	rollbackCmd: string;
}

function runGit(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
		.toString("utf8")
		.trim();
}

export function isGitClean(repoDir: string): boolean {
	try {
		return runGit(repoDir, ["status", "--porcelain"]).length === 0;
	} catch {
		return false;
	}
}

export function getShortHead(repoDir: string): string {
	try {
		return runGit(repoDir, ["rev-parse", "--short", "HEAD"]);
	} catch {
		return "no-git";
	}
}

export function measureCodeMetrics(codeRepo: string): { codeLoc: number; codeFiles: number } {
	let codeLoc = 0;
	let codeFiles = 0;
	for (const sub of ["extensions", "lib"]) {
		const dir = path.join(codeRepo, sub);
		if (!fs.existsSync(dir)) continue;
		for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
			codeFiles++;
			const content = fs.readFileSync(path.join(dir, f), "utf8");
			codeLoc += content.split(/\r?\n/).length;
		}
	}
	return { codeLoc, codeFiles };
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function makeTag(prefix: string): string {
	const d = new Date();
	return `${prefix}-${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}-${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}`;
}

/**
 * Create an atomic dual-repo checkpoint tagging BOTH the code repo and its memory data repo.
 * Throws if either repository has uncommitted changes (when requireClean=true).
 */
export function createDualCheckpoint(
	cwd: string,
	opts: { prefix?: string; requireClean?: boolean; memRoot?: string } = {},
): DualCheckpoint {
	const roots = resolveRoots(cwd, { memRoot: opts.memRoot });
	const codeRepo = roots.gitRoot ?? path.resolve(cwd);
	const memoryRepo = roots.project.gitRepo;
	ensureMemoryGitRepo(memoryRepo);

	if (opts.requireClean !== false) {
		if (!isGitClean(codeRepo)) {
			throw new Error(`code repo has uncommitted changes (${codeRepo}); commit or stash before checkpointing`);
		}
		if (!isGitClean(memoryRepo)) {
			throw new Error(`memory repo has uncommitted changes (${memoryRepo}); commit or stash before checkpointing`);
		}
	}

	const tag = makeTag(opts.prefix ?? "pre-evolve");
	const codeHead = getShortHead(codeRepo);
	const memoryHead = getShortHead(memoryRepo);

	runGit(codeRepo, ["tag", "-f", tag, "HEAD"]);
	runGit(memoryRepo, ["tag", "-f", tag, "HEAD"]);

	const { codeLoc, codeFiles } = measureCodeMetrics(codeRepo);
	const rollbackCmd = `git -C ${codeRepo} reset --hard ${tag} && git -C ${memoryRepo} reset --hard ${tag}`;

	return {
		tag,
		ts: new Date().toISOString(),
		codeRepo,
		memoryRepo,
		codeHead,
		memoryHead,
		baseline: { head: codeHead, codeLoc, codeFiles, memoryHead },
		rollbackCmd,
	};
}

export function tagExists(repoDir: string, tag: string): boolean {
	try {
		runGit(repoDir, ["rev-parse", "--verify", `refs/tags/${tag}`]);
		return true;
	} catch {
		return false;
	}
}

export function changedFilesSince(codeRepo: string, ref: string): string[] {
	try {
		const committed = runGit(codeRepo, ["diff", "--name-only", ref, "HEAD"]);
		const unstaged = runGit(codeRepo, ["diff", "--name-only"]);
		const staged = runGit(codeRepo, ["diff", "--cached", "--name-only"]);
		const untracked = runGit(codeRepo, ["ls-files", "--others", "--exclude-standard"]);
		const set = new Set<string>();
		for (const chunk of [committed, unstaged, staged, untracked]) {
			for (const line of chunk.split(/\r?\n/)) {
				if (line.trim()) set.add(line.trim());
			}
		}
		return [...set].sort();
	} catch {
		return [];
	}
}

export function touchedGateFiles(codeRepo: string, ref: string): string[] {
	const changed = changedFilesSince(codeRepo, ref);
	return changed.filter((f) => GATE_PROTECTED_PATHS.includes(f));
}

export function readFileAtTag(codeRepo: string, tag: string, relPath: string): string | null {
	try {
		return runGit(codeRepo, ["show", `${tag}:${relPath}`]);
	} catch {
		return null;
	}
}
