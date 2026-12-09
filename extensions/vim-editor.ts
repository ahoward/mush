/**
 * vim-editor — Hardcore Vim modal editor for Mush
 *
 * Built for ahoward:
 * - Full normal-mode motions, counts, operators (d/c/y), yank/paste, undo, :ex commands
 * - Honors ~/.vimrc cursor color OSC cues: orange in INSERT, red in NORMAL, reset on exit
 * - Toggleable via /vim (on by default)
 */

import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HISTORY_FILE = path.join(os.homedir(), ".pi", "agent", "mush-history.json");
const MAX_HISTORY = 200;

function loadSavedHistory(): string[] {
	try {
		if (!fs.existsSync(HISTORY_FILE)) return [];
		const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
		return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
	} catch {
		return [];
	}
}

function appendSavedHistory(entry: string) {
	const trimmed = entry.trim();
	if (!trimmed) return;
	try {
		const list = loadSavedHistory().filter((x) => x !== trimmed);
		list.push(trimmed);
		while (list.length > MAX_HISTORY) list.shift();
		fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
		fs.writeFileSync(HISTORY_FILE, JSON.stringify(list, null, 2) + "\n", "utf8");
	} catch {
		// never fail input on history IO
	}
}

function extractSessionUserHistory(ctx: ExtensionContext): string[] {
	const out: string[] = [];
	try {
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "message" && entry.message.role === "user") {
				const c = entry.message.content;
				const text =
					typeof c === "string"
						? c
						: Array.isArray(c)
							? c.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n")
							: "";
				const trimmed = text.trim();
				if (trimmed) out.push(trimmed);
			}
		}
	} catch {
		// ignore if sessionManager unavailable
	}
	return out;
}

type VimMode = "normal" | "insert" | "command";
type Operator = "d" | "c" | "y" | null;
type FindKind = "f" | "F" | "t" | "T";

interface YankRegister {
	text: string;
	linewise: boolean;
}

function setTerminalCursorColor(color: "orange" | "red" | "reset") {
	if (!process.stdout.isTTY) return;
	if (color === "reset") {
		process.stdout.write("\x1b]112\x07");
	} else {
		process.stdout.write(`\x1b]12;${color}\x07`);
	}
}

function isWordChar(ch: string): boolean {
	return /[A-Za-z0-9_]/.test(ch);
}

function isSpace(ch: string): boolean {
	return /\s/.test(ch);
}

function charClass(ch: string, bigWord: boolean): number {
	if (isSpace(ch)) return 0;
	if (bigWord) return 1;
	return isWordChar(ch) ? 1 : 2;
}

const MATCH_PAIRS: Record<string, string> = {
	"(": ")",
	")": "(",
	"[": "]",
	"]": "[",
	"{": "}",
	"}": "{",
	"<": ">",
	">": "<",
};

class VimEditor extends CustomEditor {
	private mode: VimMode = "insert";
	private countBuf = "";
	private pendingOp: Operator = null;
	private pendingG = false;
	private pendingReplace = false;
	private pendingFind: FindKind | null = null;
	private lastFind: { kind: FindKind; ch: string } | null = null;
	private commandBuf = "";
	private register: YankRegister = { text: "", linewise: false };
	private onExCommand: (cmd: string) => void;

	constructor(
		tui: ConstructorParameters<typeof CustomEditor>[0],
		theme: ConstructorParameters<typeof CustomEditor>[1],
		kb: ConstructorParameters<typeof CustomEditor>[2],
		onExCommand: (cmd: string) => void,
	) {
		super(tui, theme, kb);
		this.onExCommand = onExCommand;
		setTerminalCursorColor("orange");
	}

	private setMode(next: VimMode) {
		this.mode = next;
		this.clearPending();
		setTerminalCursorColor(next === "insert" ? "orange" : "red");
	}

	private clearPending() {
		this.countBuf = "";
		this.pendingOp = null;
		this.pendingG = false;
		this.pendingReplace = false;
		this.pendingFind = null;
	}

	private takeCount(): number {
		const n = this.countBuf ? Math.max(1, parseInt(this.countBuf, 10)) : 1;
		this.countBuf = "";
		return n;
	}

