import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { DASHBOARD_HTML } from "../src/admin/dashboardHtml";
import { CONSOLE_HTML } from "../src/client/consoleHtml";

// Las páginas viven en un template literal: un escape de menos rompe todo el
// <script> en silencio, y un id mal escrito rompe la función que lo busca.
describe.each([
  ["/admin", DASHBOARD_HTML],
  ["/console", CONSOLE_HTML],
])("%s", (_name, html) => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

  it("el JavaScript servido es válido", () => {
    expect(scripts.length).toBeGreaterThan(0);
    for (const code of scripts) expect(() => new Script(code)).not.toThrow();
  });

  it("no repite ids ni busca ids que no existen", () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const wanted = [...scripts.join("\n").matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]);
    const created = new Set([...scripts.join("\n").matchAll(/\.id = "([^"]+)"/g)].map((m) => m[1]));
    expect([...new Set(wanted)].filter((id) => !ids.includes(id) && !created.has(id))).toEqual([]);
  });
});
