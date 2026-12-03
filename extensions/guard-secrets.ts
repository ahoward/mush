/**
 * guard-secrets — PreToolUse enforcement ported from ahoward/me/.claude/hooks/guard-secrets.rb
 *
 * Threat model: accidental leakage (cat/env/echo for "debugging").
 * Secrets are consumed by reference (child process reads its own env), never by value.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SECRET_FILE =
	/(^|[/\s'"=])\.envrc\b|(^|[/\s'"=])\.env(\.\w+)?(\b|$)|\/?secrets?\/|\.secret\b|refresh_token|\.pem\b|\.p12\b|\.pfx\b|id_rsa\b|id_ed25519\b|\/\.aws\/|\/\.ssh\//i;

const SECRET_VAR =
	/\$\{?\s*(XENV_KEY|GEMINI_API_KEY|GOOGLE_[A-Z0-9_]+|[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PASSWD|APIKEY)[A-Z0-9_]*|[A-Z0-9_]*API[_-]?KEY[A-Z0-9_]*|[A-Z0-9_]+_KEY)\b/i;

const ENV_DUMPS: RegExp[] = [
	/\bprintenv\b/,
	/(^|[;&|`]|\$\()\s*env\s*($|\||>|&)/,
	/(^|[;&|`]|\$\()\s*env(\s+-\S+)*\s*\|/,
	/(^|[;&|`]|\$\()\s*set\s*($|\|)/,
	/(^|[;&|`]|\$\()\s*export\s*($|\|)/,
	/\bexport\s+-p\b/,
	/\b(declare|typeset)\s+-\S*[pxX]/,
	/process\.env|os\.environ|\bENV\s*\[|\bENV\.fetch|%ENV\b|\$ENV\{|\bgetenv\s*\(/,
];

const READERS =
	/\b(cat|bat|tac|nl|less|more|head|tail|xxd|od|strings|hexdump|base64|gpg|openssl|cp|mv|scp|rsync|curl|wget|source)\b|(^|\s)\.\s/;

function blockReason(detail: string): { block: true; reason: string } {
	return {
		block: true,
		reason: `guard-secrets: BLOCKED — ${detail}. Secrets are consumed by reference (a child process reads them from its own env); never printed or read.`,
	};
}

export default function guardSecretsExtension(pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		const input = event.input as Record<string, unknown>;

		if (event.toolName === "bash") {
			const cmd = String(input.command ?? "");
			if (ENV_DUMPS.some((re) => re.test(cmd))) {
				if (ctx.hasUI) ctx.ui.notify("guard-secrets: blocked env dump", "warning");
				return blockReason("dumps the environment");
			}
			if (SECRET_VAR.test(cmd)) {
				if (ctx.hasUI) ctx.ui.notify("guard-secrets: blocked secret var expansion", "warning");
				return blockReason("expands a secret env var onto the command");
			}
			if (SECRET_FILE.test(cmd) && READERS.test(cmd)) {
				if (ctx.hasUI) ctx.ui.notify("guard-secrets: blocked plaintext secret file read", "warning");
				return blockReason("reads a plaintext secret file");
			}
		}

		if (event.toolName === "read" || event.toolName === "edit" || event.toolName === "write") {
			const target = String(input.path ?? "");
			if (SECRET_FILE.test(target)) {
				if (ctx.hasUI) ctx.ui.notify(`guard-secrets: blocked ${event.toolName} on ${target}`, "warning");
				return blockReason(`targets a plaintext secret file (${target})`);
			}
		}

		return undefined;
	});
}
