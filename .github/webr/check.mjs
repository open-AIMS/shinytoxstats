// Runs the toxstats and shinytoxstats test suites and the comparison analyses
// under webR in Node, using the WebAssembly builds of the two packages.
// Usage: node check.mjs <repo-url> <toxstats-source> <shinytoxstats-source> <out-dir>

import path from "node:path";
import { writeFileSync } from "node:fs";
import { WebR } from "webr";

const [repoUrl, toxstatsSrc, appSrc, outDir] = process.argv.slice(2);

const webR = new WebR({ interactive: false });
await webR.init();

// Print R output as it arrives, so a long test run shows progress.
(async () => {
  for (;;) {
    const msg = await webR.read();
    if (msg.type === "stdout") console.log(msg.data);
    else if (msg.type === "stderr") console.error(msg.data);
  }
})();

for (const [source, mountpoint] of [
  [toxstatsSrc, "/toxstats"],
  [appSrc, "/shinytoxstats"],
  [outDir, "/out"],
]) {
  await webR.FS.mkdir(mountpoint);
  await webR.FS.mount("NODEFS", { root: path.resolve(source) }, mountpoint);
}

const timings = {};
async function step(name, code) {
  console.log(`\n==== ${name} ====`);
  const start = Date.now();
  await webR.evalRVoid(code, {
    captureStreams: false,
    captureConditions: false,
  });
  timings[name] = (Date.now() - start) / 1000;
  console.log(`---- ${name}: ${timings[name]} s`);
}

const repos = `c("${repoUrl}", "https://repo.r-wasm.org")`;

await step(
  "install",
  `
  options(warn = 1)
  print(R.version.string)
  webr::install(c("toxstats", "shinytoxstats"), repos = ${repos})
  webr::install(
    c("testthat", "withr", "MASS", "multcomp", "nortest", "boot", "mvtnorm",
      "ecotoxicology", "jsonlite"),
    repos = ${repos}
  )
  ip <- installed.packages()[, c("Package", "Version")]
  print(ip[ip[, "Package"] %in% c("toxstats", "shinytoxstats", "chk",
    "kSamples", "SuppDists", "openxlsx", "readxl", "shiny", "bslib", "DT",
    "ggplot2", "testthat"), ], quote = FALSE)
`,
);

for (const pkg of ["toxstats", "shinytoxstats"]) {
  await step(
    `${pkg} tests`,
    `
    Sys.setenv(NOT_CRAN = "true")
    results <- as.data.frame(testthat::test_dir(
      "/${pkg}/tests/testthat",
      package = "${pkg}",
      load_package = "installed",
      reporter = testthat::ProgressReporter$new(show_praise = FALSE),
      stop_on_failure = FALSE
    ))
    utils::write.csv(
      results[, c("file", "test", "nb", "failed", "skipped", "error",
        "warning", "real")],
      "/out/${pkg}-tests.csv",
      row.names = FALSE
    )
    cat("\\n${pkg}: ", nrow(results), " tests, ", sum(results$nb),
      " expectations, ", sum(results$failed), " failed, ",
      sum(results$error), " errors, ", sum(results$skipped), " skipped\\n",
      sep = "")
    if (sum(results$failed) > 0 || any(results$error)) {
      stop("${pkg} tests failed under webR")
    }
  `,
  );
}

await step(
  "analyses",
  `
  Sys.setenv(ANALYSES_OUT = "/out/webr.rds")
  source("/shinytoxstats/.github/webr/analyses.R")
`,
);

writeFileSync(
  path.join(outDir, "webr-timings.json"),
  JSON.stringify(timings, null, 2),
);
console.log("\nTimings (s):", timings);
webR.close();
process.exit(0);
