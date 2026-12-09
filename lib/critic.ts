/**
 * critic — Fresh parallel cross-model adversarial critic runner (Grok + Claude)
 *
 * Shared by /evolve (#11) and future Harness Composition (#9 3way).
 * Always deep: spawns BOTH `grok -p --model grok-4.6` and
 * `claude -p --tools "" --no-session-persistence` in parallel with zero shared session memory.
 * Strips XENV-injected secret keys from critic subprocess env to prevent accidental egress.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface CriticOutput {
	model: "grok" | "claude";
	exitCode: number;
	wallMs: number;
	outPath: string;
	bytes: number;
	sha256: string;
	text: string;
	error?: string;
}

export interface CriticRunResult {
	packetHash: string;
	packetPath: string;
	grok: CriticOutput;
	claude: CriticOutput;
	bothOk: boolean;
}

function sanitizedCriticEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	// Strip xenv-injected keys / passphrases so external critic CLIs only get their own auth
	delete env.XENV_KEY;
	delete env.XENV_LOADED;
	for (const k of Object.keys(env)) {
		if (k.startsWith("XENV_KEY_")) delete env[k];
	}
	return env;
}

function runSubprocess(
	cmd: string,
	args: string[],
	stdinText: string,
	timeoutMs: number,
): Promise<{ exitCode: number; stdout: string; stderr: string; wallMs: number }> {
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawn(cmd, args, {
			env: sanitizedCriticEnv(),
			stdio: ["pipe", "pipe", "pipe"],
			detached: true,
		});

		let stdout = "";
		let stderr = "";
		let settled = false;

		const timer = setTimeout(() => {
			if (!settled) {
				settled = true;
				try {
					if (child.pid) process.kill(-child.pid, "SIGTERM");
					else child.kill("SIGTERM");
				} catch {
					child.kill("SIGTERM");
				}
				resolve({
					exitCode: 124,
					stdout,
					stderr: stderr + `\ntimed out after ${timeoutMs}ms`,
					wallMs: Date.now() - started,
				});
			}
		}, timeoutMs);

		child.stdout.on("data", (d) => {
			stdout += d.toString("utf8");
		});
		child.stderr.on("data", (d) => {
			stderr += d.toString("utf8");
		});
		child.on("error", (err) => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				resolve({ exitCode: 127, stdout, stderr: err.message, wallMs: Date.now() - started });
			}
		});
		child.on("close", (code) => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				resolve({ exitCode: code ?? 1, stdout, stderr, wallMs: Date.now() - started });
			}
		});

		child.stdin.write(stdinText);
		child.stdin.end();
	});
}

/**
 * Run fresh parallel Grok (grok-4.6) + Claude (--tools "" --no-session-persistence) critics.
 * Saves packet + both outputs under outDir (e.g. ./tmp/mush/fly/latest/critics/).
 */
export async function runFreshCritics(
	packetMarkdown: string,
	outDir: string,
	opts: { label?: string; timeoutMs?: number; grokModel?: string } = {},
): Promise<CriticRunResult> {
	const timeoutMs = opts.timeoutMs ?? 180_000;
	const grokModel = opts.grokModel ?? "grok-4.6";
	const label = opts.label ?? "critic";

	fs.mkdirSync(outDir, { recursive: true });
	const packetPath = path.join(outDir, `${label}-packet.md`);
	fs.writeFileSync(packetPath, packetMarkdown, "utf8");
	const packetHash = crypto.createHash("sha256").update(packetMarkdown).digest("hex").slice(0, 12);

	const grokPrompt =
		"IMPORTANT: Answer strictly from the review packet below. Do NOT invoke tools or shell commands. Be brutal, concrete, terse.\n\n" +
		packetMarkdown;

	const [grokRes, claudeRes] = await Promise.all([
		runSubprocess("grok", ["-p", "--model", grokModel], grokPrompt, timeoutMs),
		runSubprocess("claude", ["-p", "--tools", "", "--no-session-persistence"], packetMarkdown, timeoutMs),
	]);

	const save = (model: "grok" | "claude", res: { exitCode: number; stdout: string; stderr: string; wallMs: number }): CriticOutput => {
		const outPath = path.join(outDir, `${label}-${model}.md`);
		fs.writeFileSync(outPath, res.stdout, "utf8");
		if (res.stderr.trim()) {
			fs.writeFileSync(path.join(outDir, `${label}-${model}.err`), res.stderr, "utf8");
		}
		const bytes = Buffer.byteLength(res.stdout, "utf8");
		const sha256 = crypto.createHash("sha256").update(res.stdout).digest("hex").slice(0, 12);
		return {
			model,
			exitCode: res.exitCode,
			wallMs: res.wallMs,
			outPath,
			bytes,
			sha256,
			text: res.stdout,
			error: res.exitCode !== 0 ? res.stderr.trim() || `exit ${res.exitCode}` : undefined,
		};
	};

	const grok = save("grok", grokRes);
	const claude = save("claude", claudeRes);
	const bothOk = grok.exitCode === 0 && grok.bytes > 0 && claude.exitCode === 0 && claude.bytes > 0;

	return { packetHash, packetPath, grok, claude, bothOk };
}
