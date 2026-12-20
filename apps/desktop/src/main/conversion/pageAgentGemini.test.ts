import { describe, expect, it, vi } from "vitest";

const picture: any = { getSize: () => ({ width: 1000, height: 1000 }), resize: () => picture, crop: () => picture, toDataURL: () => "data:image/png;base64,aW1hZ2U=", toBitmap: () => Buffer.alloc(4000000, 255) };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => picture, createFromBitmap: () => picture } }));
const { runPageAgent } = await import("./pageAgent");

/**
 * Gemini's side of Chat Completions: the first call of a reply is signed, the index left out, and a request is refused
 * when a reply before it comes back without its signature, or with one on a call that had none.
 */
function gemini(replies: { name: string; args: unknown }[][]) {
  const signed = new Map<string, string>(), refused: string[] = [];
  let turn = 0;
  const answer = (async (_url: unknown, init?: RequestInit) => {
    const { messages } = JSON.parse(String(init?.body)) as { messages: { role: string; tool_calls?: { id: string; extra_content?: { google?: { thought_signature?: string } } }[] }[] };
    for (const call of messages.flatMap(message => message.role === "assistant" ? message.tool_calls ?? [] : []))
      if (call.extra_content?.google?.thought_signature !== signed.get(call.id)) refused.push(call.id);
    if (refused.length) return new Response(JSON.stringify({ error: { message: "Function call is missing a thought_signature" } }), { status: 400, headers: { "content-type": "application/json" } });
    const reply = turn++, tool_calls = replies[reply].map(({ name, args }, place) => {
      const id = `call_${reply}_${place}`;
      if (!place) signed.set(id, `signature ${reply}`);
      return { id, type: "function", function: { name, arguments: JSON.stringify(args) }, ...(place ? {} : { extra_content: { google: { thought_signature: `signature ${reply}` } } }) };
    });
    const piece = (choice: object) => `data: ${JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 0, model: "gemini", choices: [{ index: 0, ...choice }] })}\n\n`;
    return new Response(`${piece({ delta: { role: "assistant", tool_calls } })}${piece({ delta: {}, finish_reason: "tool_calls" })}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return { fetch: answer, refused, turns: () => turn };
}

describe("a page laid out with Gemini", () => {
  it("sends each signature back with its call, also once the page is written and being looked over", async () => {
    const page = { blocks: [{ heading: "一、算一算。", level: 2 }] };
    const service = gemini([
      [{ name: "write_page", args: page }, { name: "write_page", args: page }],
      [{ name: "write_page", args: page }],
      [{ name: "finish", args: {} }]
    ]);
    const result = await runPageAgent({
      unit: { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 420, heightPt: 595 }] },
      credentials: { provider: "gemini", model: "gemini-4-neon", baseUrl: "https://example.invalid/v1beta/openai", apiKey: "test-only", fetch: service.fetch }, signal: new AbortController().signal
    });
    expect(service.refused).toEqual([]);
    expect(service.turns()).toBe(3);
    expect(result).toMatchObject({ finished: true, blocks: page.blocks });
  });
});
