/**
 * xenv — Native, zero-dep read-only xenv v3/v4/v5 secrets plane for Mush
 *
 * - Pure node:crypto decryptor verified against ahoward/xenv/recipes/vectors/vectors.json
 * - Green / Yellow / Red vault status (sharp knife, no nanny blocking)
 * - Injects decrypted env + XENV_LOADED=<env> into bash child processes via spawnHook
 * - /xenv [env] inspects vault state & key names or selects env in multi-env repos
 */

import { createBashTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { healthToNotifyLevel, type OptionalHealth } from "../lib/status.ts";

export type Health = OptionalHealth;

export interface XenvState {
	level: OptionalHealth;
	vaultDir?: string;
	envs: string[];
	envName?: string;
	keys: string[];
	values: Record<string, string>;
	message: string;
}

const pbkdf2Cache = new Map<string, Buffer>();

function pbkdf2Master(passphrase: string, saltHex: string, iter: number): Buffer {
	const cacheKey = `${passphrase}\0${saltHex}\0${iter}`;
	let master = pbkdf2Cache.get(cacheKey);
	if (!master) {
		master = crypto.pbkdf2Sync(passphrase, Buffer.from(saltHex, "hex"), iter, 64, "sha256");
		pbkdf2Cache.set(cacheKey, master);
	}
	return master;
}

/**
 * Decrypt a single xenv v3 / v4 / v5 envelope line.
 * Byte-compatible with ahoward/xenv/recipes/vectors/vectors.json.
 */
export function decryptEnvelope(
	envelope: string,
	passphrase: string,
	v3Salt?: string,
	v3Iter?: number,
): Buffer {
	const parts = envelope.trim().split(":");
	if (parts[0] !== "xenv") throw new Error("envelope: not xenv");

	let saltHex: string;
	let iter: number;
	let ivHex: string;
	let ctHex: string;
	let macHex: string;
	let scope: string;
	let encKey: Buffer;
	let macKey: Buffer;

	if (parts[1] === "v3") {
		if (parts.length !== 5) throw new Error("envelope: wrong field count");
		if (!v3Salt || !v3Iter) throw new Error("envelope: v3 requires salt and iter");
		[, , ivHex, ctHex, macHex] = parts as [string, string, string, string, string];
		saltHex = v3Salt;
		iter = Number(v3Iter);
		scope = `v3:${ivHex}:${ctHex}`;
		const out = pbkdf2Master(passphrase, saltHex, iter);
		encKey = out.subarray(0, 32);
		macKey = out.subarray(32, 64);
	} else if (parts[1] === "v4") {
		if (parts.length !== 7) throw new Error("envelope: wrong field count");
		let iterStr: string;
		[, , saltHex, iterStr, ivHex, ctHex, macHex] = parts as [string, string, string, string, string, string, string];
		if (!/^[0-9a-f]{32}$/.test(saltHex)) throw new Error("envelope: bad salt");
		if (!/^[0-9]+$/.test(iterStr) || Number(iterStr) < 1 || Number(iterStr) > 10_000_000) {
			throw new Error("envelope: bad iter");
		}
		iter = Number(iterStr);
		scope = `v4:${saltHex}:${iterStr}:${ivHex}:${ctHex}`;
		const out = pbkdf2Master(passphrase, saltHex, iter);
		encKey = out.subarray(0, 32);
		macKey = out.subarray(32, 64);
	} else if (parts[1] === "v5") {
		if (parts.length !== 8) throw new Error("envelope: wrong field count");
		let iterStr: string;
		let valueSalt: string;
		[, , saltHex, iterStr, valueSalt, ivHex, ctHex, macHex] = parts as [
			string,
			string,
			string,
			string,
			string,
			string,
			string,
			string,
		];
		if (!/^[0-9a-f]{32}$/.test(saltHex) || !/^[0-9a-f]{32}$/.test(valueSalt)) {
			throw new Error("envelope: bad salt");
		}
		if (!/^[0-9]+$/.test(iterStr) || Number(iterStr) < 1 || Number(iterStr) > 10_000_000) {
			throw new Error("envelope: bad iter");
		}
		iter = Number(iterStr);
		const master = pbkdf2Master(passphrase, saltHex, iter);
		const okm = Buffer.from(
			crypto.hkdfSync("sha256", master, Buffer.from(valueSalt, "hex"), Buffer.from("xenv:v5"), 64),
		);
		encKey = okm.subarray(0, 32);
		macKey = okm.subarray(32, 64);
		scope = `v5:${saltHex}:${iterStr}:${valueSalt}:${ivHex}:${ctHex}`;
	} else {
		throw new Error(`envelope: unsupported version ${parts[1]}`);
	}

	if (ivHex.length !== 32 || macHex.length !== 64) throw new Error("envelope: wrong iv/mac length");
	if (!ctHex || ctHex.length % 32 !== 0) throw new Error("envelope: ct not block-aligned");
	if (!/^[0-9a-f]+$/.test(saltHex + ivHex + ctHex + macHex)) throw new Error("envelope: non-hex");

	const expected = crypto.createHmac("sha256", macKey).update(scope, "ascii").digest();
	const provided = Buffer.from(macHex, "hex");
	if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
		throw new Error("MAC verification failed");
	}
	const decipher = crypto.createDecipheriv("aes-256-cbc", encKey, Buffer.from(ivHex, "hex"));
	return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]);
}

