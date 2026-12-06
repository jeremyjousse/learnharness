import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { VERTEX_PROVIDER } from "../src/core/auth-keys.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.defineProperty(document, "oninput", { configurable: true, value: null });
Object.assign(globalThis, {
	window,
	document,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	HTMLInputElement: window.HTMLInputElement,
	HTMLSelectElement: window.HTMLSelectElement,
	HTMLButtonElement: window.HTMLButtonElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	MouseEvent: window.MouseEvent,
	KeyboardEvent: window.KeyboardEvent,
	requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id),
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { createRoot } = await import("react-dom/client");
const { KeysSection } = await import("../components/settings/keys-section.tsx");
const { SetupKeysBody } = await import("../components/setup-dialog.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");

const originalFetch = globalThis.fetch;
let root: Root | undefined;
let host: HTMLElement | undefined;

function el(id: string) {
	const node = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
	assert.ok(node, id);
	return node;
}

async function click(id: string) {
	await act(async () => el(id).dispatchEvent(new window.Event("click", { bubbles: true })));
}

afterEach(async () => {
	await act(async () => root?.unmount());
	host?.remove();
	root = undefined;
	host = undefined;
	globalThis.fetch = originalFetch;
});

test("KeysSection offers Google Vertex AI in + Add a provider and saves project + default global location", async () => {
	let vertexState = {
		project: "",
		location: "",
		projectSource: "none",
		locationSource: "none",
		adcPresent: true,
		adcPath: "/tmp/adc.json",
		adcSource: "default",
		ready: false,
	};
	const savedPayloads: unknown[] = [];
	globalThis.fetch = async (input, init) => {
		const url = String(input);
		if (url === "/api/keys") return Response.json({ keys: [], providers: [] });
		if (url.startsWith("/api/custom-provider")) return Response.json({ baseUrl: "", authMode: "keyless", keySource: "none", keyPresent: false, keyReuseRequired: false, models: [], overrides: {}, manualModels: [] });
		if (url === "/api/vertex") return Response.json(vertexState);
		if (url === "/api/settings/vertex" && init?.method === "PUT") {
			const body = JSON.parse(String(init.body)) as { project?: string; location?: string };
			savedPayloads.push(body);
			vertexState = {
				...vertexState,
				project: body.project ?? "",
				location: body.location ?? "",
				projectSource: body.project ? "settings" : "none",
				locationSource: body.location ? "settings" : "none",
				ready: Boolean(body.project && body.location && vertexState.adcPresent),
			};
			return Response.json({ settings: { version: 1, vertex: body } });
		}
		return Response.json({});
	};

	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	await act(async () => root!.render(<InteractionLayersProvider><KeysSection /></InteractionLayersProvider>));

	await click("add-provider");
	await click("provider-option-google-vertex");

	const projectInput = el("vertex-project-input") as HTMLInputElement;
	const locationInput = el("vertex-location-input") as HTMLInputElement;
	assert.equal(locationInput.value, "global");
	assert.match(el("vertex-adc-status").textContent ?? "", /ADC found/);

	await act(async () => {
		projectInput.focus?.();
		Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(projectInput, "demo-gcp-proj");
		projectInput.dispatchEvent(new window.Event("input", { bubbles: true }));
	});
	await click("vertex-save");

	assert.deepEqual(savedPayloads, [{ project: "demo-gcp-proj", location: "global" }]);
	assert.match(el("vertex-status").textContent ?? "", /demo-gcp-proj · global/);
});

test("SetupKeysBody renders VertexSetup when Google Vertex AI is selected", async () => {
	globalThis.fetch = async (input) => {
		if (String(input) === "/api/vertex") {
			return Response.json({
				project: "",
				location: "",
				projectSource: "none",
				locationSource: "none",
				adcPresent: false,
				adcPath: "/Users/test/.config/gcloud/application_default_credentials.json",
				adcSource: "none",
				ready: false,
			});
		}
		return Response.json({});
	};

	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	await act(async () => root!.render(
		<InteractionLayersProvider>
			<SetupKeysBody
				providers={[{ id: VERTEX_PROVIDER.id, envVar: VERTEX_PROVIDER.envVar, label: VERTEX_PROVIDER.label }]}
				provider={{ id: VERTEX_PROVIDER.id, envVar: VERTEX_PROVIDER.envVar, label: VERTEX_PROVIDER.label }}
				value=""
				saving={false}
				error={null}
				menuOpen={false}
				onToggleMenu={() => {}}
				onPick={() => {}}
				onValue={() => {}}
				onSave={() => {}}
				menuAnchor={{ current: null }}
				isVertex
				onVertexSaved={() => {}}
			/>
		</InteractionLayersProvider>,
	));

	assert.ok(el("vertex-editor"));
	assert.match(el("vertex-adc-status").textContent ?? "", /gcloud auth application-default login/);
});
