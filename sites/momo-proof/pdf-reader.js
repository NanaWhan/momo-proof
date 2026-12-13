function decodePdfLiteral(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= text.length) break;
    const esc = text[i];
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === "(" || esc === ")" || esc === "\\") out += esc;
    else if (esc >= "0" && esc <= "7") {
      let oct = esc;
      for (let k = 0; k < 2 && i + 1 < text.length && text[i + 1] >= "0" && text[i + 1] <= "7"; k += 1) {
        i += 1;
        oct += text[i];
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function extractTextOperators(content) {
  const lines = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  let btMatch;
  while ((btMatch = btRegex.exec(content)) !== null) {
    const block = btMatch[1];
    const parts = [];
    const opRegex = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^)\\]|\\.)*)\)\s*Tj/g;
    let opMatch;
    while ((opMatch = opRegex.exec(block)) !== null) {
      if (opMatch[1] !== undefined) {
        const innerRegex = /\(((?:[^)\\]|\\.)*)\)/g;
        let inner;
        let joined = "";
        while ((inner = innerRegex.exec(opMatch[1])) !== null) {
          joined += decodePdfLiteral(inner[1]);
        }
        if (joined.trim()) parts.push(joined);
      } else if (opMatch[2] !== undefined) {
        const decoded = decodePdfLiteral(opMatch[2]);
        if (decoded.trim()) parts.push(decoded);
      }
    }
    if (parts.length > 0) {
      lines.push(parts.join(" "));
    }
  }
  return lines.join("\n");
}

async function inflateBytes(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser DecompressionStream is unavailable.");
  }
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) {
    end -= 1;
  }
  const trimmed = bytes.subarray(0, end);
  for (const format of ["deflate", "deflate-raw"]) {
    try {
      const stream = new Blob([trimmed]).stream().pipeThrough(new DecompressionStream(format));
      const buffer = await new Response(stream).arrayBuffer();
      return new TextDecoder("latin1").decode(buffer);
    } catch {
      continue;
    }
  }
  throw new Error("Failed to decompress FlateDecode stream.");
}

export async function extractTextFromPdfBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const latin1 = new TextDecoder("latin1").decode(bytes);
  if (!latin1.startsWith("%PDF-")) {
    throw new Error("Selected file does not look like a PDF.");
  }

  const chunks = [];
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let match;
  while ((match = streamRegex.exec(latin1)) !== null) {
    const dict = match[1];
    const start = match.index + match[0].length;
    const end = latin1.indexOf("endstream", start);
    if (end === -1) break;
    const rawSlice = bytes.subarray(start, end);
    const isFlate = /\/FlateDecode\b/.test(dict);
    let content = "";
    if (isFlate) {
      try {
        content = await inflateBytes(rawSlice);
      } catch {
        continue;
      }
    } else {
      content = new TextDecoder("latin1").decode(rawSlice);
    }
    const extracted = extractTextOperators(content);
    if (extracted.trim()) {
      chunks.push(extracted);
    }
    streamRegex.lastIndex = end + 9;
  }

  const combined = chunks.join("\n").trim();
  if (!combined) {
    throw new Error(
      "No readable text was found in this PDF (it may use custom font encoding or encryption). Copy-paste the statement text into the box below instead.",
    );
  }
  return combined;
}
