// Step 4 of a diagnosis: ask Claude. The model gets no tools, so the worst a manipulated answer can do is be wrong,
// and verify.js checks the answer before anyone reads it.
const Anthropic = require('@anthropic-ai/sdk');

const MODEL = 'claude-opus-5-5';

// prompt is { system, user, schema } from prompt.js. Returns the diagnosis object the schema describes.
// The client reads its credentials from the environment (ANTHROPIC_API_KEY).
async function generateDiagnosis(prompt, client = new Anthropic()) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.user }],
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: prompt.schema } },
    // Incident logs can hold attack traffic, which a safety classifier may decline to analyze.
    // With fallbacks on, a declined request is retried on another model inside the same call.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  });

  if (response.stop_reason === 'refusal') {
    throw new Error(`the model declined to analyze this window (${response.stop_details?.category ?? 'no category given'})`);
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error('the diagnosis was cut off before it finished');
  }
  const text = response.content.find((block) => block.type === 'text')?.text;
  if (!text) {
    throw new Error('the model returned no text');
  }
  return { diagnosis: JSON.parse(text), model: response.model, usage: response.usage };
}

module.exports = { generateDiagnosis, MODEL };
