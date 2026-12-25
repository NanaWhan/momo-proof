const LONGEST_READ_MS = 60_000;

export function extractTextFromPdfBuffer(arrayBuffer, longestMs = LONGEST_READ_MS) {
  return new Promise((resolve, reject) => {
    const start = new TextDecoder("latin1").decode(new Uint8Array(arrayBuffer, 0, Math.min(1024, arrayBuffer.byteLength)));
    if (!start.includes("%PDF-")) {
      reject(new Error("Selected file does not look like a PDF."));
      return;
    }
    const worker = new Worker(new URL("./pdf-worker.js", import.meta.url), { type: "module" });
    const timer = setTimeout(
      () => finish(reject, new Error("Reading this PDF took too long. Paste the statement text into the box below instead.")),
      longestMs,
    );
    function finish(settle, value) {
      clearTimeout(timer);
      worker.terminate();
      settle(value);
    }
    worker.onmessage = ({ data }) => {
      if (typeof data?.statementText === "string") {
        finish(resolve, data.statementText);
      } else if (typeof data?.statementError === "string") {
        finish(reject, new Error(data.statementError));
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(reject, new Error("The PDF reader did not start. Reload the page, or paste the statement text into the box below."));
    };
    worker.postMessage({ statementPdf: arrayBuffer }, [arrayBuffer]);
  });
}
