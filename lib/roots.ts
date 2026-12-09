/**
 * roots — Single layer & git-data-repo resolver for Mush (memory, rubrics, logs)
 *
 * Guarantees:
 * - Code repos stay spotless (NEVER writes into <repo>/.mush/).
 * - One consistent outer -> inner resolution everywhere:
 *     built-in (<mush>) -> global ($MUSH_MEMORY/global) -> project (sibling <repo>-memory OR $MUSH_MEMORY/repos/<slug>)
 * - Dedicated git helpers (ensureMemoryGitRepo, commitMemoryFiles) shared across all writers.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MUSH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface RepoIdentity {
	gitRoot?: string;
	repoSlug: string;
	repoBase: string;
}

export interface MemoryLayerRef {
	kind: "global" | "project";
	dir: string;
	gitRepo: string;
	isSibling?: boolean;
}

export interface ResolvedRoots {
	mushRoot: string;
	memRoot: string;
	gitRoot?: string;
	repoSlug: string;
	repoBase: string;
	global: MemoryLayerRef;
	project: MemoryLayerRef;
	/** Ordered outer -> inner memory layers ([global, project]) */
	memoryLayers: MemoryLayerRef[];
	/** Ordered outer -> inner rubric search directories (only existing dirs when filtered) */
	rubricDirs: string[];
}

export function getDefaultMemoryRoot(): string {
	return process.env.MUSH_MEMORY || path.join(os.homedir(), "gh/ahoward/mush-memory");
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

export function detectRepoIdentity(cwd: string): RepoIdentity {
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

export function resolveRoots(
	cwd: string,
	opts: { memRoot?: string; mushRoot?: string } = {},
): ResolvedRoots {
	const mushRoot = path.resolve(opts.mushRoot ?? MUSH_ROOT);
	const memRoot = path.resolve(opts.memRoot ?? getDefaultMemoryRoot());
	const { gitRoot, repoSlug, repoBase } = detectRepoIdentity(cwd);

	const globalLayer: MemoryLayerRef = {
		kind: "global",
		dir: path.join(memRoot, "global"),
		gitRepo: memRoot,
	};

	// Project layer: dedicated sibling <repo>-memory if present, else central $MUSH_MEMORY/repos/<slug>
	const projectBase = gitRoot || path.resolve(cwd);
	const siblingDir = path.join(path.dirname(projectBase), `${repoBase}-memory`);
	const hasSibling =
		siblingDir !== memRoot && fs.existsSync(siblingDir) && fs.statSync(siblingDir).isDirectory();

	const projectLayer: MemoryLayerRef = hasSibling
		? { kind: "project", dir: siblingDir, gitRepo: siblingDir, isSibling: true }
		: { kind: "project", dir: path.join(memRoot, "repos", repoSlug), gitRepo: memRoot, isSibling: false };

	const rubricDirs = [
		path.join(mushRoot, "rubrics"),
		path.join(globalLayer.dir, "rubrics"),
		path.join(globalLayer.dir, "rubrics", "tmp"),
		path.join(projectLayer.dir, "rubrics"),
	];

	return {
		mushRoot,
		memRoot,
		gitRoot,
		repoSlug,
		repoBase,
		global: globalLayer,
		project: projectLayer,
		memoryLayers: [globalLayer, projectLayer],
		rubricDirs,
	};
}

export function ensureMemoryGitRepo(repoDir: string) {
	fs.mkdirSync(repoDir, { recursive: true });
	const gitignorePath = path.join(repoDir, ".gitignore");
	if (!fs.existsSync(gitignorePath)) {
		fs.writeFileSync(
			gitignorePath,
			"# Derived SQLite + vector indexes & local blobs (rebuildable/synced separately)\nbrane.db*\n*.db\n*.db-wal\n*.db-shm\n*.sqlite*\nblobs/\n",
			"utf8",
		);
	}
	if (!fs.existsSync(path.join(repoDir, ".git"))) {
		runGit(repoDir, ["init", "-q"]);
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
