import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.assign(globalThis, {
	window,
	document,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	HTMLInputElement: window.HTMLInputElement,
	HTMLButtonElement: window.HTMLButtonElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id),
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { createRoot } = await import("react-dom/client");
const { AgentSection, composeTeachingLanguage } = await import("../components/settings/agent-section.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");

const originalFetch = globalThis.fetch;
let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
	await act(async () => root?.unmount());
	host?.remove();
	root = undefined;
	host = undefined;
	globalThis.fetch = originalFetch;
});

test("composeTeachingLanguage sets explicit code and clears key on auto", () => {
	const withFrench = composeTeachingLanguage({ workerRequestConcurrency: 4 }, "fr");
	assert.deepEqual(withFrench, { workerRequestConcurrency: 4, teachingLanguage: "fr" });

	const backToAuto = composeTeachingLanguage(withFrench, "auto");
	assert.deepEqual(backToAuto, { workerRequestConcurrency: 4 });
	assert.equal("teachingLanguage" in backToAuto, false);
});

test("AgentSection renders Teaching language dropdown and selects French", async () => {
	const updates: unknown[] = [];
	globalThis.fetch = async (input) => {
		const url = String(input);
		if (url === "/api/models") {
			return Response.json({
				models: [],
				defaults: null,
				rolePins: { researcher: null, demoBuilder: null, visualMaker: null, extractor: null, auditor: null, sideQuestion: null },
				slots: { strong: null, cheap: null, vision: null },
				providers: [],
			});
		}
		if (url === "/api/settings/prompts") return Response.json({ teacher: [], prober: [], practice: [] });
		if (url === "/api/keys") return Response.json({ keys: [] });
		if (url === "/api/search") return Response.json({ available: false, engine: null, reason: "No search key" });
		return Response.json({});
	};

	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	await act(async () => root!.render(
		<InteractionLayersProvider>
			<AgentSection
				agent={{}}
				models={{}}
				graph={{ enabled: true }}
				compaction={{}}
				onSectionChange={(next) => { updates.push(next); return true; }}
				onModelsChange={() => {}}
				onCompactionChange={() => true}
			/>
		</InteractionLayersProvider>,
	));

	const trigger = document.querySelector<HTMLElement>('[data-testid="teaching-language-trigger"]');
	assert.ok(trigger);
	assert.match(trigger.textContent ?? "", /Auto \(match learner\)/);

	await act(async () => trigger.dispatchEvent(new window.Event("click", { bubbles: true })));
	const frenchOption = document.querySelector<HTMLElement>('[data-testid="teaching-language-fr"]');
	assert.ok(frenchOption);
	await act(async () => frenchOption.dispatchEvent(new window.Event("click", { bubbles: true })));

	assert.deepEqual(updates, [{ teachingLanguage: "fr" }]);
});
