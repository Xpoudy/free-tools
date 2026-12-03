# DMARC Alignment Simulator

[Xpoudy’s live DMARC Alignment Simulator](https://xpoudy.com/tools/dmarc-alignment-simulator/)

## Read and run the source

The [alignment browser action](../../assets/toolbox-auth.js) supplies the result for [this form](index.html). Its controls include **From domain**, **From organizational domain**, **Alignment mode**, **Passing SPF domain (optional)**, **SPF organizational domain**, **Passing DKIM domain (optional)**, **DKIM organizational domain**. Serve the checkout with `python3 -m http.server 8000`, then visit `http://localhost:8000/tools/dmarc-alignment-simulator/`.

When reporting a problem with this action, include the selected options and a small synthetic input that produces the same result. Note whether **Try example** still works in your browser.

[Open the GitHub Pages demo](https://xpoudy.github.io/free-tools/tools/dmarc-alignment-simulator/).
