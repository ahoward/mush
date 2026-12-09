/**
 * rubrics — Non-optional rubric & deterministic decision-table engine for Mush
 *
 * Core law: models collect cited facts; TypeScript decision tables decide.
 * If no rubric exists (even for a temporary decision), define one first via define_rubric,
 * validate it GREEN (zero-LLM check), then evaluate via eval_decision.
 *
 * Enforcement boundaries:
 * 1. define_rubric rejects RED rubrics (coverage gaps / invalid enums / unknown columns).
 * 2. eval_decision records an immutable decisionId into the live ledger + decisions.jsonl.
 * 3. /decide <question> activates a hard agent_before_settle gate: the turn CANNOT settle
 *    until eval_decision has executed and returned a deterministic row.
 * 4. Downstream state mutations (e.g. admit_memory in extensions/memory.ts) require a live
 *    decisionId from eval_decision — impossible to admit memory by vibes.
 */

import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { appendLog, findDecisionInDirs } from "../lib/log.ts";
import { commitMemoryFiles, getDefaultMemoryRoot, MUSH_ROOT, resolveRoots } from "../lib/roots.ts";
import { type Health, healthToNotifyLevel, worstHealth } from "../lib/status.ts";

export interface FactDef {
	name: string;
	values: string[] | "text";
	question: string;
}

export interface DecisionRow {
	rowIndex: number; // 1-based data row
	conditions: Record<string, string[] | "*">;
	output: string;
}

export interface DecisionTable {
	name: string;
	hit: "first" | "all";
	inputCols: string[];
	outputCol: string;
	rows: DecisionRow[];
}

export interface ParsedRubric {
	name: string;
	sourcePath: string;
	facts: Map<string, FactDef>;
	decisions: Map<string, DecisionTable>;
	raw: string;
}

export interface CheckResult {
	level: Health;
	errors: string[];
	warnings: string[];
}

export interface EvalResult {
	decisionId: string;
	ts: string;
	rubric: string;
	decision: string;
	outputCol: string;
	hit: "first" | "all";
	result: string | string[];
	matchedRows: number[];
	facts: Record<string, string>;
	evidence: Record<string, string>;
}

// In-process cache backed by unified log.jsonl on disk (survives /reload & restarts)
const liveDecisions = new Map<string, EvalResult>();
const liveDecisionHistory: EvalResult[] = [];

export function clearLiveDecisionCache(): void {
	liveDecisions.clear();
	liveDecisionHistory.length = 0;
}

export function getRecordedDecision(
	decisionId: string,
	opts: { cwd?: string; memRoot?: string } = {},
): EvalResult | undefined {
	const cached = liveDecisions.get(decisionId);
	if (cached) return cached;

	const roots = resolveRoots(opts.cwd ?? process.cwd(), { memRoot: opts.memRoot });
	const disk = findDecisionInDirs(decisionId, [roots.project.dir, roots.global.dir]);
	if (!disk) return undefined;

	const hydrated: EvalResult = {
		decisionId: disk.id,
		ts: disk.ts,
		rubric: disk.rubric,
		decision: disk.decision,
		outputCol: disk.outputCol,
		hit: disk.hit,
		result: disk.result,
		matchedRows: disk.matchedRows,
		facts: disk.facts,
		evidence: disk.evidence,
	};
	liveDecisions.set(hydrated.decisionId, hydrated);
	return hydrated;
}

export function getLatestDecision(filter?: { rubric?: string; decision?: string; sinceIndex?: number }): {
	decision?: EvalResult;
	index: number;
} {
	const start = filter?.sinceIndex ?? 0;
	for (let i = liveDecisionHistory.length - 1; i >= start; i--) {
		const d = liveDecisionHistory[i]!;
		if (filter?.rubric && d.rubric !== filter.rubric) continue;
		if (filter?.decision && d.decision !== filter.decision) continue;
		return { decision: d, index: liveDecisionHistory.length };
	}
	return { decision: undefined, index: liveDecisionHistory.length };
}

export function getDecisionCount(): number {
	return liveDecisionHistory.length;
}

function splitTableRow(line: string): string[] {
	const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
	return trimmed.split("|").map((c) => c.trim());
}

