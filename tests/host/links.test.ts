// A link clicked in an answer (herdr-app/mods/chat/links.js): a web page, a local file (with its line), or refused.
// The box is Linux: the Windows forms an agent writes (file:///C:/…, UNC) are only checked here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { desktopDocument, linkTarget } from "../../herdr-app/mods/chat/links.js";

const file = (path: string, line: number | null = null) => ({ kind: "file", path, line });

test("links: web pages stay web pages", () => {
  assert.deepEqual(linkTarget("https://example.com/a?b#c"), { kind: "web", url: "https://example.com/a?b#c" });
  assert.deepEqual(linkTarget("HTTP://example.com"), { kind: "web", url: "HTTP://example.com" });
});

test("links: file:// URLs become local paths, decoded, with a line anchor", () => {
  assert.deepEqual(linkTarget("file:///tmp/x/notes.md"), file("/tmp/x/notes.md"));
  assert.deepEqual(linkTarget("file://localhost/tmp/a%20b.md"), file("/tmp/a b.md"));
  assert.deepEqual(linkTarget("file:///C:/Users/me/notes/2026-12-07_notes.md"), file("C:/Users/me/notes/2026-12-07_notes.md"));
  assert.deepEqual(linkTarget("file:///home/me/src/a.ts#L12"), file("/home/me/src/a.ts", 12));
  assert.deepEqual(linkTarget("file:///home/me/src/a.ts#L12-L20"), file("/home/me/src/a.ts", 12));
  assert.deepEqual(linkTarget("file:///tmp/100%.md"), file("/tmp/100%.md"), "a bad escape is kept, not thrown");
});

test("links: bare paths, as Claude Code and Codex write them, open relative to the chat", () => {
  assert.deepEqual(linkTarget("/abs/path.ts#L5"), file("/abs/path.ts", 5));
  assert.deepEqual(linkTarget("src/rel.ts"), file("src/rel.ts"));
  assert.deepEqual(linkTarget("./src/rel.ts:42"), file("./src/rel.ts", 42));
  assert.deepEqual(linkTarget("src/rel.ts:42:7"), file("src/rel.ts", 42));
  assert.deepEqual(linkTarget("C:\\work\\a.ts"), file("C:\\work\\a.ts"));
  assert.deepEqual(linkTarget("main.js:42"), file("main.js", 42), "a file name with a line is not a scheme");
  assert.deepEqual(linkTarget("README.md:10:3"), file("README.md", 10));
  assert.deepEqual(linkTarget("Makefile:12"), file("Makefile", 12));
  assert.deepEqual(linkTarget("docs/My page.html"), file("docs/My page.html"));
  assert.deepEqual(linkTarget("/tmp/My%20photo%2520.png"), file("/tmp/My photo%20.png"));
  assert.deepEqual(linkTarget("page%3A12"), file("page:12"));
});

test("links: a fragment that isn't a line is dropped, not kept in the path", () => {
  assert.deepEqual(linkTarget("docs/setup.md#install"), file("docs/setup.md"));
  assert.deepEqual(linkTarget("file:///tmp/a.md#intro"), file("/tmp/a.md"));
  assert.deepEqual(linkTarget("file:///tmp/a%23b.md#L3"), file("/tmp/a#b.md", 3), "an escaped # is part of the name");
});

test("links: network paths, other schemes and in-page anchors are refused", () => {
  for (const url of ["file://server/share/a.md", "file:////server/share/a.md", "\\\\server\\share\\a.md", "//server/a.md",
    "%2f%2fserver/a.html", "file:///%5cserver/a.html", "%5c%5cserver/a.html", "a%00.png", "a%0a.png",
    "mailto:a@b.c", "javascript:alert(1)", "vscode://file/x", "ftp://example.com/a", "#section", "", "file://"]) {
    assert.equal(linkTarget(url).kind, "refused", url);
  }
});

test("only listed documents without a line go to the desktop", () => {
  for (const path of ["Page.HTML", "photo.png", "report.pdf", "song.flac", "clip.mp4"]) {
    assert.equal(desktopDocument(path), true, path);
    assert.equal(desktopDocument(path, 12), false, path);
  }
  for (const path of ["code.ts", "run.sh", "app.exe", "open.lnk", "open.desktop", "photo.png.exe", "photo.png/child"]) {
    assert.equal(desktopDocument(path), false, path);
  }
});

