/**
 * status — Shared Green / Yellow / Red health & threshold primitives for Mush
 */

export type Health = "green" | "yellow" | "red";
export type OptionalHealth = "none" | Health;

export interface Threshold {
	yellow: number;
	red: number;
}

export function healthOf(value: number, limit: Threshold): Health {
	if (value >= limit.red) return "red";
	if (value >= limit.yellow) return "yellow";
	return "green";
}

export function worstHealth(levels: readonly OptionalHealth[]): OptionalHealth {
	if (levels.includes("red")) return "red";
	if (levels.includes("yellow")) return "yellow";
	if (levels.includes("green")) return "green";
	return "none";
}

export function healthToNotifyLevel(level: OptionalHealth): "info" | "warning" | "error" {
	if (level === "red") return "error";
	if (level === "yellow") return "warning";
	return "info";
}
