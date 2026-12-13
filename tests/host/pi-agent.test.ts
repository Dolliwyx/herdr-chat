import { test } from "node:test";
import assert from "node:assert/strict";
import { Host, idle, startHost } from "./harness.ts";

test("Pi Agent: activity, result and background completion survive replay as native cards", async () => {
  const scenario = "agentprobe.json";
  const live = await startHost({ name: "agent-live", scenario });
  const check = (items: any[]) => {
    const cards = items.filter(i => i.kind === "tool");
    assert.equal(cards.length, 2);
    assert.ok(!items.some(i => i.kind === "custom"));
    assert.deepEqual(cards.map(i => [i.detail.type, i.detail.description, i.detail.agentType, i.status,
      i.detail.progress?.toolUses, i.durationMs, i.output]), [
      ["agent", "Review the docs", "Explore", "done", 3, 2400, "All links work."],
      ["agent", "Check examples", "Explore", "done", 4, 1500, "Examples pass."],
    ]);
  };
  try {
    const c = live.client;
    await c.waitFor(idle);
    await c.req("send", { text: "Review documentation" });
    await c.waitFor(x => x.items.some(i => i.status === "running" && i.output === "Reading README.md"));
    const agent = c.items.find(i => i.kind === "tool");
    assert.deepEqual(agent.detail.progress, { toolUses: 2, turns: 1 });
    assert.equal(agent.durationMs, 1200);
    await c.waitFor(x => x.items.some(i => i.detail?.progress?.background));
    await c.waitFor(x => idle(x) && x.items.at(-1)?.text === "Review complete.", 10000);
    check(c.items);
  } finally {
    await live.stop();
  }
  const again = await new Host({ name: "agent-replay", scenario, dir: live.dir }).start();
  try {
    await again.client.waitFor(x => idle(x) && x.items.some(i => i.kind === "tool"));
    check(again.client.items);
  } finally {
    await again.stop();
  }
});

test("Pi Agent: restored launches match batched notifications by id, preserving unknown messages", async () => {
  const calls = ["a", "b", "c"].map(id => ({ type: "toolCall", id, name: "Agent", arguments: { description: id } }));
  const history = [
    { role: "assistant", content: calls },
    ...calls.map(({ id }) => ({
      role: "toolResult", toolCallId: id, toolName: "Agent", content: [{ type: "text", text: "plain result" }],
      details: id === "c" ? undefined : { agentId: id, status: "background" },
    })),
    { role: "custom", customType: "subagent-notification", content: "Includes another workflow", details: {
      id: "b", status: "error", error: "Failed to read",
      others: [{ id: "a", status: "completed", resultPreview: "Checked" }, { id: "unknown" }],
    } },
  ];
  const h = await startHost({ name: "agent-batch", scenario: { historyAlways: true, history } });
  try {
    const c = h.client;
    await c.waitFor(x => idle(x) && x.items.some(i => i.kind === "custom"));
    assert.deepEqual(c.items.filter(i => i.kind === "tool").map(i => [i.detail.description, i.status, i.output]), [
      ["a", "done", "Checked"], ["b", "error", "Failed to read"], ["c", "done", "plain result"],
    ]);
    assert.equal(c.items.find(i => i.kind === "custom").text, "Includes another workflow");
  } finally {
    await h.stop();
  }
});
