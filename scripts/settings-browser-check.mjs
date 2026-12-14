import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createWorkspace, initWorkspace, readConfig, workspaceEnvironment } from "../dist/workspace.js";
const root = mkdtempSync(join(process.cwd(), ".pida-test-browser-settings-"));
const endpoint = createServer(async (req, res) => {
  if (req.url.endsWith("/models")) {
    res.end(JSON.stringify({ data: [{ id: "local-a" }] }));
    return;
  }
  for await (const chunk of req) void chunk;
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const stop of [false, true])
    res.write(
      "data: " +
        JSON.stringify({
          id: "reply",
          object: "chat.completion.chunk",
          created: 1,
          model: "local-a",
          choices: [
            {
              index: 0,
              delta: stop ? {} : { role: "assistant", content: "OK" },
              finish_reason: stop ? "stop" : null,
            },
          ],
        }) +
        "\n\n",
    );
  res.end("data: [DONE]\n\n");
}).listen(0, "127.0.0.1");
let app, browser;
try {
  await once(endpoint, "listening");
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((ok) => probe.close(ok));
  initWorkspace(root);
  writeFileSync(join(root, "pida.config.json"), JSON.stringify({ ...readConfig(root), port }));
  app = await createWorkspace(root);
  app.server.listen(port, "127.0.0.1");
  await once(app.server, "listening");
  browser = await chromium.launch({ executablePath: process.env.PIDA_BROWSER_EXECUTABLE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } }),
    errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.goto("http://127.0.0.1:" + port + "/#token=" + workspaceEnvironment(root).PIDA_API_TOKEN);
  const dialog = page.locator(".ops-dialog");
  const pick = async (label) => dialog.locator("button").filter({ hasText: label }).first().click();
  const type = async (value) => {
    await dialog.locator("input").fill(value);
    await dialog.locator("input").press("Enter");
  };
  await page.locator("#manage-workspace").click();
  await pick("API 연결 추가");
  await pick("llama.cpp");
  await pick("서버 주소");
  await type("http://127.0.0.1:" + endpoint.address().port + "/v1");
  await pick("모델 목록 조회");
  await pick("local-a");
  await pick("응답 테스트");
  await dialog.getByText(/응답 성공/).waitFor();
  await pick("에이전트 연결로 저장");
  await type("local-a");
  await pick("확인");
  await dialog.getByText("저장 완료").waitFor();
  await pick("돌아가기");
  await pick("에이전트 · 기억");
  await pick("에이전트 생성");
  await type("분석");
  await type("테스트");
  await pick("Pida 기억");
  await pick("local-a");
  await dialog.getByText("등록 완료").waitFor();
  await pick("돌아가기");
  await pick("저장된 연결");
  await pick("local-a");
  assert.equal(await dialog.getByText("연결 삭제").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.getByText("설정 및 운영").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector('#agent-route option[value="local-a"]'));
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator("#manage-workspace").click();
    await dialog.getByText("API 연결 추가").waitFor();
    assert.equal(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true);
    if (process.env.PIDA_SCREEN) await page.screenshot({ path: process.env.PIDA_SCREEN + width + ".png" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }
  assert.deepEqual(errors, []);
  console.log("Browser settings, endpoint discovery, test, save and agent registration passed.");
} finally {
  await browser?.close();
  if (app) {
    app.server.closeAllConnections();
    app.server.close();
    await app.close();
  }
  endpoint.closeAllConnections();
  endpoint.close();
  rmSync(root, { recursive: true, force: true });
}
