import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderTemplate, splitPrompt } from "@/lib/ai/llm";
import {
  CONTENT_TONES,
  VALIDATION_CHECK_KEYS,
  INSIGHT_FIELDS,
} from "@/lib/types";

function load(name: string): string {
  return readFileSync(path.join(process.cwd(), "prompts", `${name}.md`), "utf8");
}

/**
 * These tests exist because a real bug shipped once: `splitPrompt` stopped at the next
 * `##` heading, which silently dropped the `## OUTPUT SCHEMA` section. The model was told
 * to "match the schema" without ever being shown it. Schema keys are now asserted here.
 */
describe("prompt assembly", () => {
  it("extracts a system block from every prompt", () => {
    for (const name of ["news-analysis", "instagram-generation", "content-validation"]) {
      const { system } = splitPrompt(load(name));
      expect(system.length, `${name} system block is too short`).toBeGreaterThan(500);
    }
  });

  it("includes the OUTPUT SCHEMA section in the analysis template", () => {
    const { template } = splitPrompt(load("news-analysis"));
    for (const field of INSIGHT_FIELDS) {
      expect(template, `analysis template is missing ${field}`).toContain(field);
    }
  });

  it("includes the OUTPUT SCHEMA section in the validation template", () => {
    const { template } = splitPrompt(load("content-validation"));
    for (const check of VALIDATION_CHECK_KEYS) {
      expect(template, `validation template is missing ${check}`).toContain(check);
    }
    expect(template).toContain("approvalRecommendation");
    expect(template).toContain("blockingIssues");
  });

  it("includes the required response shape in the generation template", () => {
    const { template } = splitPrompt(load("instagram-generation"));
    for (const key of ["contentTitle", "angle", "audienceInsight", "hook", "caption", "carousel", "cta", "hashtags", "sources"]) {
      expect(template, `generation template is missing ${key}`).toContain(key);
    }
  });

  it("excludes the human-only worked example from the template", () => {
    const { template } = splitPrompt(load("instagram-generation"));
    expect(template).not.toContain("WORKED EXAMPLE");
  });

  it("documents every tone the application can send", () => {
    // Tone, objective and format definitions live in the USER TEMPLATE, which
    // lib/ai/generate.ts renders and sends as the user message. Asserting on `system`
    // alone could never pass, because parameter definitions are not part of that block.
    // Match the definition bullet (`- tone:`) rather than the bare word: "educational"
    // also appears inside the `educational-caption` format and the "Educational, not
    // promotional" rule, so a bare substring check would not catch a missing definition.
    const { system, template } = splitPrompt(load("instagram-generation"));
    const modelInput = `${system}\n\n${template}`;
    for (const tone of CONTENT_TONES) {
      expect(modelInput, `generation prompt never defines tone "${tone}"`).toContain(
        `- ${tone}:`,
      );
    }
  });

  it("renders placeholders and leaves unknown ones visible", () => {
    const rendered = renderTemplate("a {{known}} b {{unknown}}", { known: "X" });
    expect(rendered).toBe("a X b {{unknown}}");
  });
});