	/** Convert (line, col) to flat string offset */
	private toOffset(lines: string[], line: number, col: number): number {
		let off = 0;
		for (let i = 0; i < line && i < lines.length; i++) {
			off += lines[i]!.length + 1;
		}
		return off + Math.min(col, (lines[line] ?? "").length);
	}

	/** Convert flat string offset to (line, col) */
	private fromOffset(lines: string[], offset: number): { line: number; col: number } {
		let rem = Math.max(0, offset);
		for (let i = 0; i < lines.length; i++) {
			const len = lines[i]!.length;
			if (rem <= len) return { line: i, col: rem };
			rem -= len + 1;
		}
		const last = Math.max(0, lines.length - 1);
		return { line: last, col: (lines[last] ?? "").length };
	}

	/** Move cursor to exact (line, col) by emitting arrow/home sequences */
	private moveTo(targetLine: number, targetCol: number) {
		const lines = this.getLines();
		const clampedLine = Math.max(0, Math.min(targetLine, Math.max(0, lines.length - 1)));
		const lineText = lines[clampedLine] ?? "";
		const maxCol = this.mode === "normal" ? Math.max(0, lineText.length - 1) : lineText.length;
		const clampedCol = Math.max(0, Math.min(targetCol, maxCol));

		const cur = this.getCursor();
		const dy = clampedLine - cur.line;
		if (dy < 0) {
			for (let i = 0; i < -dy; i++) super.handleInput("\x1b[A");
		} else if (dy > 0) {
			for (let i = 0; i < dy; i++) super.handleInput("\x1b[B");
		}

		// Reset to col 0 on target line, then step right
		const afterY = this.getCursor();
		if (afterY.col > 0) {
			super.handleInput("\x01"); // Ctrl+A -> line start
		}
		for (let i = 0; i < clampedCol; i++) {
			super.handleInput("\x1b[C");
		}
	}

	/** Replace full buffer and position cursor cleanly */
	private replaceBuffer(nextText: string, targetLine: number, targetCol: number) {
		this.setText(nextText);
		this.moveTo(targetLine, targetCol);
	}

	private computeWordForward(text: string, offset: number, bigWord: boolean, forOperator: boolean): number {
		const n = text.length;
		if (offset >= n) return n;
		let i = offset;
		const startCls = charClass(text[i]!, bigWord);
		if (startCls !== 0) {
			while (i < n && charClass(text[i]!, bigWord) === startCls) i++;
		}
		if (forOperator && this.pendingOp === "c") {
			// cw stops at end of word like real Vim
			return i;
		}
		while (i < n && isSpace(text[i]!)) i++;
		return i;
	}

	private computeWordEnd(text: string, offset: number, bigWord: boolean): number {
		const n = text.length;
		if (offset >= n - 1) return Math.max(0, n - 1);
		let i = offset + 1;
		while (i < n && isSpace(text[i]!)) i++;
		if (i >= n) return Math.max(0, n - 1);
		const cls = charClass(text[i]!, bigWord);
		while (i + 1 < n && charClass(text[i + 1]!, bigWord) === cls) i++;
		return i;
	}

	private computeWordBack(text: string, offset: number, bigWord: boolean): number {
		if (offset <= 0) return 0;
		let i = offset - 1;
		while (i > 0 && isSpace(text[i]!)) i--;
		const cls = charClass(text[i]!, bigWord);
		while (i > 0 && charClass(text[i - 1]!, bigWord) === cls) i--;
		return i;
	}

	private computeFind(line: string, col: number, kind: FindKind, ch: string): number | null {
		const forward = kind === "f" || kind === "t";
		const till = kind === "t" || kind === "T";
		if (forward) {
			const idx = line.indexOf(ch, col + 1);
			if (idx === -1) return null;
			return till ? idx - 1 : idx;
		} else {
			const idx = line.lastIndexOf(ch, col - 1);
			if (idx === -1) return null;
			return till ? idx + 1 : idx;
		}
	}

