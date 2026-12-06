import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { authEnvRecord } from "../core/auth-env.ts";
import type { VertexStatus } from "../core/contracts/vertex.ts";
import { readSettings } from "../store/settings.ts";

export const VERTEX_ENV_VARS = [
	"GOOGLE_CLOUD_PROJECT",
	"GCLOUD_PROJECT",
	"GOOGLE_CLOUD_LOCATION",
	"GOOGLE_APPLICATION_CREDENTIALS",
] as const;

function nonEmpty(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

function envKeysIgnored(): boolean {
	return process.env.LH_IGNORE_ENV_KEYS === "1";
}

function posixAdcPath(): string {
	return path.join(os.homedir(), ".config", "gcloud", "application_default_credentials.json");
}

function windowsAdcPath(): string | undefined {
	const appData = process.platform === "win32" ? nonEmpty(process.env.APPDATA) : undefined;
	return appData ? path.join(appData, "gcloud", "application_default_credentials.json") : undefined;
}

export function detectVertexAdc(): { present: boolean; path: string; source: "env" | "default" | "none" } {
	if (!envKeysIgnored()) {
		const explicit = nonEmpty(process.env.GOOGLE_APPLICATION_CREDENTIALS);
		if (explicit) {
			const present = fs.existsSync(explicit);
			return { present, path: explicit, source: present ? "env" : "none" };
		}
	}
	const defaultPath = posixAdcPath();
	if (fs.existsSync(defaultPath)) {
		return { present: true, path: defaultPath, source: "default" };
	}
	const winPath = windowsAdcPath();
	if (winPath && fs.existsSync(winPath)) {
		return { present: true, path: winPath, source: "default" };
	}
	return { present: false, path: winPath ?? defaultPath, source: "none" };
}

function realEnvValue(name: string): string | undefined {
	if (envKeysIgnored()) return undefined;
	const record = authEnvRecord();
	if (!record.realEnv.has(name) && record.fillGap.has(name)) return undefined;
	return nonEmpty(process.env[name]);
}

function reflectVertexVar(envVar: string, storedValue: string | undefined): void {
	const record = authEnvRecord();
	const ownedByRealEnv = !envKeysIgnored() && (
		record.realEnv.has(envVar)
		|| (envVar === "GOOGLE_CLOUD_PROJECT" && record.realEnv.has("GCLOUD_PROJECT"))
	);
	if (ownedByRealEnv) return;
	// Respect direct test/process overrides set without initAuthEnv().
	if (!envKeysIgnored() && nonEmpty(process.env[envVar]) && !record.fillGap.has(envVar)) return;
	if (storedValue) {
		process.env[envVar] = storedValue;
		record.fillGap.add(envVar);
	} else if (record.fillGap.has(envVar)) {
		delete process.env[envVar];
		record.fillGap.delete(envVar);
	}
}

export function syncVertexEnv(): void {
	const stored = readSettings()?.vertex;
	reflectVertexVar("GOOGLE_CLOUD_PROJECT", nonEmpty(stored?.project));
	reflectVertexVar("GOOGLE_CLOUD_LOCATION", nonEmpty(stored?.location));
}

export function vertexStatus(): VertexStatus {
	const stored = readSettings()?.vertex;
	const envProject = realEnvValue("GOOGLE_CLOUD_PROJECT") ?? realEnvValue("GCLOUD_PROJECT");
	const envLocation = realEnvValue("GOOGLE_CLOUD_LOCATION");
	const storedProject = nonEmpty(stored?.project);
	const storedLocation = nonEmpty(stored?.location);

	const project = envProject ?? storedProject ?? "";
	const location = envLocation ?? storedLocation ?? "";
	const projectSource: VertexStatus["projectSource"] = envProject ? "env" : storedProject ? "settings" : "none";
	const locationSource: VertexStatus["locationSource"] = envLocation ? "env" : storedLocation ? "settings" : "none";

	const adc = detectVertexAdc();
	return {
		project,
		location,
		projectSource,
		locationSource,
		adcPresent: adc.present,
		adcPath: adc.path,
		adcSource: adc.source,
		ready: Boolean(project && location && adc.present),
	};
}

export function vertexAvailable(): boolean {
	return vertexStatus().ready;
}