/** Parse minimal YAML frontmatter (salt, iter) from xenv/envs/<env>/README.md for v3 vaults */
export function parseEnvReadme(readmePath: string): { salt?: string; iter?: number } {
	if (!fs.existsSync(readmePath)) return {};
	const text = fs.readFileSync(readmePath, "utf8");
	const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!m) return {};
	let salt: string | undefined;
	let iter: number | undefined;
	for (const line of m[1]!.split(/\r?\n/)) {
		const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*['"]?([^'"#\s]+)['"]?/);
		if (!kv) continue;
		if (kv[1] === "salt") salt = kv[2];
		if (kv[1] === "iter") iter = Number(kv[2]);
	}
	return { salt, iter };
}

/** Walk up from startDir looking for xenv/envs/, stopping at git root, $HOME, or stopDir */
export function findVault(startDir: string, stopDir?: string): string | undefined {
	const home = path.resolve(os.homedir());
	const boundary = stopDir ? path.resolve(stopDir) : undefined;
	let dir = path.resolve(startDir);
	while (true) {
		const envsDir = path.join(dir, "xenv", "envs");
		if (fs.existsSync(envsDir) && fs.statSync(envsDir).isDirectory()) {
			return path.join(dir, "xenv");
		}
		// Never escape past a git repository root or explicit boundary
		if (dir === boundary || dir === home || dir === path.dirname(dir)) return undefined;
		if (fs.existsSync(path.join(dir, ".git"))) return undefined;
		dir = path.dirname(dir);
	}
}

function listEnvs(vaultDir: string): string[] {
	const envsDir = path.join(vaultDir, "envs");
	if (!fs.existsSync(envsDir)) return [];
	return fs
		.readdirSync(envsDir, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name)
		.sort();
}

function listKeyNames(envDir: string): string[] {
	if (!fs.existsSync(envDir)) return [];
	return fs
		.readdirSync(envDir)
		.filter((f) => f.endsWith(".value.enc"))
		.map((f) => f.slice(0, -".value.enc".length))
		.sort();
}

function resolvePassphrase(envName: string, env: NodeJS.ProcessEnv): string | undefined {
	const specific = `XENV_KEY_${envName.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
	return env[specific] || env.XENV_KEY;
}

export function loadVault(
	cwd: string,
	opts: { explicitEnv?: string; env?: NodeJS.ProcessEnv } = {},
): XenvState {
	const envMap = opts.env ?? process.env;
	const vaultDir = findVault(cwd);
	if (!vaultDir) {
		return { level: "none", envs: [], keys: [], values: {}, message: "no xenv/ vault detected" };
	}

	const envs = listEnvs(vaultDir);
	if (envs.length === 0) {
		return {
			level: "yellow",
			vaultDir,
			envs: [],
			keys: [],
			values: {},
			message: `xenv vault at ${vaultDir} has no envs`,
		};
	}

	const chosen = opts.explicitEnv || envMap.XENV_ENV || (envs.length === 1 ? envs[0] : undefined);
	if (!chosen) {
		return {
			level: "yellow",
			vaultDir,
			envs,
			keys: [],
			values: {},
			message: `multi-env vault (${envs.join(", ")}) — set XENV_ENV or run /xenv <env>`,
		};
	}

	if (!envs.includes(chosen)) {
		return {
			level: "red",
			vaultDir,
			envs,
			envName: chosen,
			keys: [],
			values: {},
			message: `env "@${chosen}" not found (available: ${envs.join(", ")})`,
		};
	}

	const envDir = path.join(vaultDir, "envs", chosen);
	const keys = listKeyNames(envDir);
	const passphrase = resolvePassphrase(chosen, envMap);
	if (!passphrase) {
		const specific = `XENV_KEY_${chosen.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
		return {
			level: "yellow",
			vaultDir,
			envs,
			envName: chosen,
			keys,
			values: {},
			message: `vault @${chosen} (${keys.length} keys) — passphrase unset (${specific} or XENV_KEY)`,
		};
	}

	const { salt, iter } = parseEnvReadme(path.join(envDir, "README.md"));
	const values: Record<string, string> = {};
	try {
		for (const key of keys) {
			const raw = fs.readFileSync(path.join(envDir, `${key}.value.enc`), "utf8");
			values[key] = decryptEnvelope(raw, passphrase, salt, iter).toString("utf8");
		}
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		return {
			level: "red",
			vaultDir,
			envs,
			envName: chosen,
			keys,
			values: {},
			message: `vault @${chosen} decrypt failed: ${detail}`,
		};
	}

	return {
		level: "green",
		vaultDir,
		envs,
		envName: chosen,
		keys,
		values,
		message: `@${chosen} loaded (${keys.length} keys)`,
	};
}

