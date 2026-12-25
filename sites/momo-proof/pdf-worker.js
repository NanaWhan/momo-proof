import { readPdfText } from "./pdf-text.js";
import * as pdfjs from "./vendor/pdfjs/pdf.min.mjs";
import * as pdfjsWorker from "./vendor/pdfjs/pdf.worker.min.mjs";

globalThis.pdfjsWorker = pdfjsWorker;

self.addEventListener("message", async ({ data }) => {
  if (!(data?.statementPdf instanceof ArrayBuffer)) {
    return;
  }
  try {
    self.postMessage({ statementText: await readPdfText(pdfjs, new Uint8Array(data.statementPdf)) });
  } catch (error) {
    self.postMessage({ statementError: error.message });
  }
});
