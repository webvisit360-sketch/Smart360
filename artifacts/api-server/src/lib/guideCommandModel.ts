import { calculateCreatorC1Cost } from "./creatorC1";
import { HOST_IMPORT_MODEL, type HostImportVisual } from "./hostOnboardingImport";
import type { ModelPlan } from "./guideCommandPlan";

export type GuideCommandModel = (input: {
  system: string;
  user: string;
  schema: object;
  images: HostImportVisual[];
}) => Promise<{ content: ModelPlan | null; inputTokens: number; outputTokens: number; costUsd: number | null }>;

let override: GuideCommandModel | null = null;
/** Tests only. */
export function setGuideCommandModelForTests(model: GuideCommandModel | null): void {
  override = model;
}

export const guideCommandModel: GuideCommandModel = async (input) => {
  if (override) return override(input);
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  const response = await openai.chat.completions.create({
    model: HOST_IMPORT_MODEL,
    reasoning_effort: "high",
    max_completion_tokens: 32_000,
    messages: [
      { role: "system", content: input.system },
      {
        role: "user",
        content: input.images.length
          ? [
              { type: "text" as const, text: input.user },
              ...input.images.flatMap((image) => [
                { type: "text" as const, text: image.header },
                ...(image.dataUrl ? [{ type: "image_url" as const, image_url: { url: image.dataUrl, detail: "low" as const } }] : []),
              ]),
            ]
          : input.user,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "guide_command_plan", strict: true, schema: input.schema as Record<string, unknown> },
    },
  }, { signal: AbortSignal.timeout(300_000) });
  const content = response.choices[0]?.message?.content;
  const provider = response as unknown as {
    cost?: number;
    usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  };
  const inputTokens = provider.usage?.prompt_tokens ?? 0;
  const outputTokens = provider.usage?.completion_tokens ?? 0;
  return {
    content: content ? JSON.parse(content) as ModelPlan : null,
    inputTokens,
    outputTokens,
    costUsd: provider.cost ?? provider.usage?.cost ?? calculateCreatorC1Cost({
      inputTokens, outputTokens,
      cachedInputTokens: provider.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: 0,
    }),
  };
};
