import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Run the mods against Herdr's split APIs, without starting a core or touching the app home.
for (const [os, wsl, app, backend] of [
  ["windows", "Ubuntu", "D:\\My Apps\\Herdr", "/mnt/d/My Apps/Herdr"],
  ["win32", null, "C:\\Herdr", "C:\\Herdr"],
  ["linux", null, "/home/dev/app", "/home/dev/app"],
] as const) test(`chat host paths and processes: ${wsl ?? os}`, async (t) => {
  const win = os === "win32";
  const cfg = { host: win ? "C:/herdr-chat-host.mjs" : "/bin/herdr-chat-host", node: win ? "node.exe" : "/opt/node", hc: "/opt/My Tools/hc" };
  const mocks: Record<string, string> = {
    os: `export default { platform: () => '${os}' }`,
    herdr: `export const appHome = () => ${JSON.stringify(app)}, settings = () => ({ wsl: ${JSON.stringify(wsl)} });
      export const reads = [], calls = [];
      export const readTextFile = async path => { reads.push(path); return path.endsWith('/enabled') ? '' : path.endsWith('/config.json') ? '${JSON.stringify(cfg)}' : null; };
      export const hc = async args => { calls.push(args); return { code: 0, stdout: '{}', stderr: '' }; };
      export const exec = async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: JSON.stringify({id:2,result:{version:1}}) }; };
      export const closeOverlay = null, home = null, knownAgents = null, nextCommand = null,
        notify = null, openOverlay = null, props = () => ({}), setShared = null, shared = null,
        terminals = () => [], theme = null;
      export const focused = () => ({ space: 'project', pane: 'chat', cwd: null });
      export const spaces = () => [{ id: 'project', active: true, folder: '/home/me', tabs: [{id:'shell'}, {id:'chat'}] }];
      export const panes = () => [{tab:'other', cwd:'/unrelated'}, {tab:'chat', cwd:null}, {tab:'shell', cwd:'/work/repo'}];
      export const run = (cmd, args) => calls.push([cmd, args]);`,
    "fs/promises": "export const writes = [], mkdir = async () => {}, writeFile = async path => writes.push(path);",
    "gpui-kit": "export class View {}; export const div = null, image = null, svg = null;",
    "gpui-base": "export const h_flex = null, v_flex = null, Input = null, InputState = null;",
    websocket: "export const WebSocket = null;",
    "./menu-base.js": "export default class Menu {}",
  };
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (Object.hasOwn(mocks, name)) return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mocks[name]!)}#${os}` };
      const result = next(name, context);
      if (result.url.includes("/herdr-app/mods/")) result.url += `#${os}`;
      return result;
    },
  });
  t.after(() => hooks.deregister());
  const mod = (path: string) => import(`../../herdr-app/mods/${path}.js`);
  const { reads, calls } = await import(String("herdr"));
  const { Connection, readRegistry } = await mod("chat/connection");
  const { PLATFORM } = await mod("chat/platform");
  const { homeRel } = await mod("chat/util");
  assert.equal(PLATFORM.win, win);
  const state = `${backend}/data/herdr-chat`;
  await readRegistry("c-123");
  const conn = new Connection({ chat: "c-123", cwd: "/work", place: () => ({ tab: "t1" }) });
  await conn.ensureHost({}, null);
  assert.deepEqual(reads, [`${state}/chats/c-123.json`, `${backend}/mods/chat/config.json`, `${state}/settings.json`]);
  const [args] = calls;
  assert.equal(args[args.indexOf("--app-home") + 1], backend);
  assert.equal(args[args.indexOf("--state-dir") + 1], state);
  assert.equal(args[args.indexOf("--") + 1], win ? cfg.node : "/usr/bin/env");
  assert.equal(args.includes("HERDR_CHAT_WSL=1"), !!wsl);
  assert.equal(args.includes(`HERDR_CHAT_HC=${cfg.hc}`), !!wsl);
  assert.equal(args.includes(`HERDR_APP_HOME=${backend}`), !!wsl);
  assert.equal(homeRel(`${state}/image.png`, app), "data/herdr-chat/image.png");
  assert.equal(homeRel(`${backend}-other/image.png`, app), null);
  if (wsl) {
    const { getDoc } = await mod("chat/hostpane");
    assert.equal((await getDoc()).version, 1);
    assert.equal(calls[1][0], "/bin/sh");
    assert.ok(calls[1][2].endsWith(`| '${cfg.hc}' connect`));

    const { Debug } = await mod("chat/debug");
    const { writes } = await import(String("fs/promises"));
    const work: Promise<void>[] = [];
    const cx = { spawn: (fn: () => Promise<void>) => work.push(fn()), timer: { every() {} } };
    const debug = new Debug(cx, "c-123", () => ({}));
    await work.shift();
    debug.flush(cx);
    await work.shift();
    assert.ok(reads.includes(`${state}/debug/enabled`));
    assert.deepEqual(writes, [`${app}/data/herdr-chat/debug/c-123.json`]);

    const { default: Launcher } = await mod("new-chat/main");
    new Launcher().open(0, cx);
    await work.shift();
    const [cmd, tab] = calls.at(-1);
    assert.equal(cmd, "tab.new");
    assert.equal(tab.props.provider, "pi");
    assert.deepEqual([tab.space, tab.props.cwd], ["project", "/work/repo"]);
  }
  for (const path of ["new-chat/main", "chat-menu/main"]) {
    const { cantContinue } = await mod(path);
    const reason = cantContinue({ state: "live", address: "t1", app: "agy", status: "idle" });
    assert.equal(reason?.note ?? null, win ? "Not on Windows" : null);
  }
});