	private computeMatchingBracket(text: string, offset: number): number | null {
		const ch = text[offset];
		if (!ch || !(ch in MATCH_PAIRS)) return null;
		const target = MATCH_PAIRS[ch]!;
		const forward = ch === "(" || ch === "[" || ch === "{" || ch === "<";
		let depth = 0;
		if (forward) {
			for (let i = offset; i < text.length; i++) {
				if (text[i] === ch) depth++;
				else if (text[i] === target) {
					depth--;
					if (depth === 0) return i;
				}
			}
		} else {
			for (let i = offset; i >= 0; i--) {
				if (text[i] === ch) depth++;
				else if (text[i] === target) {
					depth--;
					if (depth === 0) return i;
				}
			}
		}
		return null;
	}

	private applyOperatorRange(op: Exclude<Operator, null>, startOff: number, endOff: number) {
		const text = this.getText();
		const a = Math.max(0, Math.min(startOff, endOff));
		const b = Math.min(text.length, Math.max(startOff, endOff));
		if (a === b && op !== "c") return;

		const slice = text.slice(a, b);
		this.register = { text: slice, linewise: false };

		if (op === "y") {
			const pos = this.fromOffset(this.getLines(), a);
			this.moveTo(pos.line, pos.col);
			return;
		}

		const next = text.slice(0, a) + text.slice(b);
		const nextLines = next.split("\n");
		const pos = this.fromOffset(nextLines, a);
		if (op === "c") {
			this.setMode("insert");
		}
		this.replaceBuffer(next, pos.line, pos.col);
	}

	private applyLineOperator(op: Exclude<Operator, null>, count: number) {
		const lines = this.getLines();
		const cur = this.getCursor();
		const startLine = cur.line;
		const endLine = Math.min(lines.length - 1, startLine + count - 1);
		const yanked = lines.slice(startLine, endLine + 1).join("\n");
		this.register = { text: yanked, linewise: true };

		if (op === "y") return;

		if (op === "c") {
			const indent = (lines[startLine] ?? "").match(/^\s*/)?.[0] ?? "";
			const remaining = [...lines.slice(0, startLine), indent, ...lines.slice(endLine + 1)];
			this.setMode("insert");
			this.replaceBuffer(remaining.join("\n"), startLine, indent.length);
			return;
		}

		// d -> delete lines
		const remaining = [...lines.slice(0, startLine), ...lines.slice(endLine + 1)];
		if (remaining.length === 0) {
			this.replaceBuffer("", 0, 0);
		} else {
			const targetLine = Math.min(startLine, remaining.length - 1);
			this.replaceBuffer(remaining.join("\n"), targetLine, 0);
		}
	}

	private handleCommandMode(data: string) {
		if (matchesKey(data, "escape")) {
			this.commandBuf = "";
			this.setMode("normal");
			return;
		}
		if (matchesKey(data, "enter") || data === "\r" || data === "\n") {
			const cmd = this.commandBuf.trim();
			this.commandBuf = "";
			this.setMode("normal");
			if (cmd) this.executeExCommand(cmd);
			return;
		}
		if (matchesKey(data, "backspace") || data === "\x7f" || data === "\b") {
			if (this.commandBuf.length === 0) {
				this.setMode("normal");
			} else {
				this.commandBuf = this.commandBuf.slice(0, -1);
			}
			return;
		}
		if (data.length === 1 && data.charCodeAt(0) >= 32) {
			this.commandBuf += data;
		}
	}

	private executeExCommand(cmd: string) {
		if (cmd === "w" || cmd === "x" || cmd === "wq") {
			this.submitWithHistory("\r");
			return;
		}
		this.onExCommand(cmd);
	}

	private submitWithHistory(data: string) {
		const before = this.getText().trim();
		super.handleInput(data);
		const after = this.getText().trim();
		if (before && after === "") {
			appendSavedHistory(before);
		}
	}

