# DKIM Signature Verifier

[Xpoudy’s live DKIM Signature Verifier](https://xpoudy.com/tools/dkim-signature-verifier/)

## Read and run the source

The [dkimVerify browser action](../../assets/toolbox-auth.js) supplies the result for [this form](index.html). Its controls include **Original message**, **DKIM public key**. Serve the checkout with `python3 -m http.server 8000`, then visit `http://localhost:8000/tools/dkim-signature-verifier/`.

When reporting a problem with this action, include the selected options and a small synthetic input that produces the same result. Note whether **Try example** still works in your browser.

[Open the GitHub Pages demo](https://xpoudy.github.io/free-tools/tools/dkim-signature-verifier/).
