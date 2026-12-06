import { NOVA_3_LANGUAGES } from "./dictation.ts";

const TEACHING_LANGUAGE_ITEMS = NOVA_3_LANGUAGES
	.map(([label, codes]) => ({ code: codes[0], label }))
	.sort((a, b) => a.label.localeCompare(b.label, "en"));

export type TeachingLanguage = (typeof NOVA_3_LANGUAGES)[number][1][0];

export const TEACHING_LANGUAGES: readonly { code: "auto" | TeachingLanguage; label: string }[] = [
	{ code: "auto", label: "Auto (match learner)" },
	...TEACHING_LANGUAGE_ITEMS,
];

const TEACHING_LANGUAGE_CODES: ReadonlySet<string> = new Set(TEACHING_LANGUAGE_ITEMS.map((item) => item.code));

export function isTeachingLanguage(value: unknown): value is TeachingLanguage {
	return typeof value === "string" && TEACHING_LANGUAGE_CODES.has(value);
}

export function teachingLanguageLabel(code: TeachingLanguage | undefined): string {
	if (!code) return "Auto (match learner)";
	return TEACHING_LANGUAGE_ITEMS.find((item) => item.code === code)?.label ?? code;
}

export type TeachingLanguageScope = "conversation" | "side" | "visual" | "demo" | "extraction";

export function teachingLanguageInstruction(
	code: TeachingLanguage | undefined,
	scope: TeachingLanguageScope = "conversation",
): string {
	if (!code) return "";
	const label = teachingLanguageLabel(code);
	switch (scope) {
		case "side":
			return `## Language\n\nWrite every answer in ${label} (${code}).`;
		case "visual":
			return `## Language\n\nWrite all visible SVG labels, titles, axis text, annotations, and teacher notes in ${label} (${code}).`;
		case "demo":
			return `## Language\n\nWrite all visible demo text, titles, labels, controls, explanations, and builder notes in ${label} (${code}). Keep HTML/CSS/JS identifiers unchanged.`;
		case "extraction":
			return `LANGUAGE: Write every proposition \`name\` and \`statement\` in ${label} (${code}) (preserving exact technical terms or proper nouns where standard).`;
		case "conversation":
			return `## Language\n\nWrite all learner-facing output in ${label} (${code}): prose, plans and Mermaid node labels, \`quiz\` / \`recall\` / \`ask_user_question\` prompts, options, explanations, \`problem\` statements, hints, \`conclude\` verdicts, and sub-agent briefs. Keep tool names, JSON field names, code identifiers, and Mermaid node slug IDs (\`a-z\`, \`0-9\`, \`-\`, \`_\`) unchanged.`;
	}
}