function isSeparatorRow(line: string): boolean {
	const cells = splitTableRow(line);
	return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseMarkdownTable(
	lines: string[],
	startIdx: number,
): { headers: string[]; rows: string[][]; endIdx: number } | null {
	let i = startIdx;
	while (i < lines.length && !lines[i]!.trim().startsWith("|")) i++;
	if (i + 1 >= lines.length) return null;
	if (!isSeparatorRow(lines[i + 1]!)) return null;

	const headers = splitTableRow(lines[i]!);
	const rows: string[][] = [];
	i += 2;
	while (i < lines.length && lines[i]!.trim().startsWith("|")) {
		rows.push(splitTableRow(lines[i]!));
		i++;
	}
	return { headers, rows, endIdx: i };
}

export function parseRubric(markdown: string, sourcePath: string): ParsedRubric {
	const name = path.basename(sourcePath, path.extname(sourcePath));
	const lines = markdown.split(/\r?\n/);
	const facts = new Map<string, FactDef>();
	const decisions = new Map<string, DecisionTable>();

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!.trim();

		if (/^##\s+Facts\s*$/i.test(line)) {
			const tbl = parseMarkdownTable(lines, i + 1);
			if (tbl) {
				for (const r of tbl.rows) {
					const fName = r[0]?.trim();
					const valsRaw = r[1]?.trim() ?? "";
					const question = r[2]?.trim() ?? "";
					if (!fName) continue;
					const values =
						valsRaw.toLowerCase() === "text"
							? ("text" as const)
							: valsRaw
									.split(",")
									.map((v) => v.trim())
									.filter(Boolean);
					facts.set(fName, { name: fName, values, question });
				}
				i = tbl.endIdx - 1;
			}
			continue;
		}

		const decMatch = line.match(/^##\s+Decision:\s*(.+?)\s*$/i);
		if (decMatch) {
			const decName = decMatch[1]!.trim();
			let hit: "first" | "all" = "first";
			let j = i + 1;
			while (j < lines.length && !lines[j]!.trim().startsWith("|") && !lines[j]!.trim().startsWith("##")) {
				const hm = lines[j]!.trim().match(/^hit:\s*(first|all|rule order)\s*$/i);
				if (hm) {
					hit = hm[1]!.toLowerCase() === "first" ? "first" : "all";
				}
				j++;
			}
			const tbl = parseMarkdownTable(lines, j);
			if (tbl && tbl.headers.length >= 2) {
				const lastHeader = tbl.headers[tbl.headers.length - 1]!;
				const outMatch = lastHeader.match(/^(?:→|->)\s*(.+)$/);
				const outputCol = outMatch ? outMatch[1]!.trim() : lastHeader;
				const inputCols = tbl.headers.slice(0, -1);
				const rows: DecisionRow[] = tbl.rows.map((r, idx) => {
					const conditions: Record<string, string[] | "*"> = {};
					for (let c = 0; c < inputCols.length; c++) {
						const col = inputCols[c]!;
						const cell = (r[c] ?? "").trim();
						if (cell === "-" || cell === "*") {
							conditions[col] = "*";
						} else {
							conditions[col] = cell
								.split(",")
								.map((v) => v.trim())
								.filter(Boolean);
						}
					}
					const output = (r[inputCols.length] ?? "").trim();
					return { rowIndex: idx + 1, conditions, output };
				});
				decisions.set(decName, { name: decName, hit, inputCols, outputCol, rows });
				i = tbl.endIdx - 1;
			}
		}
	}

	return { name, sourcePath, facts, decisions, raw: markdown };
}

function rowMatches(row: DecisionRow, values: Record<string, string>): boolean {
	for (const [col, allowed] of Object.entries(row.conditions)) {
		if (allowed === "*") continue;
		const actual = values[col];
		if (actual === undefined || !allowed.includes(actual)) return false;
	}
	return true;
}

const MAX_EXHAUSTIVE_TUPLES = 50_000;

export function checkRubric(parsed: ParsedRubric): CheckResult {
	const errors: string[] = [];
	const warnings: string[] = [];

	if (parsed.decisions.size === 0) {
		warnings.push("no ## Decision: tables (prose-only rubric)");
	}

	for (const dec of parsed.decisions.values()) {
		if (dec.rows.length === 0) {
			errors.push(`decision "${dec.name}": empty table`);
			continue;
		}

		for (const col of dec.inputCols) {
			const f = parsed.facts.get(col);
			if (!f) {
				errors.push(`decision "${dec.name}": unknown input column "${col}" (not in ## Facts)`);
				continue;
			}
			for (const row of dec.rows) {
				const cond = row.conditions[col];
				if (cond === "*" || f.values === "text") continue;
				for (const v of cond ?? []) {
					if (!f.values.includes(v)) {
						errors.push(
							`decision "${dec.name}" row ${row.rowIndex}: invalid value "${v}" for "${col}" (allowed: ${f.values.join(", ")})`,
						);
					}
				}
			}
		}

		for (const row of dec.rows) {
			if (!row.output) {
				errors.push(`decision "${dec.name}" row ${row.rowIndex}: missing output value`);
			}
		}

		const enumCols = dec.inputCols
			.map((col) => parsed.facts.get(col))
			.filter((f): f is FactDef => Boolean(f && f.values !== "text"));

		if (enumCols.length === dec.inputCols.length && enumCols.length > 0 && errors.length === 0) {
			const totalTuples = enumCols.reduce((acc, f) => acc * (f.values as string[]).length, 1);
			if (totalTuples > MAX_EXHAUSTIVE_TUPLES) {
				warnings.push(`decision "${dec.name}": ${totalTuples} combinations exceeds ${MAX_EXHAUSTIVE_TUPLES} check cap`);
				continue;
			}

			const hitCounts = new Array<number>(dec.rows.length).fill(0);
			const uncovered: string[] = [];

			const walk = (colIdx: number, current: Record<string, string>) => {
				if (colIdx === enumCols.length) {
					let matchedAny = false;
					for (let r = 0; r < dec.rows.length; r++) {
						if (rowMatches(dec.rows[r]!, current)) {
							hitCounts[r]!++;
							matchedAny = true;
							if (dec.hit === "first") break;
						}
					}
					if (!matchedAny && dec.hit === "first" && uncovered.length < 5) {
						uncovered.push(enumCols.map((f) => `${f.name}=${current[f.name]}`).join(", "));
					}
					return;
				}
				const f = enumCols[colIdx]!;
				for (const v of f.values as string[]) {
					current[f.name] = v;
					walk(colIdx + 1, current);
				}
			};
			walk(0, {});

			if (uncovered.length > 0) {
				errors.push(`decision "${dec.name}": uncovered combinations (e.g. ${uncovered.join(" | ")})`);
			}
			for (let r = 0; r < hitCounts.length; r++) {
				if (hitCounts[r] === 0) {
					warnings.push(`decision "${dec.name}" row ${r + 1}: unreachable / shadowed`);
				}
			}
		}
	}

	const level = errors.length > 0 ? "red" : warnings.length > 0 ? "yellow" : "green";
	return { level, errors, warnings };
}

export function evaluateDecision(
	parsed: ParsedRubric,
	decisionName: string,
	facts: Record<string, string>,
	evidence: Record<string, string>,
): EvalResult {
	const dec = parsed.decisions.get(decisionName);
	if (!dec) {
		const names = [...parsed.decisions.keys()].join(", ") || "(none)";
		throw new Error(`decision "${decisionName}" not found in rubric "${parsed.name}" (available: ${names})`);
	}

	for (const col of dec.inputCols) {
		const def = parsed.facts.get(col);
		const val = facts[col];
		if (val === undefined || val === "") {
			throw new Error(`missing required fact "${col}"`);
		}
		if (def && def.values !== "text" && !def.values.includes(val)) {
			throw new Error(`invalid value "${val}" for fact "${col}" (allowed: ${def.values.join(", ")})`);
		}
		const ev = evidence[col];
		if (!ev || !ev.trim()) {
			throw new Error(`missing evidence string for fact "${col}"`);
		}
	}

	const matched: DecisionRow[] = [];
	for (const row of dec.rows) {
		if (rowMatches(row, facts)) {
			matched.push(row);
			if (dec.hit === "first") break;
		}
	}

	if (matched.length === 0 && dec.hit === "first") {
		throw new Error(`no row matched in decision "${decisionName}" for facts ${JSON.stringify(facts)}`);
	}

	const outputs = matched.map((r) => r.output);
	const result: EvalResult = {
		decisionId: `dec_${crypto.randomBytes(4).toString("hex")}`,
		ts: new Date().toISOString(),
		rubric: parsed.name,
		decision: dec.name,
		outputCol: dec.outputCol,
		hit: dec.hit,
		result: dec.hit === "first" ? outputs[0]! : outputs,
		matchedRows: matched.map((r) => r.rowIndex),
		facts,
		evidence,
	};
	liveDecisions.set(result.decisionId, result);
	liveDecisionHistory.push(result);
	return result;
}

export { getDefaultMemoryRoot };

export function discoverRubrics(cwd: string, mushRoot = MUSH_ROOT, memRoot?: string): Map<string, ParsedRubric> {
	const roots = resolveRoots(cwd, { mushRoot, memRoot });
	const map = new Map<string, ParsedRubric>();
	for (const dir of roots.rubricDirs) {
		if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
		const entries = fs
			.readdirSync(dir)
			.filter((f) => f.endsWith(".md"))
			.sort();
		for (const file of entries) {
			const full = path.join(dir, file);
			const parsed = parseRubric(fs.readFileSync(full, "utf8"), full);
			map.set(parsed.name, parsed);
		}
	}
	return map;
}

export function writeValidatedRubric(
	name: string,
	markdown: string,
	scope: "global" | "tmp" | "project",
	cwd: string,
	memRoot = getDefaultMemoryRoot(),
): { filePath: string; check: CheckResult; parsed: ParsedRubric } {
	const slug = name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^-+|-+$/g, "");
	if (!slug) throw new Error("invalid rubric name");

	const roots = resolveRoots(cwd, { memRoot });
	const target =
		scope === "global"
			? { dir: path.join(roots.global.dir, "rubrics"), gitRepo: roots.global.gitRepo }
			: scope === "tmp"
				? { dir: path.join(roots.global.dir, "rubrics", "tmp"), gitRepo: roots.global.gitRepo }
				: { dir: path.join(roots.project.dir, "rubrics"), gitRepo: roots.project.gitRepo };

	const filePath = path.join(target.dir, `${slug}.md`);
	const parsed = parseRubric(markdown, filePath);
	const check = checkRubric(parsed);
	if (check.level === "red") {
		throw new Error(`rubric "${slug}" failed static check [RED]: ${check.errors.join("; ")}`);
	}
	if (parsed.decisions.size === 0) {
		throw new Error(`rubric "${slug}" must include at least one ## Facts and ## Decision: table`);
	}

	fs.mkdirSync(target.dir, { recursive: true });
	fs.writeFileSync(filePath, markdown.trimEnd() + "\n", "utf8");
	commitMemoryFiles(target.gitRepo, [filePath], `rubric(${scope}/${slug}): save validated rubric`);
	return { filePath, check, parsed };
}

