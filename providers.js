// Model providers. Each run() streams thinking and text through callbacks and resolves with the full text.
import Anthropic from "@anthropic-ai/sdk";

export const CLAUDE_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
];

export function describeError(err) {
  if (err?.name === "AbortError" || err instanceof Anthropic.APIUserAbortError) return "Stopped";
  if (err instanceof Anthropic.AuthenticationError) return "Claude rejected the API key. Open Settings and paste a valid key.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key can't use that model.";
  if (err instanceof Anthropic.NotFoundError) return "Model not found for this API key.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by Claude. Lower the team size or wait a minute.";
  if (err instanceof Anthropic.BadRequestError) return "Claude rejected the request: " + err.message;
  if (err instanceof Anthropic.APIConnectionError) return "Can't reach Claude. Check your internet connection.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status}: ${err.message}`;
  return err?.message || String(err);
}

export class ClaudeProvider {
  constructor({ apiKey, model, effort }) {
    // Without a pasted key the SDK uses ANTHROPIC_API_KEY or an `ant auth login` profile.
    this.client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
    this.model = model || "claude-opus-5-5";
    this.effort = effort || "medium";
    this.label = (CLAUDE_MODELS.find((m) => m.id === this.model) || { label: this.model }).label;
  }

  async run({ system, user, onText, onThinking, signal }) {
    const params = {
      model: this.model,
      max_tokens: 64000,
      system,
      messages: [{ role: "user", content: user }],
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: this.effort },
    };
    // Server-side refusal fallback (routes a declined request to a suitable model inside the same call).
    if (this.model !== "claude-haiku-5-5") {
      params.betas = ["server-side-fallback-2026-07-01"];
      params.fallbacks = "default";
    }
    const stream = this.client.beta.messages.stream(params, { signal });
    for await (const ev of stream) {
      if (ev.type === "content_block_delta") {
        if (ev.delta.type === "text_delta") onText(ev.delta.text);
        else if (ev.delta.type === "thinking_delta") onThinking(ev.delta.thinking);
      }
    }
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") {
      const why = msg.stop_details?.explanation || msg.stop_details?.category || "safety policy";
      throw new Error("Claude declined this part of the task (" + why + ").");
    }
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const tokens = (msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0);
    return { text, tokens, truncated: msg.stop_reason === "max_tokens" };
  }
}

export class OllamaProvider {
  constructor({ model, host }) {
    this.model = model;
    this.host = host || "http://127.0.0.1:11434";
    this.label = "Ollama · " + model;
  }

  static async models(host = "http://127.0.0.1:11434") {
    try {
      const r = await fetch(host + "/api/tags", { signal: AbortSignal.timeout(2500) });
      const j = await r.json();
      return (j.models || []).map((m) => m.name);
    } catch {
      return [];
    }
  }

  async run({ system, user, onText, signal }) {
    let r;
    try {
      r = await fetch(this.host + "/api/chat", {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          // small local models can loop; cap each answer and discourage repetition
          options: { num_ctx: 8192, num_predict: 1800, repeat_penalty: 1.15 },
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
        }),
      });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new Error("Can't reach Ollama. Start the Ollama app, then try again.");
    }
    if (!r.ok) throw new Error("Ollama error " + r.status + ": " + (await r.text()).slice(0, 200));
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "", text = "", tokens = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let j;
        try { j = JSON.parse(line); } catch { continue; }
        if (j.error) throw new Error("Ollama error: " + j.error);
        const piece = j.message?.content || "";
        if (piece) { text += piece; onText(piece); }
        if (j.done) tokens = (j.prompt_eval_count || 0) + (j.eval_count || 0);
      }
    }
    return { text, tokens, truncated: false };
  }
}