for (const platform of ["linux", "macos", "windows", "wsl"] as const) test(`local links use safe argv on ${platform}`, async (t) => {
  const stubs: Record<string, string> = {
    os: `export default { platform: () => '${platform === "wsl" ? "windows" : platform}' }`,
    herdr: `export const settings = () => ({ wsl: ${platform === "wsl"} });
      export const calls = [], replies = [];
      export const exec = async (cmd, argv) => {
        calls.push([cmd, ...argv]);
        if (!replies.length) throw Error('unexpected command: ' + cmd);
        return { code: 0, stdout: '', stderr: '', ...replies.shift() };
      };`,
  };
  const hook = registerHooks({
    resolve(name, context, next) {
      if (Object.hasOwn(stubs, name)) return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stubs[name]!)}#${platform}` };
      const result = next(name, context);
      if (result.url.endsWith("/chat/platform.js")) result.url += `#${platform}`;
      return result;
    },
  });
  t.after(() => hook.deregister());
  const { calls, replies } = await import(String("herdr"));
  const { routeLinkedFile } = await import("../../herdr-app/mods/chat/platform.js");
  const name = "a & '日本語' %.html";
  const posixPath = `/project/${name}`;
  const winPath = platform === "wsl" ? `\\\\wsl.localhost\\Ubuntu\\project\\${name}` : `C:\\project\\${name}`;
  const path = platform === "windows" ? winPath : posixPath;
  if (platform !== "windows") replies.push({ stdout: `${posixPath}\n` }, {});
  if (platform === "wsl") replies.push({ stdout: `${winPath}\r\n` });
  if (platform !== "windows") replies.push({ code: 1 }); // test -x: not executable
  replies.push({});
  assert.deepEqual(await routeLinkedFile(path, null), { path, desktop: true });
  if (platform === "wsl" || platform === "windows") {
    const [cmd, profile, interactive, command, script, token, mode] = calls.at(-1);
    assert.deepEqual([cmd, profile, interactive, command, mode], ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "open"]);
    assert.ok(!script.includes(name));
    assert.match(token, /^p(?:[0-9a-f]{4})+$/);
    assert.equal(token.slice(1).match(/.{4}/g).map((s: string) => String.fromCharCode(parseInt(s, 16))).join(""), winPath);
    if (platform === "wsl") assert.deepEqual(calls[2], ["wslpath", "-w", "--", posixPath]);
  } else assert.deepEqual(calls.at(-1), [platform === "linux" ? "xdg-open" : "/usr/bin/open", posixPath]);
  assert.equal(replies.length, 0);

  calls.length = 0;
  await assert.rejects(routeLinkedFile("\\\\server\\share\\page.html", null), /local file path/);
  if (platform === "windows") {
    await assert.rejects(routeLinkedFile("C:\\NUL.html", null), /local Windows file path/);
    await assert.rejects(routeLinkedFile("C:\\data:stream.html", null), /local Windows file path/);
    assert.equal(calls.length, 0);
    replies.push({});
  } else {
    assert.equal(calls.length, 0);
    replies.push({ code: 1 });
    await assert.rejects(routeLinkedFile("/project/missing.html", null), /no such file/);
    replies.push({ stdout: "/project/folder.html\n" }, { code: 1 }, {});
    await assert.rejects(routeLinkedFile("/project/folder.html", null), /it's a folder/);
    replies.push({ stdout: "/project/script.sh\n" }, {});
    await assert.rejects(routeLinkedFile("/project/alias.html", null), /desktop document/);
    if (platform !== "wsl") {
      replies.push({ stdout: `${posixPath}\n` }, {}, {});
      await assert.rejects(routeLinkedFile(posixPath, null), /executable/);
    }
    replies.push({ stdout: `${posixPath}\n` }, {});
  }
  assert.deepEqual(await routeLinkedFile(path, 12), { path, desktop: false });
  assert.deepEqual(calls.at(-1)?.slice(-1), [platform === "windows" ? "check" : posixPath]);
  assert.equal(replies.length, 0);

  if (platform === "wsl") {
    calls.length = 0;
    const drive = `C:/project/${name}`;
    const mounted = `/mnt/c/project/${name}`;
    replies.push({ stdout: `${mounted}\n` }, { stdout: `${mounted}\n` }, {}, { stdout: `C:\\project\\${name}\n` }, {});
    assert.deepEqual(await routeLinkedFile(drive, null), { path: mounted, desktop: true });
    assert.deepEqual(calls.map((call: string[]) => call[0]), ["wslpath", "realpath", "/bin/test", "wslpath", "powershell.exe"]);
    assert.deepEqual(calls[0], ["wslpath", "-u", "--", drive]);
    assert.deepEqual(calls[3], ["wslpath", "-w", "--", mounted]);
    replies.push({ code: 1 });
    await assert.rejects(routeLinkedFile(drive, null), /could not convert/);
    assert.equal(replies.length, 0);
  }
});
