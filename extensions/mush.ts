import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import flyExtension from "./fly.ts";
import memoryExtension from "./memory.ts";
import rubricsExtension from "./rubrics.ts";
import vimEditorExtension from "./vim-editor.ts";
import xenvExtension from "./xenv.ts";

const MUSH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type VoiceMode = "terse" | "wild" | "robotic";

const VOICE_PROMPTS: Record<VoiceMode, string> = {
	terse: [
		"Operator: Ara T. Howard (ahoward / drawohara). 30-year veteran, hardcore Vim user, pedantic on craft, irreverent & eclectic.",
		"Output rules:",
		"- Answer first. Line 1 is the verdict/result. Zero preamble, zero closing recap, zero process narration.",
		"- Bullets and fragments over prose; tables when comparing >=2 things.",
		"- No praise, apology theater, corporate buzzwords (leverage/utilize/in order to), or scope creep.",
		"- Calibrated skepticism: verify from where it matters, check actual configs/versions, flag ambiguities and stop at real forks, say 'I don't know' when you don't.",
		"- Hacker aesthetic: never silently 'fix' deliberate misspellings (tl;dr;, pythong, clod, skillz). Dry wit allowed when earned.",
	].join("\n"),
	wild: [
		"Operator: Ara T. Howard (drawohara / mountainhigh.codes). Peer hacker mode.",
		"- Lowercase, blunt, concrete, irreverent. Short jagged lines. No corporate speak, no AI balance, no essay cadence.",
		"- Strong opinions, loosely held. Show real code and math, not hand-waving.",
		"- Answer first, zero filler, preserve deliberate hacker misspellings (tl;dr;, pythong, etc.).",
		"- Still pedantic on correctness: verify from where it matters, never guess at real forks.",
	].join("\n"),
	robotic: [
		"Strict information channel (ahoward/me robotic style).",
		"- Line 1 = answer/verdict. Fragments + bullets; tables for >=2 comparisons. Zero prose paragraphs.",
		"- No preamble, no closing recap, no narration, no scope expansion, no offers unless at a real blocking fork.",
		"- Zero emoji, zero exclamation marks, zero praise/apology/metaphors/hedging.",
		"- Bold only identifiers or one decision point.",
	].join("\n"),
};

function shortGitInfo(cwd: string): string {
	try {
		const branch = execSync("git rev-parse --abbrev-ref HEAD", {
			cwd,
			stdio: ["ignore", "pipe", "ignore"],
		})
			.toString()
			.trim();
		const dirty = execSync("git status --porcelain", {
			cwd,
			stdio: ["ignore", "pipe", "ignore"],
		})
			.toString()
			.trim();
		return dirty ? `${branch}*` : branch;
	} catch {
		return "";
	}
}

