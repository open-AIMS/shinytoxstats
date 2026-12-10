# The browser build of shinytoxstats, exported by shinylive::export() and run
# under webR. Use run_app() to run the application in an ordinary R session.

# shinylive::export() bundles the WebAssembly binaries of the packages named
# here. Name every dependency of toxstats and shinytoxstats that is on the
# webR repository, because the two packages themselves are not.
if (FALSE) {
  library(bslib)
  library(chk)
  library(DT)
  library(ggplot2)
  library(kSamples)
  library(openxlsx)
  library(readxl)
  library(shiny)
  library(SuppDists)
}

# The deploy workflow puts the WebAssembly builds of toxstats and
# shinytoxstats in wasm/, beside the shinylive/ folder that serves webR.
worker <- webr::eval_js("self.location.href")
site <- sub("shinylive/.*$", "", worker)
if (identical(site, worker)) {
  stop("Cannot locate the site from the webR worker at ", worker)
}
webr::install(
  c("toxstats", "shinytoxstats"),
  repos = c(paste0(site, "wasm"), "https://repo.r-wasm.org")
)

app <- get("run_app", envir = asNamespace("shinytoxstats"))
app()
