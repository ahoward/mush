import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MUSH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export default function mushExtension(pi: ExtensionAPI) {
  // Register Gemini 4 Neon via Google Generative AI wire protocol
  pi.registerProvider("mush", {
    name: "Mush (Gemini 4 Neon)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiKey: "$GEMINI_API_KEY",
    api: "google-generative-ai",
    models: [
      {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon 🐺",
        reasoning: true,
        input: ["text", "image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
    ],
  });

  // Trail greeting & Alaskan status bar
  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.setStatus("mush", "🐺 MUSH · gemini-4-neon · 🫎");
    ctx.ui.notify(
      `🐺 Mush harnessed up! (gemini-4-neon · ${MUSH_ROOT})\nAsk me to edit myself, then run /reload 🫎`,
      "info",
    );
  });

  // /mush — show harness info & self-modification home
  pi.registerCommand("mush", {
    description: "Show Mush sled-team status and harness paths 🐺🫎",
    handler: async (_args, ctx) => {
      const keySet = Boolean(process.env.GEMINI_API_KEY);
      ctx.ui.notify(
        [
          "🐺🫎 MUSH — Alaskan Self-Modifying Pi Harness",
          `  Home:       ${MUSH_ROOT}`,
          `  Extension:  ${path.join(MUSH_ROOT, "extensions/mush.ts")}`,
          `  Skills:     ${path.join(MUSH_ROOT, "skills")}`,
          `  Model:      mush/gemini-4-neon`,
          `  API Key:    ${keySet ? "GEMINI_API_KEY set" : "GEMINI_API_KEY missing!"}`,
          "  Reload:     /reload after any self-edit",
        ].join("\n"),
        "info",
      );
    },
  });
}
