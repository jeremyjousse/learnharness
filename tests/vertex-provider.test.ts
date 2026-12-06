import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-vertex-provider-"));
const HOME_DIR = path.join(TMP, "home");
const DATA_DIR = path.join(TMP, "data");
const AUTH_FILE = path.join(TMP, "auth.json");
fs.mkdirSync(HOME_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(AUTH_FILE, "{}\n");

const originalEnv = { ...process.env };
for (const name of [
	"GOOGLE_CLOUD_PROJECT",
	"GCLOUD_PROJECT",
	"GOOGLE_CLOUD_LOCATION",
	"GOOGLE_APPLICATION_CREDENTIALS",
	"LH_IGNORE_ENV_KEYS",
]) {
	delete process.env[name];
}
process.env.HOME = HOME_DIR;
process.env.LH_DATA_DIR = DATA_DIR;
process.env.LH_AUTH_FILE = AUTH_FILE;
process.env.GOOGLE_CLOUD_PROJECT = "env-boot-project";

const { sanitizeUserSettings, providerKeyMissing, isProviderKeyRefusal } = await import("../src/core/settings.ts");
const { authEnvRecord } = await import("../src/core/auth-env.ts");
const { externalCliEnv } = await import("../src/core/auth-env.ts");
const { PUT } = await import("../app/api/settings/[section]/route.ts");
const { GET } = await import("../app/api/vertex/route.ts");
const { writeSettings } = await import("../src/store/settings.ts");
const { initAuthEnv, providerKeyPresent } = await import("../src/server/keys.ts");
const { catalogProviders, modelCatalog } = await import("../src/server/model-catalog.ts");
const { syncVertexEnv, vertexStatus } = await import("../src/server/vertex.ts");

function defaultAdcFile() {
	return path.join(HOME_DIR, ".config", "gcloud", "application_default_credentials.json");
}

function writeAdc(filePath = defaultAdcFile()) {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, JSON.stringify({ type: "authorized_user" }));
}

function removeAdc(filePath = defaultAdcFile()) {
	fs.rmSync(filePath, { force: true });
}

async function putVertex(body: unknown) {
	return PUT(
		new Request("http://test/api/settings/vertex", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
		{ params: Promise.resolve({ section: "vertex" }) },
	);
}

beforeEach(() => {
	delete process.env.LH_IGNORE_ENV_KEYS;
	delete process.env.GOOGLE_CLOUD_LOCATION;
	delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
	delete process.env.GCLOUD_PROJECT;
	process.env.GOOGLE_CLOUD_PROJECT = "env-boot-project";
	authEnvRecord().fillGap.delete("GOOGLE_CLOUD_LOCATION");
	removeAdc();
	writeSettings({ version: 1 });
	syncVertexEnv();
});

after(() => {
	process.env = originalEnv;
	fs.rmSync(TMP, { recursive: true, force: true });
});

describe("google-vertex ADC + project/location integration", () => {
	it("sanitizes vertex settings cleanly and builds actionable refusal messages", () => {
		const sanitized = sanitizeUserSettings({
			version: 1,
			vertex: { project: "  proj-1 ", location: " global " },
		});
		assert.deepEqual(sanitized?.vertex, { project: "proj-1", location: "global" });

		const bad = sanitizeUserSettings({ version: 1, vertex: { project: "   ", location: 42 } });
		assert.deepEqual(bad?.vertex, {});

		const missing = providerKeyMissing("google-vertex", ["strong"]);
		assert.match(missing.error, /Google Vertex AI is unavailable/);
		assert.equal(isProviderKeyRefusal(missing.error), true);
	});

	it("respects env-wins for boot project while reflecting settings location into process.env", async () => {
		writeAdc();
		const res = await putVertex({ project: "ui-project", location: "global" });
		assert.equal(res.status, 200);

		const status = await (await GET()).json();
		assert.equal(status.project, "env-boot-project");
		assert.equal(status.projectSource, "env");
		assert.equal(status.location, "global");
		assert.equal(status.locationSource, "settings");
		assert.equal(status.adcPresent, true);
		assert.equal(status.adcSource, "default");
		assert.equal(status.ready, true);

		assert.equal(process.env.GOOGLE_CLOUD_PROJECT, "env-boot-project");
		assert.equal(process.env.GOOGLE_CLOUD_LOCATION, "global");
		assert.equal(externalCliEnv().GOOGLE_CLOUD_PROJECT, "env-boot-project");
		assert.equal(externalCliEnv().GOOGLE_CLOUD_LOCATION, undefined, "fill-gapped location is stripped from external CLIs");

		assert.equal(providerKeyPresent("google-vertex"), true);
		assert.equal(catalogProviders().find((p) => p.id === "google-vertex")?.keyPresent, true);
		assert.ok(modelCatalog().models.some((m) => m.provider === "google-vertex"));
	});

	it("requires local ADC file and re-checks dynamically when ADC appears or disappears", async () => {
		await putVertex({ location: "us-central1" });
		assert.equal(vertexStatus().adcPresent, false);
		assert.equal(providerKeyPresent("google-vertex"), false);
		assert.equal(catalogProviders().find((p) => p.id === "google-vertex")?.keyPresent, false);
		assert.equal(modelCatalog().models.some((m) => m.provider === "google-vertex"), false);

		const customAdc = path.join(TMP, "sa-key.json");
		writeAdc(customAdc);
		process.env.GOOGLE_APPLICATION_CREDENTIALS = customAdc;

		const status = vertexStatus();
		assert.equal(status.adcPresent, true);
		assert.equal(status.adcSource, "env");
		assert.equal(status.adcPath, customAdc);
		assert.equal(providerKeyPresent("google-vertex"), true);
		assert.ok(modelCatalog().models.some((m) => m.provider === "google-vertex"));
	});

	it("clears fill-gapped location on {} disconnect without touching real env project", async () => {
		writeAdc();
		await putVertex({ location: "europe-west1" });
		assert.equal(process.env.GOOGLE_CLOUD_LOCATION, "europe-west1");

		const res = await putVertex({});
		assert.equal(res.status, 200);
		assert.equal(process.env.GOOGLE_CLOUD_LOCATION, undefined);
		assert.equal(process.env.GOOGLE_CLOUD_PROJECT, "env-boot-project");
		assert.equal(providerKeyPresent("google-vertex"), false);
	});

	it("honors LH_IGNORE_ENV_KEYS=1 by hiding env project/credentials while keeping settings values", async () => {
		writeAdc();
		process.env.LH_IGNORE_ENV_KEYS = "1";
		initAuthEnv();
		assert.equal(process.env.GOOGLE_CLOUD_PROJECT, undefined);
		assert.equal(vertexStatus().ready, false);

		await putVertex({ project: "settings-only-project", location: "global" });
		const status = vertexStatus();
		assert.equal(status.project, "settings-only-project");
		assert.equal(status.projectSource, "settings");
		assert.equal(status.location, "global");
		assert.equal(status.ready, true);
		assert.equal(process.env.GOOGLE_CLOUD_PROJECT, "settings-only-project");
	});
});
