/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const DAY = 86_400_000;

export const isDesktop =
    typeof phoenix !== "undefined" && phoenix.platform !== "android" && phoenix.platform !== "ios";

export function log(scope: string, ...args: unknown[]) {
    phoenix.log.info(`[${scope}]`, ...args);
}

export function warn(scope: string, ...args: unknown[]) {
    phoenix.log.warn(`[${scope}]`, ...args);
}

export function error(scope: string, ...args: unknown[]) {
    phoenix.log.error(`[${scope}]`, ...args);
}

export function toast(text: string) {
    phoenix.ui.toast(text);
}

export const pad = (id: string | number) => String(id).padStart(20, "0");
export const unpad = (id: string) => id.replace(/^0+/, "") || "0";

export function ids(text: string): string[] {
    return text
        .split(/[\s,;]+/)
        .map((value) => value.trim())
        .filter(Boolean);
}

export function snowflakeTime(id: string): number {
    try {
        return Number((BigInt(id) >> 22n) + 1_420_070_400_000n);
    } catch {
        return 0;
    }
}

export function formatDate(value: number | string | null | undefined): string {
    if (value === null || value === undefined || value === "") return "-";
    const date = typeof value === "number" ? new Date(value) : new Date(value);
    const time = date.getTime();
    if (!Number.isFinite(time)) return "-";
    return date.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

export function formatDuration(ms: number, human = false): string {
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    const totalSeconds = Math.floor(ms / 1000);
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const hours = Math.floor(totalSeconds / 3600) % 24;
    const days = Math.floor(totalSeconds / 86_400);
    if (human) {
        const parts: string[] = [];
        if (days) parts.push(`${days}d`);
        if (hours) parts.push(`${hours}h`);
        if (minutes) parts.push(`${minutes}m`);
        if (seconds || parts.length === 0) parts.push(`${seconds}s`);
        return parts.join(" ");
    }
    const two = (value: number) => String(value).padStart(2, "0");
    if (days) return `${days}d ${two(hours)}:${two(minutes)}:${two(seconds)}`;
    if (hours) return `${hours}:${two(minutes)}:${two(seconds)}`;
    return `${minutes}:${two(seconds)}`;
}

export function relativeFromNow(value: number): string {
    const delta = value - Date.now();
    if (!Number.isFinite(delta)) return "-";
    const abs = Math.abs(delta);
    const suffix = delta >= 0 ? "left" : "ago";
    if (abs < 60_000) return delta >= 0 ? "in a moment" : "just now";
    return `${formatDuration(abs, true)} ${suffix}`;
}

export function truncate(text: string, limit = 80): string {
    return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`;
}

export function asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function asArray<T = unknown>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
}

export function parseJson<T>(text: string | undefined | null): T | undefined {
    if (!text) return undefined;
    try {
        return JSON.parse(text) as T;
    } catch {
        return undefined;
    }
}

export function plural(count: number, one: string, many: string): string {
    return count === 1 ? one : many;
}

/** Resolves with `fallback` if `promise` takes longer than `ms`. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
    let done = false;
    const timer = phoenix.sleep(ms).then(() => {
        if (!done) return fallback;
        return undefined;
    });
    const result = await Promise.race([promise, timer]);
    done = true;
    return result === undefined ? fallback : (result as T);
}

/** Message text that is safe to put in a page section. */
export function plain(value: string | null | undefined): string {
    return value === null || value === undefined ? "-" : value;
}
