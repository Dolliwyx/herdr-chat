import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

// A variable URL keeps Pi's type imports out of the host's typecheck.
const extension = new URL("../../extension/herdr-chat-lock.ts", import.meta.url).href;
const get = "subagents:rpc:get";

test("Pi reports changed live counts only after a hosted background launch", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { default: load } = await import(extension);
  const bus = new EventEmitter();
  const handlers: Record<string, (event: unknown, ctx: unknown) => void> = {};
  const pi = {
    on: (name: string, handler: (event: unknown, ctx: unknown) => void) => { handlers[name] = handler; },
    events: {
      on(name: string, listener: (data: unknown) => void) {
        bus.on(name, listener);
        return () => { bus.off(name, listener); };
      },
      emit: bus.emit.bind(bus),
    },
  };
  const saved = process.env.HERDR_CHAT_HOST;
  try {
    delete process.env.HERDR_CHAT_HOST;
    load(pi);
    assert.equal(handlers.message_end, undefined);
    assert.deepEqual(bus.eventNames(), []);
    process.env.HERDR_CHAT_HOST = "1";
    load(pi);
  } finally {
    if (saved === undefined) delete process.env.HERDR_CHAT_HOST;
    else process.env.HERDR_CHAT_HOST = saved;
  }

  let toolUses = 0;
  let reply = true;
  const requests: string[] = [];
  bus.on(get, async ({ requestId, agentId }) => {
    requests.push(agentId);
    if (!reply) return;
    // The installed get handler reads synchronously and replies after an await.
    await Promise.resolve();
    bus.emit(`${get}:reply:${requestId}`, { success: true, data: { agent: { id: agentId, status: "running", toolUses } } });
  });
  const statuses: [string, unknown][] = [];
  const ctx = { mode: "rpc", ui: { setStatus(key: string, text: string) { statuses.push([key, JSON.parse(text)]); } } };
  const launch = (agentId: string, status = "background", mode = "rpc") => {
    handlers.message_end?.({ message: { role: "toolResult", toolName: "Agent", details: { status, agentId, toolUses: 0 } } }, { ...ctx, mode });
  };
  const tick = async () => {
    t.mock.timers.tick(500);
    await Promise.resolve();
  };
  bus.emit("subagents:created", { id: "a", isBackground: true });
  launch("foreground", "completed");
  launch("not-rpc", "background", "print");
  await tick();
  assert.deepEqual(requests, []);

  launch("a");
  await tick();
  assert.deepEqual(statuses, []);
  toolUses = 1;
  await tick();
  await tick();
  toolUses = 3;
  await tick();
  assert.deepEqual(statuses, [
    ["herdr-chat:agent", { id: "a", toolUses: 1 }],
    ["herdr-chat:agent", { id: "a", toolUses: 3 }],
  ]);
  bus.emit("subagents:completed", { id: "a" });
  await tick();
  assert.deepEqual(requests, ["a", "a", "a", "a"]);

  reply = false;
  launch("no-reply");
  await tick();
  assert.equal(bus.eventNames().filter(name => String(name).startsWith(`${get}:reply:`)).length, 1);
  await tick();
  assert.deepEqual(requests, ["a", "a", "a", "a", "no-reply"]);
  assert.equal(bus.eventNames().filter(name => String(name).startsWith(`${get}:reply:`)).length, 0);

  launch("shutdown");
  await tick();
  handlers.session_shutdown?.({}, ctx);
  await tick();
  assert.deepEqual(requests, ["a", "a", "a", "a", "no-reply", "shutdown"]);
  assert.equal(bus.eventNames().filter(name => String(name).startsWith(`${get}:reply:`)).length, 0);
  assert.equal(statuses.length, 2);
});