	handleInput(data: string): void {
		// Command-line mode (:...)
		if (this.mode === "command") {
			this.handleCommandMode(data);
			return;
		}

		// Escape handling
		if (matchesKey(data, "escape")) {
			if (this.mode === "insert") {
				this.setMode("normal");
				// Step cursor left one char like real Vim if not at col 0
				const cur = this.getCursor();
				if (cur.col > 0) super.handleInput("\x1b[D");
				return;
			}
			// In normal mode: cancel pending op/count first; otherwise pass Escape through (abort agent)
			if (this.countBuf || this.pendingOp || this.pendingG || this.pendingReplace || this.pendingFind) {
				this.clearPending();
				return;
			}
			super.handleInput(data);
			return;
		}

		// Insert mode: pass straight through (capture submitted lines into persistent history)
		if (this.mode === "insert") {
			if (data === "\r" || data === "\n") {
				this.submitWithHistory(data);
			} else {
				super.handleInput(data);
			}
			return;
		}

		// --- NORMAL MODE ---

		// Enter in normal mode submits the prompt
		if (data === "\r" || data === "\n") {
			this.clearPending();
			this.submitWithHistory(data);
			return;
		}

		// Pass through control chords (ctrl+c, ctrl+d, ctrl+r, arrows, etc.)
		if (data.length > 1 || data.charCodeAt(0) < 32) {
			this.clearPending();
			super.handleInput(data);
			return;
		}

		// Pending r<ch> (replace char under cursor)
		if (this.pendingReplace) {
			this.pendingReplace = false;
			const count = this.takeCount();
			const lines = this.getLines();
			const cur = this.getCursor();
			const line = lines[cur.line] ?? "";
			if (cur.col < line.length) {
				const end = Math.min(line.length, cur.col + count);
				lines[cur.line] = line.slice(0, cur.col) + data.repeat(end - cur.col) + line.slice(end);
				this.replaceBuffer(lines.join("\n"), cur.line, Math.max(0, end - 1));
			}
			return;
		}

		// Pending f/F/t/T<ch>
		if (this.pendingFind) {
			const kind = this.pendingFind;
			this.pendingFind = null;
			this.lastFind = { kind, ch: data };
			this.runFindMotion(kind, data);
			return;
		}

		// Pending g...
		if (this.pendingG) {
			this.pendingG = false;
			if (data === "g") {
				const count = this.takeCount();
				const targetLine = this.countBuf ? count - 1 : 0;
				if (this.pendingOp) {
					const op = this.pendingOp;
					this.pendingOp = null;
					const cur = this.getCursor();
					const text = this.getText();
					const curOff = this.toOffset(this.getLines(), cur.line, cur.col);
					this.applyOperatorRange(op, 0, curOff + (text[curOff] ? 1 : 0));
				} else {
					this.moveTo(targetLine, 0);
				}
			}
			return;
		}

		// Numeric count accumulation ('0' starts motion if countBuf is empty)
		if (data >= "1" && data <= "9") {
			this.countBuf += data;
			return;
		}
		if (data === "0" && this.countBuf.length > 0) {
			this.countBuf += "0";
			return;
		}

		// Enter : command mode
		if (data === ":" && !this.pendingOp) {
			this.clearPending();
			this.commandBuf = "";
			this.mode = "command";
			return;
		}

		// Double-operator linewise: dd, cc, yy
		if (this.pendingOp && data === this.pendingOp) {
			const op = this.pendingOp;
			this.pendingOp = null;
			this.applyLineOperator(op, this.takeCount());
			return;
		}

		// Start operator: d, c, y
		if (!this.pendingOp && (data === "d" || data === "c" || data === "y")) {
			this.pendingOp = data;
			return;
		}

		// Pending f/F/t/T trigger
		if (data === "f" || data === "F" || data === "t" || data === "T") {
			this.pendingFind = data;
			return;
		}

		// Repeat last find (; or ,)
		if ((data === ";" || data === ",") && this.lastFind) {
			const { kind, ch } = this.lastFind;
			const flipped: Record<FindKind, FindKind> = { f: "F", F: "f", t: "T", T: "t" };
			this.runFindMotion(data === ";" ? kind : flipped[kind], ch);
			return;
		}

		// g prefix
		if (data === "g") {
			this.pendingG = true;
			return;
		}

		// Motions (both standalone and with pending operator)
		if (this.handleMotion(data)) {
			return;
		}

		// If an operator was pending and key wasn't a motion, cancel operator
		if (this.pendingOp) {
			this.clearPending();
			return;
		}

		// Standalone normal-mode editing commands
		const count = this.takeCount();
		const lines = this.getLines();
		const cur = this.getCursor();
		const line = lines[cur.line] ?? "";

		switch (data) {
			case "i":
				this.setMode("insert");
				return;
			case "I": {
				const firstNonSpace = line.search(/\S/);
				this.setMode("insert");
				this.moveTo(cur.line, firstNonSpace === -1 ? 0 : firstNonSpace);
				return;
			}
			case "a":
				this.setMode("insert");
				if (line.length > 0 && cur.col < line.length) {
					super.handleInput("\x1b[C");
				}
				return;
			case "A":
				this.setMode("insert");
				super.handleInput("\x05");
				return;
			case "o": {
				const nextLines = [...lines.slice(0, cur.line + 1), "", ...lines.slice(cur.line + 1)];
				this.setMode("insert");
				this.replaceBuffer(nextLines.join("\n"), cur.line + 1, 0);
				return;
			}
			case "O": {
				const nextLines = [...lines.slice(0, cur.line), "", ...lines.slice(cur.line)];
				this.setMode("insert");
				this.replaceBuffer(nextLines.join("\n"), cur.line, 0);
				return;
			}
			case "x": {
				if (line.length === 0) return;
				const end = Math.min(line.length, cur.col + count);
				this.register = { text: line.slice(cur.col, end), linewise: false };
				lines[cur.line] = line.slice(0, cur.col) + line.slice(end);
				this.replaceBuffer(lines.join("\n"), cur.line, Math.min(cur.col, Math.max(0, lines[cur.line]!.length - 1)));
				return;
			}
			case "X": {
				if (cur.col === 0) return;
				const start = Math.max(0, cur.col - count);
				this.register = { text: line.slice(start, cur.col), linewise: false };
				lines[cur.line] = line.slice(0, start) + line.slice(cur.col);
				this.replaceBuffer(lines.join("\n"), cur.line, start);
				return;
			}
			case "s": {
				const end = Math.min(line.length, cur.col + count);
				this.register = { text: line.slice(cur.col, end), linewise: false };
				lines[cur.line] = line.slice(0, cur.col) + line.slice(end);
				this.setMode("insert");
				this.replaceBuffer(lines.join("\n"), cur.line, cur.col);
				return;
			}
			case "S":
				this.applyLineOperator("c", count);
				return;
			case "D": {
				this.register = { text: line.slice(cur.col), linewise: false };
				lines[cur.line] = line.slice(0, cur.col);
				this.replaceBuffer(lines.join("\n"), cur.line, Math.max(0, lines[cur.line]!.length - 1));
				return;
			}
			case "C": {
				this.register = { text: line.slice(cur.col), linewise: false };
				lines[cur.line] = line.slice(0, cur.col);
				this.setMode("insert");
				this.replaceBuffer(lines.join("\n"), cur.line, cur.col);
				return;
			}
			case "r":
				this.countBuf = count > 1 ? String(count) : "";
				this.pendingReplace = true;
				return;
			case "~": {
				if (cur.col >= line.length) return;
				const end = Math.min(line.length, cur.col + count);
				let toggled = "";
				for (let i = cur.col; i < end; i++) {
					const ch = line[i]!;
					toggled += ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase();
				}
				lines[cur.line] = line.slice(0, cur.col) + toggled + line.slice(end);
				this.replaceBuffer(lines.join("\n"), cur.line, Math.min(end, Math.max(0, lines[cur.line]!.length - 1)));
				return;
			}
			case "J": {
				if (cur.line >= lines.length - 1) return;
				const nextLine = lines[cur.line + 1]!.trimStart();
				const joinCol = line.length;
				lines[cur.line] = line.length > 0 && nextLine.length > 0 ? `${line} ${nextLine}` : line + nextLine;
				lines.splice(cur.line + 1, 1);
				this.replaceBuffer(lines.join("\n"), cur.line, joinCol);
				return;
			}
			case "p":
			case "P": {
				if (!this.register.text) return;
				const before = data === "P";
				if (this.register.linewise) {
					const regLines = this.register.text.split("\n");
					const insertAt = before ? cur.line : cur.line + 1;
					lines.splice(insertAt, 0, ...regLines);
					this.replaceBuffer(lines.join("\n"), insertAt, 0);
				} else {
					const insertCol = before ? cur.col : Math.min(line.length, cur.col + 1);
					const pasted = this.register.text.repeat(count);
					lines[cur.line] = line.slice(0, insertCol) + pasted + line.slice(insertCol);
					this.replaceBuffer(lines.join("\n"), cur.line, Math.max(0, insertCol + pasted.length - 1));
				}
				return;
			}
			case "u":
				// Native pi-tui undo (Ctrl+_)
				for (let i = 0; i < count; i++) super.handleInput("\x1f");
				return;
			default:
				// Ignore unmapped printable keys in normal mode
				return;
		}
	}

