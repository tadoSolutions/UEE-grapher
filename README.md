# EIM Results Grapher

Live page: https://tadosolutions.github.io/results-grapher/

Students photograph (or paste, or type) their practical results table and download the graph their
assessment asks for: % of range on the x axis, mA on the left axis and the process value (Pa, cm, mV)
on a right axis scaled so straight, correct results run parallel.

- Single page (`index.html`), no build step. Tables live in memory only and clear on refresh.
- Photo reading: the page posts the photo to an Apps Script web app (source in `apps-script/`, deployed from the user's Google account)
  that asks Gemini to read the table. The Gemini key lives only in the script's properties.
  Set the web app address in `OCR_API` near the top of the script in `index.html`.
  If it is empty, busy or unreachable, the page falls back to Tesseract.js in the browser.
- Presets: UEEIC0038 A2 Parts 1–2, UEEIC0041 A2 Parts 1 and 3, UEEIC0037 A2, UEEIC0021 A2 Part E, custom.
