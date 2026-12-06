import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type ToolCall } from "@earendil-works/pi-ai";
import {
	TEACHING_LANGUAGES,
	isTeachingLanguage,
	teachingLanguageInstruction,
	teachingLanguageLabel,
} from "../src/core/teaching-language.ts";
import { sanitizeUserSettings } from "../src/core/settings.ts";
import { parseAgentSettingsBody } from "../src/server/settings-body.ts";
import { composeInstructions } from "../src/agent/teacher-agent.ts";
import { composeSideChatInstructions } from "../src/agent/side-chat.ts";
import { runDemoBuilder } from "../src/agent/subagents/demo-builder.ts";
import { runVisualMaker } from "../src/agent/subagents/visual-maker.ts";
import type { HeadlessApi } from "../src/agent/subagents/headless.ts";
import type { PiEngine } from "../src/agent/models.ts";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-teaching-lang-"));
process.env.LH_DATA_DIR = TMP;
const { createExtractionPipeline } = await import("../src/agent/subagents/extraction.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { chatStore } = await import("../src/store/chats.ts");

after(() => {
	fs.rmSync(TMP, { recursive: true, force: true });
});

function captureSystemPromptEngine(toolCalls: Array<{ name: string; args: ToolCall["arguments"] }>, finalText: string): {
	engine: PiEngine;
	prompts: string[];
} {
	const prompts: string[] = [];
	const steps = [
		...toolCalls.map((call, idx) =>
			fauxAssistantMessage([fauxToolCall(call.name, call.args, { id: `call_${idx}` })], { stopReason: "toolUse" }),
		),
		fauxAssistantMessage(finalText),
	];
	const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
	faux.setResponses(steps);
	const engine: PiEngine = {
		model: faux.getModel(),
		streamFn: (model, context, options) => {
			for (const msg of context.messages) {
				if (msg.role === "system" && typeof msg.content === "string") prompts.push(msg.content);
			}
			return faux.streamSimple(model, context, options);
		},
	};
	return { engine, prompts };
}

const fakeHeadless: HeadlessApi = {
	available: () => true,
	unavailableReason: () => null,
	runDemo: async () => ({
		consoleErrors: [],
		pageErrors: [],
		failedRequests: [],
		ok: true,
	}),
	renderSvg: async () => {
		const canvas = createCanvas(1, 1);
		canvas.getContext("2d").fillRect(0, 0, 1, 1);
		return canvas.toBuffer("image/png");
	},
	renderPdfPages: async () => [],
};

describe("teachingLanguage core catalog, sanitizer, and parser", () => {
	it("exposes auto first plus French and validates codes strictly", () => {
		assert.equal(TEACHING_LANGUAGES[0]?.code, "auto");
		assert.equal(isTeachingLanguage("fr"), true);
		assert.equal(isTeachingLanguage("auto"), false);
		assert.equal(isTeachingLanguage("xx-invalid"), false);
		assert.equal(teachingLanguageLabel(undefined), "Auto (match learner)");
		assert.equal(teachingLanguageLabel("fr"), "French");
		assert.equal(teachingLanguageInstruction(undefined, "conversation"), "");
		assert.match(teachingLanguageInstruction("fr", "conversation"), /French \(fr\)/);
	});

	it("sanitizes and parses agent.teachingLanguage cleanly", () => {
		assert.equal(sanitizeUserSettings({ version: 1, agent: { teachingLanguage: "fr" } })?.agent?.teachingLanguage, "fr");
		assert.equal(sanitizeUserSettings({ version: 1, agent: { teachingLanguage: "invalid" } })?.agent?.teachingLanguage, undefined);
		assert.deepEqual(parseAgentSettingsBody({ teachingLanguage: "fr" }), { ok: true, settings: { teachingLanguage: "fr" } });
		assert.deepEqual(parseAgentSettingsBody({}), { ok: true, settings: {} });
		assert.equal(parseAgentSettingsBody({ teachingLanguage: "auto" }).ok, false);
		assert.equal(parseAgentSettingsBody({ teachingLanguage: 123 }).ok, false);
	});
});

describe("teachingLanguage prompt injection across agents and subagents", () => {
	it("preserves byte-identical source prompts when unset and appends Language section when set", () => {
		for (const kind of ["prober", "teacher", "practice"] as const) {
			const baseline = composeInstructions(kind);
			assert.equal(composeInstructions(kind, undefined, undefined), baseline);
			const french = composeInstructions(kind, undefined, "fr");
			assert.ok(french.startsWith(baseline));
			assert.match(french, /## Language[\s\S]*French \(fr\)/);
			assert.match(french, /Mermaid node slug IDs/);
		}
		const sideBaseline = composeSideChatInstructions();
		assert.equal(composeSideChatInstructions(undefined, undefined), sideBaseline);
		const sideFrench = composeSideChatInstructions(undefined, "fr");
		assert.ok(sideFrench.startsWith(sideBaseline));
		assert.match(sideFrench, /French \(fr\)/);
	});

	it("forwards teachingLanguage into visual-maker and demo-builder system prompts", async () => {
		const visual = captureSystemPromptEngine(
			[
				{ name: "write_svg", args: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" fill="white"/></svg>' } },
				{ name: "render_svg", args: {} },
			],
			"Figure prête.",
		);
		const visualRes = await runVisualMaker(
			{ brief: "Diagramme simple" },
			{ engine: visual.engine, headless: fakeHeadless, teachingLanguage: "fr" },
		);
		assert.ok(visualRes.svg);
		assert.match(visual.prompts[0] ?? "", /French \(fr\)/);

		const demo = captureSystemPromptEngine(
			[
				{ name: "write_demo", args: { html: "<!doctype html><html><body>Démo</body></html>" } },
				{ name: "run_demo", args: {} },
			],
			"Démo prête.",
		);
		const demoRes = await runDemoBuilder(
			{ title: "Oscillateur", brief: "Montrer l'onde" },
			{ engine: demo.engine, headless: fakeHeadless, teachingLanguage: "fr" },
		);
		assert.ok(demoRes.html);
		assert.match(demo.prompts[0] ?? "", /French \(fr\)/);
	});

	it("forwards getTeachingLanguage into graph extraction", async () => {
		const extractor = captureSystemPromptEngine(
			[{ name: "submit_findings", args: { propositions: [{ id: "p1", name: "Idée", statement: "Une idée claire." }], chains: [] } }],
			"Done.",
		);
		const auditor = captureSystemPromptEngine(
			[{ name: "submit_review", args: { links: [] } }],
			"Done.",
		);
		const pipeline = createExtractionPipeline({
			chatStore,
			graphStore,
			extractor: extractor.engine,
			auditor: auditor.engine,
			getTeachingLanguage: () => "fr",
		});
		await pipeline.importNotes({ filePath: path.join(TMP, "notes.md"), text: "Some notes about physics." });
		assert.match(extractor.prompts[0] ?? "", /LANGUAGE:.*French \(fr\)/);
	});
});