	private runFindMotion(kind: FindKind, ch: string) {
		const count = this.takeCount();
		const lines = this.getLines();
		const cur = this.getCursor();
		const line = lines[cur.line] ?? "";
		let col = cur.col;
		for (let i = 0; i < count; i++) {
			const next = this.computeFind(line, col, kind, ch);
			if (next === null) {
				this.pendingOp = null;
				return;
			}
			col = next;
		}
		if (this.pendingOp) {
			const op = this.pendingOp;
			this.pendingOp = null;
			const startOff = this.toOffset(lines, cur.line, cur.col);
			const endOff = this.toOffset(lines, cur.line, col);
			const forward = kind === "f" || kind === "t";
			this.applyOperatorRange(op, startOff, forward ? endOff + 1 : endOff);
		} else {
			this.moveTo(cur.line, col);
		}
	}

	private handleMotion(key: string): boolean {
		const motionKeys = new Set(["h", "j", "k", "l", "0", "^", "$", "w", "W", "b", "B", "e", "E", "G", "%"]);
		if (!motionKeys.has(key)) return false;

		const count = this.takeCount();
		const lines = this.getLines();
		const cur = this.getCursor();
		const text = this.getText();
		const startOff = this.toOffset(lines, cur.line, cur.col);
		const op = this.pendingOp;

		let targetOff = startOff;
		let inclusive = false;

		switch (key) {
			case "h":
				targetOff = this.toOffset(lines, cur.line, Math.max(0, cur.col - count));
				break;
			case "l": {
				const lineLen = (lines[cur.line] ?? "").length;
				targetOff = this.toOffset(lines, cur.line, Math.min(op ? lineLen : Math.max(0, lineLen - 1), cur.col + count));
				break;
			}
			case "j":
				if (op) {
					this.pendingOp = null;
					this.applyLineOperator(op, count + 1);
					return true;
				}
				for (let i = 0; i < count; i++) super.handleInput("\x1b[B");
				return true;
			case "k":
				if (op) {
					this.pendingOp = null;
					const startLine = Math.max(0, cur.line - count);
					this.moveTo(startLine, 0);
					this.applyLineOperator(op, cur.line - startLine + 1);
					return true;
				}
				for (let i = 0; i < count; i++) super.handleInput("\x1b[A");
				return true;
			case "0":
				targetOff = this.toOffset(lines, cur.line, 0);
				break;
			case "^": {
				const idx = (lines[cur.line] ?? "").search(/\S/);
				targetOff = this.toOffset(lines, cur.line, idx === -1 ? 0 : idx);
				break;
			}
			case "$": {
				const lineLen = (lines[cur.line] ?? "").length;
				targetOff = this.toOffset(lines, cur.line, op ? lineLen : Math.max(0, lineLen - 1));
				break;
			}
			case "w":
			case "W":
				for (let i = 0; i < count; i++) {
					targetOff = this.computeWordForward(text, targetOff, key === "W", Boolean(op));
				}
				break;
			case "b":
			case "B":
				for (let i = 0; i < count; i++) {
					targetOff = this.computeWordBack(text, targetOff, key === "B");
				}
				break;
			case "e":
			case "E":
				inclusive = true;
				for (let i = 0; i < count; i++) {
					targetOff = this.computeWordEnd(text, targetOff, key === "E");
				}
				break;
			case "G": {
				const targetLine = Math.max(0, lines.length - 1);
				if (op) {
					this.pendingOp = null;
					this.applyLineOperator(op, targetLine - cur.line + 1);
					return true;
				}
				this.moveTo(targetLine, 0);
				return true;
			}
			case "%": {
				const match = this.computeMatchingBracket(text, startOff);
				if (match === null) {
					this.pendingOp = null;
					return true;
				}
				inclusive = true;
				targetOff = match;
				break;
			}
		}

		if (op) {
			this.pendingOp = null;
			const endOff = inclusive && targetOff >= startOff ? targetOff + 1 : targetOff;
			this.applyOperatorRange(op, startOff, endOff);
		} else {
			const pos = this.fromOffset(lines, targetOff);
			this.moveTo(pos.line, pos.col);
		}
		return true;
	}

