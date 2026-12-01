# Email Warmup Readiness Checklist

[Xpoudy’s live Email Warmup Readiness Checklist](https://xpoudy.com/tools/email-warmup-checklist/)

## Read and run the source

The [readiness browser action](../../assets/calculators.js) supplies the result for [this form](index.html). Its controls include **Checked SPF, DKIM, and DMARC on a received message**, **Confirmed the sender and Reply-To are clear**, **A test reply reached the right inbox**, **An opt-out stopped the scheduled follow-up**, **Reviewed a test send at relevant providers**, **Reviewed provider terms and account limits**, **Checked the first group for fit and exclusions**, **Assigned an owner who can pause sends**. Serve the checkout with `python3 -m http.server 8000`, then visit `http://localhost:8000/tools/email-warmup-checklist/`.

When reporting a problem with this action, include the selected options and a small synthetic input that produces the same result. Note whether **Try example** still works in your browser.

[Open the GitHub Pages demo](https://xpoudy.github.io/free-tools/tools/email-warmup-checklist/).
