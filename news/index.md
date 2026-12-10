# Changelog

## shinytoxstats 0.0.0.9000

- The application runs in a web browser at
  <https://open-aims.github.io/shinytoxstats/app/>, under webR. The
  rendered report is not offered there, because Quarto cannot run in a
  browser.

- The Results and Reproduce tabs scroll instead of filling the window,
  so the endpoint and comparison tables are drawn on a laptop screen.
  Filled, the cards shrank to their headers and the tables were never
  rendered.

- Running an analysis switches to the Results tab and shows a progress
  message while it runs. Before, the results were not computed until the
  Results tab was opened, and the tab stayed empty while they were.

- Initial interface: data entry by paste, file or worked example; the
  decision trail as the headline output; export to a report, a
  spreadsheet, and the R code that reproduces the analysis.