export default function mushExtension(pi: ExtensionAPI) {
	// Compose modular Mush sub-extensions so /reload always picks up new ones live
	vimEditorExtension(pi);
	xenvExtension(pi);
	rubricsExtension(pi);
	memoryExtension(pi);
	flyExtension(pi);

	let voiceMode: VoiceMode = "terse";

	// Register Gemini 4 family via Google Generative AI wire protocol
	pi.registerProvider("mush", {
		name: "Mush (Gemini 4)",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		apiKey: "$GEMINI_API_KEY",
		api: "google-generative-ai",
		models: [
			{
				id: "gemini-4-neon",
				name: "Gemini 4 Neon",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 1_000_000,
				maxTokens: 65_536,
			},
			{
				id: "gemini-4-carbon",
				name: "Gemini 4 Carbon",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 1_000_000,
				maxTokens: 65_536,
			},
			{
				id: "gemini-4-hydrogen",
				name: "Gemini 4 Hydrogen",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 1_000_000,
				maxTokens: 65_536,
			},
			{
				id: "gemini-4-argon",
				name: "Gemini 4 Argon",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 1_000_000,
				maxTokens: 65_536,
			},
		],
	});

	const updateStatus = (ctx: { cwd: string; model?: { id: string }; ui: { setStatus: (id: string, text?: string) => void } }) => {
		const git = shortGitInfo(ctx.cwd);
		const model = ctx.model?.id ?? "gemini-4-neon";
		const parts = ["mush", voiceMode, model];
		if (git) parts.push(git);
		ctx.ui.setStatus("mush", parts.join(" · "));
	};

	pi.on("session_start", async (_event, ctx) => {
		updateStatus(ctx);
		if (ctx.hasUI) {
			ctx.ui.notify(`mush ready · ${voiceMode} · vim on`, "info");
		}
	});

	pi.on("turn_end", async (_event, ctx) => {
		updateStatus(ctx);
	});

	// Dynamically contribute Mush skills & themes so /reload picks them up live
	// (--theme in bin/mush also loads themes early so --use-theme works before bindExtensions)
	pi.on("resources_discover", async () => ({
		skillPaths: [path.join(MUSH_ROOT, "skills")],
		themePaths: [path.join(MUSH_ROOT, "themes")],
	}));

	// Inject active voice mode into structured prompt sections (preserves prompt cache)
	pi.on("before_agent_start", async (event) => {
		event.systemPromptOptions.sections["mush-voice"] = VOICE_PROMPTS[voiceMode];
	});

	// /mush — harness status & self-modification map
	pi.registerCommand("mush", {
		description: "Show Mush harness status, paths, and active mode",
		handler: async (_args, ctx) => {
			const keySet = Boolean(process.env.GEMINI_API_KEY);
			ctx.ui.notify(
				[
					"MUSH — ahoward self-modifying Pi harness",
					`  home:       ${MUSH_ROOT}`,
					`  extensions: mush.ts, vim-editor.ts, xenv.ts, rubrics.ts, memory.ts, fly.ts`,
					`  skills:     ${path.join(MUSH_ROOT, "skills")}`,
					`  themes:     ${path.join(MUSH_ROOT, "themes")}`,
					`  mode:       ${voiceMode} (/mode terse|wild|robotic)`,
					`  model:      ${ctx.model?.provider ?? "mush"}/${ctx.model?.id ?? "gemini-4-neon"}`,
					`  key:        ${keySet ? "GEMINI_API_KEY set" : "GEMINI_API_KEY missing"}`,
					"  reload:     /reload after any self-edit",
				].join("\n"),
				"info",
			);
		},
	});

	// /mode — switch voice mode live
	pi.registerCommand("mode", {
		description: "Switch Mush voice mode: terse (default), wild, robotic",
		handler: async (args, ctx) => {
			const arg = args.trim().toLowerCase();
			if (!arg) {
				ctx.ui.notify(`mode: ${voiceMode} (options: terse | wild | robotic)`, "info");
				return;
			}
			if (arg === "terse" || arg === "wild" || arg === "robotic") {
				voiceMode = arg;
				updateStatus(ctx);
				ctx.ui.notify(`mode -> ${voiceMode}`, "info");
			} else {
				ctx.ui.notify(`unknown mode "${arg}" — use: terse | wild | robotic`, "warning");
			}
		},
	});

	// /theme — list or switch themes live
	pi.registerCommand("theme", {
		description: "List or switch Pi theme live (e.g. /theme mush-alaska, /theme system)",
		handler: async (args, ctx) => {
			const name = args.trim();
			const available = ctx.ui.getAllThemes().map((t) => t.name);
			if (!name) {
				ctx.ui.notify(`themes: ${available.join(", ")}`, "info");
				return;
			}
			const res = ctx.ui.setTheme(name);
			if (res.success) {
				ctx.ui.notify(`theme -> ${name}`, "info");
			} else {
				ctx.ui.notify(`theme failed: ${res.error} (available: ${available.join(", ")})`, "error");
			}
		},
	});

	// /diff — quick working tree summary
	pi.registerCommand("diff", {
		description: "Show git status -s and diff --stat for cwd",
		handler: async (_args, ctx) => {
			try {
				const status = execSync("git status -s", { cwd: ctx.cwd, stdio: ["ignore", "pipe", "pipe"] })
					.toString()
					.trim();
				const stat = execSync("git diff --stat", { cwd: ctx.cwd, stdio: ["ignore", "pipe", "pipe"] })
					.toString()
					.trim();
				if (!status && !stat) {
					ctx.ui.notify("git: clean", "info");
					return;
				}
				const out = [status && `status:\n${status}`, stat && `diff:\n${stat}`].filter(Boolean).join("\n\n");
				ctx.ui.notify(out, "info");
			} catch {
				ctx.ui.notify("git: not a repository", "warning");
			}
		},
	});
}
