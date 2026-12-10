// Drives the exported Shinylive application in headless Chromium through
// data entry, analysis, plotting and every export the browser build offers.
// Usage: node e2e.mjs <app-url> <input-dir> <out-dir>

import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [url, inputDir, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  acceptDownloads: true,
  viewport: { width: 1366, height: 768 },
});
const page = await context.newPage();

const consoleLog = [];
page.on("console", (m) => consoleLog.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => consoleLog.push(`[pageerror] ${e.message}`));

// Bytes a first visit transfers, which sets how long the application takes to
// start on a slow connection.
let transferred = 0;
context.on("requestfinished", async (request) => {
  const sizes = await request.sizes().catch(() => null);
  if (sizes) transferred += sizes.responseBodySize + sizes.responseHeadersSize;
});

const timings = {};
const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
}

// Shinylive renders the Shiny page inside an iframe; find the frame holding it.
async function appFrame(timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        if (await frame.locator("#run").count()) return frame;
      } catch {}
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`The application did not load within ${timeout / 1000} s`);
}

async function idle(app) {
  await page.waitForTimeout(500);
  await app.waitForFunction(
    () => !document.documentElement.classList.contains("shiny-busy"),
    null,
    { timeout: 300000 },
  );
}

async function tab(app, name) {
  await app.locator(`a[data-value="${name}"]`).click();
}

// Playwright reports a download served by a service worker as cancelled, and
// Shinylive serves every download that way. Fetch the link from inside the
// application instead, which takes the same route through the service worker.
async function download(locator, name) {
  await locator.waitFor({ state: "attached", timeout: 120000 });
  // Shiny sets the link's href only once its tab has been shown.
  await locator.evaluate(
    (link) =>
      new Promise((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          if (link.getAttribute("href")) {
            clearInterval(timer);
            resolve();
          } else if (Date.now() - start > 120000) {
            clearInterval(timer);
            reject(new Error(`${link.id} never received an href`));
          }
        }, 100);
      }),
  );
  const href = await locator.getAttribute("href");
  const result = await locator.evaluate(async (link) => {
    const response = await fetch(link.href);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      status: response.status,
      disposition: response.headers.get("content-disposition"),
      bytes: Array.from(bytes),
    };
  });
  const buffer = Buffer.from(result.bytes);
  writeFileSync(path.join(outDir, name), buffer);
  console.log(`  ${name}: ${href} -> ${result.status}, ${result.disposition}`);
  return buffer;
}

function isXlsx(buffer, sheets) {
  return (
    buffer.subarray(0, 2).toString() === "PK" &&
    buffer.includes(`xl/worksheets/sheet${sheets}.xml`)
  );
}

async function runAnalysis(app, label) {
  await tab(app, "2. Analysis");
  const start = Date.now();
  await app.locator("#run").click();
  // The application itself must show Results and say that it is working.
  const shown = await app
    .locator('a[data-value="3. Results"].active')
    .waitFor({ timeout: 10000 })
    .then(() => true, () => false);
  check(`${label}: Run shows the Results tab`, shown);
  if (!shown) await tab(app, "3. Results");
  const progress = await app
    .locator(".shiny-notification, .shiny-progress-notification")
    .first()
    .waitFor({ state: "attached", timeout: 15000 })
    .then(() => true, () => false);
  check(`${label}: progress is shown while the analysis runs`, progress);
  await idle(app);
  await app
    .locator("#endpoints table tbody tr, #results_ui .alert-danger")
    .first()
    .waitFor({ state: "attached", timeout: 300000 });
  timings[`run: ${label}`] = (Date.now() - start) / 1000;
  await page.screenshot({
    path: path.join(outDir, `results-${label}.png`),
    fullPage: true,
  });
  const failed = await app.locator("#results_ui .alert-danger").count();
  check(`${label}: analysis runs`, failed === 0);
  const plot = await app.locator("#plot img").getAttribute("src");
  check(`${label}: plot drawn`, plot && plot.startsWith("data:image/"));
  for (const id of ["endpoints", "comparisons"]) {
    const box = await app.locator(`#${id}`).boundingBox();
    const height = box ? Math.round(box.height) : 0;
    check(`${label}: ${id} table visible`, height > 100, `${height} px high`);
  }
  // DT fills the table body after the card renders, so wait for an endpoint.
  const body = app.locator("#endpoints .dataTables_scrollBody tbody");
  await body.getByText("NOEC").waitFor({ timeout: 120000 });
  const endpoints = await body.evaluate((t) => t.textContent);
  const trail = await app.locator("#trail").innerText();
  return `${trail}\n${endpoints}`;
}