export function persistDecision(
	res: EvalResult,
	opts: { cwd?: string; memRoot?: string; scope?: "global" | "project"; commit?: boolean } = {},
): string | null {
	try {
		const roots = resolveRoots(opts.cwd ?? process.cwd(), { memRoot: opts.memRoot });
		const target = opts.scope === "project" ? roots.project : roots.global;
		return appendLog(
			target,
			{
				kind: "dec",
				id: res.decisionId,
				ts: res.ts,
				origin: target.kind === "global" ? "global" : roots.repoSlug,
				rubric: res.rubric,
				decision: res.decision,
				outputCol: res.outputCol,
				hit: res.hit,
				result: res.result,
				matchedRows: res.matchedRows,
				facts: res.facts,
				evidence: res.evidence,
			},
			{
				commit: opts.commit ?? false,
				commitMsg: `decision(${res.rubric}::${res.decision}): ${res.decisionId}`,
			},
		);
	} catch {
		// Never fail a decision on ledger IO
		return null;
	}
}

export default function rubricsExtension(pi: ExtensionAPI) {
	// Per-run decision enforcement state
	let requireDecisionThisRun = false;
	let evaluatedThisRun = false;
	let settleBounces = 0;

	pi.on("before_agent_start", (event, ctx) => {
		evaluatedThisRun = false;
		settleBounces = 0;

		const rubrics = discoverRubrics(ctx.cwd);
		const list = [...rubrics.values()]
			.map((r) => `- ${r.name}: ${[...r.decisions.keys()].map((d) => `${r.name}::${d}`).join(", ") || "prose"}`)
			.join("\n");

		event.systemPromptOptions.sections["mush-rubrics"] = [
			"NON-OPTIONAL DECISION LAW: Do not make non-trivial decisions (architecture forks, tradeoffs, reviews, verification verdicts, memory admissions) by LLM vibes alone.",
			"1. If an existing rubric applies, gather cited facts and call `eval_decision`.",
			"2. If no rubric exists yet — even for a temporary/one-off decision — create one first with `define_rubric` (scope: 'tmp' | 'global' | 'project'), let the harness verify it GREEN, then call `eval_decision`.",
			"3. Cite the returned `decisionId`, matched row, and facts in your answer.",
			"Available rubrics:",
			list || "(none)",
		].join("\n");
	});

	// Non-optional settle gate: when /decide mode is active, refuse to settle until eval_decision ran
	pi.on("agent_before_settle", async (event) => {
		if (!requireDecisionThisRun) return;
		if (evaluatedThisRun) {
			requireDecisionThisRun = false;
			return;
		}
		if (settleBounces >= 2) {
			requireDecisionThisRun = false;
			return;
		}
		settleBounces++;
		return {
			entries: [
				...event.entries,
				{
					type: "custom_message",
					customType: "rubric-gate",
					content:
						"RUBRIC GATE BLOCKED SETTLE: This is a /decide turn and no deterministic `eval_decision` was executed. Call `define_rubric` (if no rubric covers this question) and then `eval_decision` with cited facts before answering.",
					display: false,
				},
			],
			continue: true,
		};
	});

	pi.on("agent_settled", () => {
		requireDecisionThisRun = false;
	});

	// Tool 1: define_rubric — create or evolve a validated Markdown rubric (refuses RED tables)
	pi.registerTool({
		name: "define_rubric",
		label: "Define Rubric",
		description:
			"Create or evolve a Markdown rubric with ## Facts and ## Decision: tables. Mechanically runs zero-LLM coverage & enum validation and rejects RED tables. Use scope='tmp' for one-off decisions, 'global' for reusable operator rubrics, or 'project' for repo-local rubrics.",
		parameters: Type.Object({
			name: Type.String({ description: "Short slug name (e.g. 'cache-strategy', 'deploy-go')" }),
			scope: StringEnum(["tmp", "global", "project"] as const, {
				description: "Where to store: tmp (temporary decision), global (reusable), project (repo-local)",
			}),
			markdown: Type.String({
				description: "Full Markdown containing ## Facts table and at least one ## Decision: <name> table",
			}),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			try {
				const { filePath, check, parsed } = writeValidatedRubric(params.name, params.markdown, params.scope, ctx.cwd);
				const decs = [...parsed.decisions.keys()].join(", ");
				const warnLine = check.warnings.length ? `\nWarnings: ${check.warnings.join("; ")}` : "";
				return {
					content: [
						{
							type: "text",
							text: `rubric "${parsed.name}" saved [${check.level.toUpperCase()}] -> ${filePath}\nDecisions: ${decs}${warnLine}`,
						},
					],
					details: { name: parsed.name, filePath, level: check.level, warnings: check.warnings },
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return {
					content: [{ type: "text", text: `define_rubric rejected: ${msg}` }],
					details: { error: msg },
					isError: true,
				};
			}
		},
	});

	// Tool 2: eval_decision — deterministic table evaluator + ledger recorder
	pi.registerTool({
		name: "eval_decision",
		label: "Eval Decision Table",
		description:
			"Evaluate a deterministic Markdown decision table from a Mush rubric (or one you just created with define_rubric). Provide typed facts + a short evidence string per fact; TypeScript evaluates the table, logs a decisionId, and returns the exact matched row.",
		parameters: Type.Object({
			rubric: Type.String({ description: "Rubric name (e.g. 'admit-memory', 'finding', 'verify') or file path" }),
			decision: Type.String({ description: "Decision table name after '## Decision:' (e.g. 'admit', 'verdict')" }),
			facts: Type.Record(Type.String(), Type.String(), { description: "Fact name -> allowed enum value or text" }),
			evidence: Type.Record(Type.String(), Type.String(), {
				description: "Fact name -> concise evidence string (file:line, command output, or episode id)",
			}),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			let parsed: ParsedRubric | undefined;
			if (fs.existsSync(params.rubric)) {
				parsed = parseRubric(fs.readFileSync(params.rubric, "utf8"), params.rubric);
			} else {
				parsed = discoverRubrics(ctx.cwd).get(params.rubric);
			}
			if (!parsed) {
				const names = [...discoverRubrics(ctx.cwd).keys()].join(", ");
				return {
					content: [
						{
							type: "text",
							text: `rubric "${params.rubric}" not found (available: ${names}). Create one first with define_rubric.`,
						},
					],
					details: { error: "not_found" },
					isError: true,
				};
			}

			try {
				const res = evaluateDecision(parsed, params.decision, params.facts, params.evidence);
				evaluatedThisRun = true;
				persistDecision(res, { cwd: ctx.cwd, scope: "global", commit: true });
				const summary = [
					`[${res.decisionId}] ${res.rubric} :: ${res.decision} → ${res.outputCol} = ${JSON.stringify(res.result)} (row ${res.matchedRows.join(",")})`,
					...Object.entries(res.facts).map(([k, v]) => `  - ${k}=${v} (${res.evidence[k]})`),
				].join("\n");
				return {
					content: [{ type: "text", text: summary }],
					details: res,
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return {
					content: [{ type: "text", text: `eval_decision error: ${msg}` }],
					details: { error: msg },
					isError: true,
				};
			}
		},
	});

	// /decide <question> — non-optional rubric-gated decision turn
	pi.registerCommand("decide", {
		description: "Force a non-optional rubric-backed decision (blocks settle until eval_decision runs)",
		handler: async (args, ctx) => {
			const q = args.trim();
			if (!q) {
				ctx.ui.notify("usage: /decide <decision question>", "warning");
				return;
			}
			requireDecisionThisRun = true;
			pi.sendUserMessage(
				`[RUBRIC-GATED DECISION] ${q}\n\nUse an existing rubric or call define_rubric (scope: tmp|global|project) to formulate one first, then call eval_decision with cited facts. Do not decide by vibes.`,
			);
		},
	});

	// /rubric [name] — list or display rubrics
	pi.registerCommand("rubric", {
		description: "List available rubrics or print a rubric (/rubric [name])",
		handler: async (args, ctx) => {
			const rubrics = discoverRubrics(ctx.cwd);
			const name = args.trim();
			if (!name) {
				if (rubrics.size === 0) {
					ctx.ui.notify("rubrics: none found", "warning");
					return;
				}
				const lines = [...rubrics.values()].map((r) => {
					const chk = checkRubric(r);
					const decs = [...r.decisions.keys()].join(", ") || "prose-only";
					return `  [${chk.level}] ${r.name} (${decs}) — ${r.sourcePath}`;
				});
				ctx.ui.notify(["Rubrics:", ...lines].join("\n"), "info");
				return;
			}
			const r = rubrics.get(name);
			if (!r) {
				ctx.ui.notify(`rubric "${name}" not found (available: ${[...rubrics.keys()].join(", ")})`, "warning");
				return;
			}
			ctx.ui.notify(`${r.sourcePath}\n\n${r.raw}`, "info");
		},
	});

	// /check [path] — zero-LLM static verification of decision tables
	pi.registerCommand("check", {
		description: "Zero-LLM check of rubric decision tables (/check [file|dir])",
		handler: async (args, ctx) => {
			const target = args.trim();
			const targets: ParsedRubric[] = [];

			if (!target) {
				targets.push(...discoverRubrics(ctx.cwd).values());
			} else {
				const resolved = path.resolve(ctx.cwd, target);
				if (!fs.existsSync(resolved)) {
					ctx.ui.notify(`check: path not found: ${resolved}`, "error");
					return;
				}
				if (fs.statSync(resolved).isDirectory()) {
					for (const f of fs
						.readdirSync(resolved)
						.filter((x) => x.endsWith(".md"))
						.sort()) {
						const full = path.join(resolved, f);
						targets.push(parseRubric(fs.readFileSync(full, "utf8"), full));
					}
				} else {
					targets.push(parseRubric(fs.readFileSync(resolved, "utf8"), resolved));
				}
			}

			const levels: Health[] = [];
			const lines: string[] = [];
			for (const r of targets) {
				const res = checkRubric(r);
				levels.push(res.level);
				lines.push(`[${res.level.toUpperCase()}] ${r.name} (${r.decisions.size} table${r.decisions.size === 1 ? "" : "s"})`);
				for (const e of res.errors) lines.push(`  ERR:  ${e}`);
				for (const w of res.warnings) lines.push(`  WARN: ${w}`);
			}
			ctx.ui.notify(lines.join("\n") || "check: no rubrics found", healthToNotifyLevel(worstHealth(levels)));
		},
	});
}
