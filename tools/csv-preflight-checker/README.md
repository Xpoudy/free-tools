# Lead CSV Preflight Checker

[Xpoudy’s live Lead CSV Preflight Checker](https://xpoudy.com/tools/csv-preflight-checker/)

## Read and run the source

The [preflight browser action](../../assets/lists.js) supplies the result for [this form](index.html). Its controls include **Lead CSV or TSV**, **Required columns**, **Email column**. Serve the checkout with `python3 -m http.server 8000`, then visit `http://localhost:8000/tools/csv-preflight-checker/`.

When reporting a problem with this action, include the selected options and a small synthetic input that produces the same result. Note whether **Try example** still works in your browser.

[Open the GitHub Pages demo](https://xpoudy.github.io/free-tools/tools/csv-preflight-checker/).
