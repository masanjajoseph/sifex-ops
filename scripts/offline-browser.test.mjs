import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import { build } from "esbuild";

const executablePath = process.env.CHROME_BIN || "/usr/bin/chromium";
test(
  "offline queue isolates owners, serializes tabs and preserves unconfirmed work",
  { skip: !existsSync(executablePath) },
  async (t) => {
    const bundle = await build({
      stdin: {
        contents:
          "export * from './lib/pwa/outbox'; export {postWorkflowAction} from './lib/pwa/workflow-client';",
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      globalName: "workflow",
      define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' },
    });
    const actions = [];
    let mode = 200;
    const server = createServer(async (req, res) => {
      if (req.url !== "/api/workflow") {
        res.setHeader("Content-Type", "text/html");
        res.end("<html></html>");
        return;
      }
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const input = JSON.parse(raw);
      actions.push(input);
      if (mode === "disconnect") {
        req.socket.destroy();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));
      res.writeHead(mode, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, data: { auditLogId: input.requestId } }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const browser = await puppeteer.launch({ executablePath, args: ["--no-sandbox"] });
    t.after(() => browser.close());
    const pages = await Promise.all([browser.newPage(), browser.newPage()]);
    const [first, second] = pages;
    const load = async (page) => {
      await page.goto("http://127.0.0.1:" + server.address().port);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
    };
    await Promise.all(pages.map(load));
    const post = (page, action = "CONFIRM_ARRIVAL", metadata) =>
      page.evaluate(
        (action, metadata) =>
          workflow.postWorkflowAction(
            { entityType: "MasterAWB", entityId: "shipment", action, metadata },
            "alice"
          ),
        action,
        metadata
      );
    const flush = (page, owner = "alice") =>
      page.evaluate((owner) => workflow.flushWorkflowOutbox(owner), owner);
    const rows = (owner = "alice") =>
      first.evaluate((owner) => workflow.getOutboxItems(owner), owner);
    await Promise.all(pages.map((p) => p.setOfflineMode(true)));
    for (const action of ["RECEIVE_PAYMENT", "CONFIRM_DELIVERY", "COMPLETE_DELIVERY", "SIGN"])
      assert.equal((await post(first, action)).ok, false);
    assert.equal((await post(first, "START_LOADING", { pin: "1234" })).ok, false);
    assert.equal((await rows()).length, 0);
    const results = await Promise.all(pages.map((p) => post(p)));
    assert.ok(results.every((r) => r.queued));
    assert.equal(results[0].data.outboxId, results[1].data.outboxId);
    assert.equal((await rows("bob")).length, 0);
    await Promise.all(pages.map((p) => p.setOfflineMode(false)));
    await load(second);
    await flush(second, "bob");
    assert.equal(actions.length, 0);
    await Promise.all(pages.map((p) => flush(p)));
    assert.equal(actions.length, 1);
    assert.equal(actions[0].ownerId, "alice");
    assert.equal((await rows()).length, 0);
    mode = "disconnect";
    assert.equal((await post(first)).queued, true);
    mode = 503;
    await flush(second);
    assert.equal((await rows())[0].status, "PENDING");
    mode = 200;
    await flush(second);
    assert.equal(new Set(actions.map((a) => a.requestId)).size, 2);
    assert.equal((await rows()).length, 0);
    await first.setOfflineMode(true);
    await post(first);
    await post(first, "START_CLEARANCE");
    await first.setOfflineMode(false);
    mode = 403;
    const before = actions.length;
    await flush(first);
    await flush(second);
    assert.equal(actions.length, before + 1);
    assert.deepEqual(
      (await rows()).map((r) => r.status),
      ["CONFLICT", "PENDING"]
    );
    await first.evaluate(() => workflow.clearWorkflowOutbox());
  }
);
