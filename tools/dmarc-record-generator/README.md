# DMARC Record Generator

[Xpoudy’s live DMARC Record Generator](https://xpoudy.com/tools/dmarc-record-generator/)

## Read and run the source

The [dmarc browser action](../../assets/mail.js) supplies the result for [this form](index.html). Its controls include **Sending domain**, **Policy**, **Subdomain policy**, **SPF alignment**, **DKIM alignment**, **Aggregate report addresses**. Serve the checkout with `python3 -m http.server 8000`, then visit `http://localhost:8000/tools/dmarc-record-generator/`.

When reporting a problem with this action, include the selected options and a small synthetic input that produces the same result. Note whether **Try example** still works in your browser.

[Open the GitHub Pages demo](https://xpoudy.github.io/free-tools/tools/dmarc-record-generator/).