try {
  let start = Date.now();
  await page.goto(url);
  const app = await appFrame(300000);
  timings["interface shown"] = (Date.now() - start) / 1000;
  await app.locator("#data_message").getByText("rows").waitFor({ timeout: 300000 });
  timings["example data shown"] = (Date.now() - start) / 1000;
  timings["MB transferred to show example data"] =
    Math.round(transferred / 1e5) / 10;
  await page.screenshot({ path: path.join(outDir, "data.png"), fullPage: true });
  check("example data loads", true);

  // A worked example, run as a first-time user would.
  const exampleTable = await runAnalysis(app, "example");
  console.log("example endpoints:", exampleTable);
  check(
    "report button left out in the browser",
    (await app.locator("#download_report").count()) === 0 &&
      (await app.getByText("full report is available").count()) === 1,
  );
  const results = await download(app.locator("#download_xlsx"), "results.xlsx");
  check("results spreadsheet downloads", isXlsx(results, 4), `${results.length} bytes`);

  await tab(app, "4. Reproduce");
  await app.locator("#code").getByText("tox_test(").waitFor({ timeout: 120000 });
  const shown = await app.locator("#code").innerText();
  check("reproducible code shown", shown.includes("tox_test("));
  const script = (await download(app.locator("#download_code"), "analysis.R")).toString();
  check("R script downloads and matches the code shown", script.trim() === shown.trim());

  // The same data, uploaded as a file, must give the same endpoints.
  await tab(app, "1. Data");
  await app.locator('input[name="source"][value="file"]').check();
  const template = await download(app.locator("#template"), "template.xlsx");
  check("template spreadsheet downloads", isXlsx(template, 3), `${template.length} bytes`);

  const csv = path.join(inputDir, "fathead_c1.csv");
  const rows = readFileSync(csv, "utf8").trim().split("\n").length - 1;
  await app.locator("#upload").setInputFiles(csv);
  await app.locator("#data_message").getByText(`${rows} rows`).waitFor({ timeout: 120000 });
  check("CSV upload read", true, `${rows} rows`);
  const csvTable = await runAnalysis(app, "csv-upload");
  console.log("csv-upload endpoints:", csvTable);
  check("CSV upload gives the example's endpoints", csvTable === exampleTable);

  await tab(app, "1. Data");
  await app.locator("#upload").setInputFiles(path.join(inputDir, "fathead_c1.xlsx"));
  await idle(app);
  await app.locator("#data_message").getByText(`${rows} rows`).waitFor({ timeout: 120000 });
  check("spreadsheet upload read", true);
  const xlsxTable = await runAnalysis(app, "xlsx-upload");
  console.log("xlsx-upload endpoints:", xlsxTable);
  check("spreadsheet upload gives the example's endpoints", xlsxTable === exampleTable);

  // The template the application offers must read back into it.
  await tab(app, "1. Data");
  await app.locator("#upload").setInputFiles(path.join(outDir, "template.xlsx"));
  await idle(app);
  await app.locator("#data_message").getByText("rows").waitFor({ timeout: 120000 });
  await runAnalysis(app, "template-upload");
} catch (error) {
  check("browser session completed", false, error.message);
  await page.screenshot({ path: path.join(outDir, "failure.png"), fullPage: true });
}

writeFileSync(path.join(outDir, "console.log"), consoleLog.join("\n"));
writeFileSync(
  path.join(outDir, "e2e.json"),
  JSON.stringify({ timings, checks }, null, 2),
);
console.log("\nTimings (s):", timings);
await browser.close();
process.exit(checks.every((c) => c.ok) ? 0 : 1);
