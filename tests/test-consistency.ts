/**
 * test-consistency — Self-consistency genetic vital for Mush (#11)
 *
 * Zero brittle substring greps. Enforces exact structural bijections:
 * 1. DefaultResourceLoader loads extensions/mush.ts with 0 errors.
 * 2. Exact set equality: live registered commands === README.md Live Surface table commands.
 * 3. Exact set equality: live registered custom tools === README.md Live Surface table tools.
 * 4. Both-direction Repo Layout parity: every extensions/*.ts & lib/*.ts on disk is listed in README.md.
 * 5. All shipped rubrics/*.md check GREEN.
 * 6. All skills/*\/SKILL.md have valid name + description frontmatter.
 * 7. All themes/*.json pass Pi's validateThemeJson schema validator.
 * 8. All relative markdown links in README.md resolve to existing files.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkRubric, parseRubric } from "../extensions/rubrics.ts";

const ROOT = path.resolve(".");
const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

// 1. Load extensions/mush.ts through Pi's real DefaultResourceLoader
const { DefaultResourceLoader } = await import(
	path.join(ROOT, "node_modules/@earendil-works/pi-coding-agent/dist/core/resource-loader.js")
);
const loader = new DefaultResourceLoader({
	cwd: ROOT,
	agentDir: path.join(os.homedir(), ".pi/agent"),
	additionalExtensionPaths: [path.join(ROOT, "extensions/mush.ts")],
});
await loader.reload();
const exts = loader.getExtensions();
assert.equal(exts.errors.length, 0, `extension load errors: ${JSON.stringify(exts.errors)}`);

const liveCommands = new Set<string>();
const liveTools = new Set<string>();
for (const ext of exts.extensions) {
	for (const cmd of ext.commands.keys()) {
		assert.ok(!liveCommands.has(cmd), `duplicate command registration: /${cmd}`);
		liveCommands.add(cmd);
	}
	for (const tool of ext.tools.keys()) {
		if (tool === "bash") continue; // built-in spawnHook override
		assert.ok(!liveTools.has(tool), `duplicate tool registration: ${tool}`);
		liveTools.add(tool);
	}
}

// 2. Parse README.md "## Live Surface" markdown table for exact command & tool bijection
const liveSurfaceMatch = readme.match(/## Live Surface[^\n]*\n([\s\S]*?)(?:\n---|\n## )/);
assert.ok(liveSurfaceMatch, "README.md missing '## Live Surface' section");
const tableLines = liveSurfaceMatch[1]!
	.split(/\r?\n/)
	.filter((l) => l.trim().startsWith("|"))
	.slice(2); // skip header + separator

const docCommands = new Set<string>();
const docTools = new Set<string>();
for (const row of tableLines) {
	const cells = row
		.trim()
		.replace(/^\|/, "")
		.replace(/\|$/, "")
		.split(/(?<!\\)\|/)
		.map((c) => c.trim());
	const cmdCell = cells[1] ?? "";
	const toolCell = cells[2] ?? "";

	// First /word in command cell is the registered command name
	const cm = cmdCell.match(/`\/([a-z0-9_-]+)/);
	if (cm) docCommands.add(cm[1]!);

	// Every backticked noun_verb identifier in tool cell (ignoring prose notes in parens)
	const cleanToolCell = toolCell.replace(/\*?\([^)]*\)\*?/g, "");
	for (const tm of cleanToolCell.matchAll(/`([a-z][a-z0-9_]+)`/g)) {
		docTools.add(tm[1]!);
	}
}

assert.deepEqual(
	[...liveCommands].sort(),
	[...docCommands].sort(),
	`command bijection mismatch: live=${JSON.stringify([...liveCommands].sort())} vs README=${JSON.stringify([...docCommands].sort())}`,
);
assert.deepEqual(
	[...liveTools].sort(),
	[...docTools].sort(),
	`tool bijection mismatch: live=${JSON.stringify([...liveTools].sort())} vs README=${JSON.stringify([...docTools].sort())}`,
);

// 3. Both-direction Repo Layout parity for extensions/*.ts and lib/*.ts
const layoutMatch = readme.match(/## Repo Layout\s*\n+```[^\n]*\n([\s\S]*?)```/);
assert.ok(layoutMatch, "README.md missing '## Repo Layout' code block");
const layoutBlock = layoutMatch[1]!;

for (const dir of ["lib", "extensions"]) {
	const onDisk = fs
		.readdirSync(path.join(ROOT, dir))
		.filter((f) => f.endsWith(".ts"))
		.sort();
	for (const file of onDisk) {
		assert.ok(
			layoutBlock.includes(file),
			`Repo Layout drift: ${dir}/${file} exists on disk but is missing from README.md Repo Layout`,
		);
	}
}
for (const m of layoutBlock.matchAll(/([a-z0-9_-]+\.ts)\b/g)) {
	const name = m[1]!;
	const exists =
		fs.existsSync(path.join(ROOT, "extensions", name)) || fs.existsSync(path.join(ROOT, "lib", name));
	assert.ok(exists, `Repo Layout ghost: ${name} listed in README.md but missing from extensions/ and lib/`);
}

// 4. All shipped rubrics/*.md check GREEN
const rubricFiles = fs
	.readdirSync(path.join(ROOT, "rubrics"))
	.filter((f) => f.endsWith(".md"))
	.sort();
assert.ok(rubricFiles.length >= 4, "expected at least 4 shipped rubrics");
for (const f of rubricFiles) {
	const full = path.join(ROOT, "rubrics", f);
	const chk = checkRubric(parseRubric(fs.readFileSync(full, "utf8"), full));
	assert.equal(chk.level, "green", `shipped rubric ${f} is not GREEN: ${JSON.stringify(chk)}`);
}

// 5. All skills/*/SKILL.md have valid frontmatter (name + description)
for (const entry of fs.readdirSync(path.join(ROOT, "skills"), { withFileTypes: true })) {
	if (!entry.isDirectory()) continue;
	const skillFile = path.join(ROOT, "skills", entry.name, "SKILL.md");
	assert.ok(fs.existsSync(skillFile), `missing ${skillFile}`);
	const txt = fs.readFileSync(skillFile, "utf8");
	const fm = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	assert.ok(fm, `${skillFile} missing YAML frontmatter`);
	assert.ok(/^name:\s*\S+/m.test(fm[1]!), `${skillFile} missing name:`);
	assert.ok(/^description:\s*\S+/m.test(fm[1]!), `${skillFile} missing description:`);
}

// 6. All themes/*.json pass Pi's validateThemeJson schema
const { validateThemeJson } = await import(
	path.join(ROOT, "node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme-schema.js")
);
for (const f of fs.readdirSync(path.join(ROOT, "themes")).filter((x) => x.endsWith(".json"))) {
	const json = JSON.parse(fs.readFileSync(path.join(ROOT, "themes", f), "utf8"));
	validateThemeJson(f, json);
}

// 7. All relative ./ markdown links in README.md resolve on disk
for (const lm of readme.matchAll(/\]\((\.\/[^)#\s]+)\)/g)) {
	const rel = lm[1]!;
	assert.ok(fs.existsSync(path.join(ROOT, rel)), `broken relative link in README.md: ${rel}`);
}

console.log(
	`consistency tests: PASS (${liveCommands.size} cmds, ${liveTools.size} tools, ${rubricFiles.length} rubrics, skills, themes, README bijection)`,
);
