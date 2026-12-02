# MTA-STS Policy Builder

[Xpoudy’s live MTA-STS Policy Builder](https://xpoudy.com/tools/mta-sts-policy-builder/)

## Read and run the source

The [mtaPolicy browser action](../../assets/toolbox-auth.js) supplies the result for [this form](index.html). Its controls include **Policy mode**, **Maximum age in seconds**, **MX hostnames**, **Existing policy (optional)**. Serve the checkout with `python3 -m http.server 8000`, then visit `http://localhost:8000/tools/mta-sts-policy-builder/`.

When reporting a problem with this action, include the selected options and a small synthetic input that produces the same result. Note whether **Try example** still works in your browser.

[Open the GitHub Pages demo](https://xpoudy.github.io/free-tools/tools/mta-sts-policy-builder/).