	render(width: number): string[] {
		const lines = super.render(width);
		if (lines.length === 0) return lines;

		let label: string;
		if (this.mode === "command") {
			label = ` :${this.commandBuf} `;
		} else {
			const pending = `${this.countBuf}${this.pendingOp ?? ""}${this.pendingG ? "g" : ""}${this.pendingReplace ? "r" : ""}${this.pendingFind ?? ""}`;
			const tag = this.mode === "normal" ? "NORMAL" : "INSERT";
			label = pending ? ` ${tag} [${pending}] ` : ` ${tag} `;
		}

		const last = lines.length - 1;
		if (visibleWidth(lines[last]!) >= label.length) {
			lines[last] = truncateToWidth(lines[last]!, Math.max(0, width - label.length), "") + label;
		}
		return lines;
	}
}

export default function vimEditorExtension(pi: ExtensionAPI) {
	let enabled = true;

	const installEditor = (ctx: ExtensionContext) => {
		ctx.ui.setEditorComponent((tui, theme, kb) => {
			const editor = new VimEditor(tui, theme, kb, (exCmd) => {
				const [verb] = exCmd.split(/\s+/);
				if (verb === "q" || verb === "quit") {
					ctx.ui.notify("vim: use Ctrl+D or /quit to exit", "info");
				} else if (verb === "vim") {
					enabled = false;
					ctx.ui.setEditorComponent(undefined);
					setTerminalCursorColor("reset");
					ctx.ui.notify("vim: disabled (run /vim to re-enable)", "info");
				} else if (
					[
						"reload",
						"mush",
						"mode",
						"diff",
						"theme",
						"xenv",
						"rubric",
						"check",
						"decide",
						"mem",
						"ep",
						"body",
						"mind",
						"spirit",
						"admit",
						"fly",
					].includes(verb ?? "")
				) {
					pi.sendUserMessage(`/${exCmd}`, { expandPromptTemplates: true });
				} else {
					ctx.ui.notify(
						`vim: unknown ex command :${verb} (try :w :reload :fly :mem :admit :decide :rubric :check :xenv :mode :theme :diff :vim)`,
						"warning",
					);
				}
			});

			// Seed shell-like Up/Down history from disk + current session branch (oldest -> newest)
			const seeded = [...loadSavedHistory(), ...extractSessionUserHistory(ctx)];
			for (const entry of seeded) {
				editor.addToHistory(entry);
			}
			return editor;
		});
	};

	pi.on("session_start", (_event, ctx) => {
		if (enabled && ctx.hasUI) {
			installEditor(ctx);
		}
	});

	pi.on("session_shutdown", () => {
		setTerminalCursorColor("reset");
	});

	pi.registerCommand("vim", {
		description: "Toggle hardcore Vim modal editor on/off",
		handler: async (_args, ctx) => {
			enabled = !enabled;
			if (enabled) {
				installEditor(ctx);
				ctx.ui.notify("vim: ON (Esc=NORMAL, i=INSERT, :w=submit)", "info");
			} else {
				ctx.ui.setEditorComponent(undefined);
				setTerminalCursorColor("reset");
				ctx.ui.notify("vim: OFF (standard editor)", "info");
			}
		},
	});
}
