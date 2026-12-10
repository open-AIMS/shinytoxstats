# Runs a fixed set of toxstats analyses and saves their results, so that the
# same file can be run under native R and under webR and the two compared.
# Usage: Rscript analyses.R <output.rds>, or source() it with ANALYSES_OUT set.

suppressPackageStartupMessages(library(toxstats))

args <- commandArgs(trailingOnly = TRUE)
out <- if (length(args)) args[1] else Sys.getenv("ANALYSES_OUT", "analyses.rds")

table20 <- function(column) {
  tox_data(
    acute_table20,
    response = column,
    n_exposed = "exposed",
    type = "quantal"
  )
}

calls <- list(
  fathead_c1 = quote(tox_test(
    fathead_c1,
    response = "weight",
    branch = "both",
    seed = 1
  )),
  fathead_b1 = quote(tox_test(
    fathead_b1,
    response = "weight",
    branch = "both",
    seed = 1
  )),
  ceriodaphnia_e1 = quote(tox_test(
    ceriodaphnia_e1,
    response = "young",
    exclude = 50,
    branch = "both",
    seed = 1
  )),
  ceriodaphnia_m1 = quote(tox_test(
    ceriodaphnia_m1,
    response = "young",
    branch = "both",
    nboot = 1000,
    seed = 42
  )),
  ceriodaphnia_b7 = quote(tox_test(
    ceriodaphnia_b7,
    response = "young",
    branch = "both",
    seed = 1
  )),
  ceriodaphnia_g2 = quote(lc50(tox_data(
    ceriodaphnia_g2,
    response = "dead",
    n_exposed = "exposed",
    type = "quantal"
  ))),
  dunnett = quote(tox_test(fathead_c1, response = "weight", test = "dunnett")),
  bonferroni_t = quote(tox_test(
    fathead_c1,
    response = "weight",
    test = "bonferroni_t"
  )),
  steel = quote(tox_test(fathead_c1, response = "weight", test = "steel")),
  wilcoxon_rank_sum = quote(tox_test(
    fathead_c1,
    response = "weight",
    test = "wilcoxon_rank_sum"
  )),
  williams = quote(tox_test(
    fathead_c1,
    response = "weight",
    test = "williams"
  )),
  pmsd = quote(tox_test(
    fathead_c1,
    response = "weight",
    pmsd_bounds = "fathead_growth"
  )),
  normality_b7 = quote(epa_normality(ceriodaphnia_b7, response = "young")),
  variance_b1 = quote(epa_variance(fathead_b1, response = "weight")),
  icp_m1 = quote(icp(
    ceriodaphnia_m1,
    response = "young",
    nboot = 1000,
    seed = 3
  )),
  lc50_graphical = quote(lc50(table20("graphical"))),
  lc50_spearman_karber = quote(lc50(table20("spearman_karber"))),
  lc50_trimmed = quote(lc50(table20("trimmed"))),
  lc50_probit = quote(lc50(table20("probit")))
)

# Keep only the data in a result: environments, functions and calls differ
# between sessions without the result differing.
strip <- function(x) {
  if (is.factor(x)) {
    return(as.character(x))
  }
  if (is.atomic(x)) {
    attributes(x) <- attributes(x)["names"]
    return(x)
  }
  if (is.list(x)) {
    kept <- lapply(unclass(x), strip)
    return(kept[!vapply(kept, is.null, logical(1))])
  }
  NULL
}

run <- function(call) {
  warnings <- character(0)
  value <- withCallingHandlers(
    tryCatch(eval(call), error = function(e) {
      structure(conditionMessage(e), class = "analysis_error")
    }),
    warning = function(w) {
      warnings <<- c(warnings, conditionMessage(w))
      invokeRestart("muffleWarning")
    }
  )
  if (inherits(value, "analysis_error")) {
    return(list(error = unclass(value), warnings = warnings))
  }
  printed <- tryCatch(
    utils::capture.output(print(summary(value))),
    error = function(e) utils::capture.output(print(value))
  )
  list(result = strip(value), printed = printed, warnings = warnings)
}

results <- lapply(calls, run)
results$session <- list(
  r = R.version.string,
  os = R.version$os,
  toxstats = as.character(utils::packageVersion("toxstats")),
  kSamples = as.character(utils::packageVersion("kSamples")),
  SuppDists = as.character(utils::packageVersion("SuppDists")),
  chk = as.character(utils::packageVersion("chk"))
)
saveRDS(results, out, version = 3)
cat("Saved", length(calls), "analyses to", out, "\n")
