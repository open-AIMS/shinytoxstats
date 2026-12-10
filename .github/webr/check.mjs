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

// Tests that fail under webR for reasons outside the application. The browser
// test in e2e.mjs drives the reactive paths that testServer() cannot.
const knownWebrFailures = {
  "test-app-server.R": "shiny::testServer() fails inside webR's patched shiny",
  "test-read-input.R/the namespace route that was tried first does not work":
    "the webR build of toxstats puts lazy-loaded data in the namespace",
};

const timings = {};
async function step(name, code) {
  console.log(`\n==== ${name} ====`);
  const start = Date.now();
  // evalRVoid does not reject on an R error when conditions are not
  // captured, so the R code returns "ok" or the error message.
  const status = await webR.evalRString(
    `tryCatch({${code}\n"ok"}, error = function(e) conditionMessage(e))`,
    { captureStreams: false, captureConditions: false },
  );
  timings[name] = (Date.now() - start) / 1000;
  console.log(`---- ${name}: ${timings[name]} s`);
  if (status !== "ok") {
    throw new Error(`${name} failed under webR: ${status}`);
  }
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
    known <- c(${Object.keys(knownWebrFailures).map((k) => JSON.stringify(k)).join(", ")})
    bad <- results[results$failed > 0 | results$error, ]
    expected <- bad$file %in% known | paste0(bad$file, "/", bad$test) %in% known
    if (any(expected)) {
      cat("\\nKnown webR differences:\\n")
      print(bad[expected, c("file", "test")], row.names = FALSE)
    }
    if (any(!expected)) {
      print(bad[!expected, c("file", "test")], row.names = FALSE)
      stop(sum(!expected), " ${pkg} tests failed under webR")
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
