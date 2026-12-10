# Compares the analyses saved under native R with those saved under webR, and
# fails if any numeric result differs by more than the tolerance or any text
# result differs at all.
# Usage: Rscript compare.R <native.rds> <webr.rds> [tolerance]

args <- commandArgs(trailingOnly = TRUE)
native <- readRDS(args[1])
webr <- readRDS(args[2])
tolerance <- if (length(args) > 2) as.numeric(args[3]) else 1e-10

cat("native:", unlist(native$session), "\n")
cat("webR:  ", unlist(webr$session), "\n\n")
native$session <- NULL
webr$session <- NULL

leaves <- function(x, classes) {
  unlist(rapply(x, identity, classes = classes, how = "unlist"))
}

rows <- lapply(names(native), function(name) {
  a <- native[[name]]
  b <- webr[[name]]
  num_a <- leaves(a, c("numeric", "integer"))
  num_b <- leaves(b, c("numeric", "integer"))
  chr_a <- leaves(a, c("character", "logical"))
  chr_b <- leaves(b, c("character", "logical"))
  same_shape <- identical(names(num_a), names(num_b)) &&
    identical(names(chr_a), names(chr_b))
  rel <- if (!same_shape) {
    NA_real_
  } else if (!length(num_a)) {
    0
  } else {
    # Infinite values give NaN on subtraction, so set exact matches to zero.
    same <- (is.na(num_a) & is.na(num_b)) |
      (!is.na(num_a) & !is.na(num_b) & num_a == num_b)
    scale <- pmax(abs(num_a), 1)
    d <- abs(num_a - num_b) / scale
    d[same] <- 0
    max(d, na.rm = FALSE)
  }
  data.frame(
    analysis = name,
    numbers = length(num_a),
    texts = length(chr_a),
    same_shape = same_shape,
    max_rel_diff = rel,
    text_identical = same_shape && identical(unname(chr_a), unname(chr_b)),
    error = if (!is.null(a$error)) a$error else ""
  )
})
table <- do.call(rbind, rows)
table$pass <- table$same_shape &
  !is.na(table$max_rel_diff) &
  table$max_rel_diff <= tolerance &
  table$text_identical
print(
  table[, c(
    "analysis",
    "numbers",
    "texts",
    "max_rel_diff",
    "text_identical",
    "pass"
  )],
  row.names = FALSE
)

errors <- table[nzchar(table$error), c("analysis", "error")]
if (nrow(errors)) {
  cat("\nAnalyses that stopped with an error under native R:\n")
  print(errors, row.names = FALSE)
}

if (!all(table$pass)) {
  for (name in table$analysis[!table$pass]) {
    cat("\n---", name, "---\n")
    print(all.equal(native[[name]], webr[[name]], tolerance = tolerance))
  }
  stop("webR and native R results differ.")
}
cat("\nAll", nrow(table), "analyses agree within", tolerance, "\n")