export default function xenvExtension(pi: ExtensionAPI) {
	let explicitEnv: string | undefined;
	let state: XenvState = { level: "none", envs: [], keys: [], values: {}, message: "not loaded" };

	const refresh = (cwd: string) => {
		state = loadVault(cwd, { explicitEnv });
		return state;
	};

	// Register bash tool with spawnHook injecting live decrypted xenv values by reference
	const bashTool = createBashTool(process.cwd(), {
		spawnHook: ({ command, cwd, env }) => {
			const current = state.level === "green" ? state : refresh(cwd);
			if (current.level === "green" && current.envName) {
				return {
					command,
					cwd,
					env: { ...env, ...current.values, XENV_LOADED: current.envName },
				};
			}
			return { command, cwd, env };
		},
	});

	pi.registerTool({
		...bashTool,
		execute: async (id, params, signal, onUpdate, _ctx) => {
			return bashTool.execute(id, params, signal, onUpdate);
		},
	});

	pi.on("session_start", (_event, ctx) => {
		const s = refresh(ctx.cwd);
		if (s.level === "green") {
			ctx.ui.setStatus("xenv", `xenv:@${s.envName} [green]`);
		} else if (s.level === "yellow") {
			ctx.ui.setStatus("xenv", `xenv [yellow]`);
			if (ctx.hasUI) ctx.ui.notify(`xenv [yellow]: ${s.message}`, "warning");
		} else if (s.level === "red") {
			ctx.ui.setStatus("xenv", `xenv [red]`);
			if (ctx.hasUI) ctx.ui.notify(`xenv [red]: ${s.message}`, "error");
		} else {
			ctx.ui.setStatus("xenv", undefined);
		}
	});

	pi.on("before_agent_start", (event, ctx) => {
		const s = refresh(ctx.cwd);
		if (s.level === "none") {
			delete event.systemPromptOptions.sections["mush-xenv"];
			return;
		}
		const lines = [
			`Status: ${s.level.toUpperCase()} — ${s.message}`,
			`Vault: ${s.vaultDir}`,
			`Envs: ${s.envs.join(", ")}`,
		];
		if (s.keys.length > 0) {
			lines.push(`Keys (${s.envName}): ${s.keys.join(", ")}`);
		}
		if (s.level === "green") {
			lines.push(`Injected automatically into bash child env (XENV_LOADED=${s.envName}).`);
		}
		event.systemPromptOptions.sections["mush-xenv"] = lines.join("\n");
	});

	pi.registerCommand("env", {
		description: "Secrets (xenv): /env [name] to inspect vault status/keys or select env",
		handler: async (args, ctx) => {
			const arg = args.trim().replace(/^@/, "");
			if (arg) {
				explicitEnv = arg;
			}
			const s = refresh(ctx.cwd);
			if (s.level === "green") ctx.ui.setStatus("xenv", `xenv:@${s.envName} [green]`);
			else if (s.level === "yellow") ctx.ui.setStatus("xenv", `xenv [yellow]`);
			else if (s.level === "red") ctx.ui.setStatus("xenv", `xenv [red]`);
			else ctx.ui.setStatus("xenv", undefined);

			const out = [
				`xenv [${s.level.toUpperCase()}]: ${s.message}`,
				s.vaultDir ? `  vault: ${s.vaultDir}` : null,
				s.envs.length ? `  envs:  ${s.envs.join(", ")}` : null,
				s.keys.length ? `  keys:  ${s.keys.join(", ")}` : null,
			]
				.filter(Boolean)
				.join("\n");
			ctx.ui.notify(out, healthToNotifyLevel(s.level));
		},
	});
}
