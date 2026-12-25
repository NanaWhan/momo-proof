const LOCKED = "This PDF is locked with a password. Save a copy without the password, or paste the statement text into the box below.";
const DAMAGED = "This PDF could not be read. It may be damaged. Paste the statement text into the box below instead.";
const NO_TEXT = "No readable text was found in this PDF. It may be a scan or a photo. Paste the statement text into the box below instead.";

function pageText(items) {
  let text = "";
  let previous = null;
  for (const item of items) {
    if (typeof item.str !== "string") {
      continue;
    }
    if (previous !== null && item.str.length > 0) {
      const newLine = Math.abs(item.transform[5] - previous.transform[5]) > 2;
      const gap = item.transform[4] - (previous.transform[4] + previous.width);
      if (newLine && !text.endsWith("\n")) {
        text += "\n";
      } else if (!newLine && Math.abs(gap) > 1 && !/\s$/.test(text)) {
        text += " ";
      }
    }
    text += item.str;
    if (item.hasEOL && !text.endsWith("\n")) {
      text += "\n";
    }
    if (item.str.length > 0) {
      previous = item;
    }
  }
  return text;
}

export async function readPdfText(pdfjs, bytes) {
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      pages.push(pageText((await page.getTextContent()).items).trim());
      page.cleanup();
    }
    if (!pages.some(Boolean)) {
      throw new Error(NO_TEXT);
    }
    return pages.map((text, index) => text || `[PDF page ${index + 1} has no readable text]`).join("\n");
  } catch (error) {
    if (error.message === NO_TEXT) {
      throw error;
    }
    throw new Error(error.name === "PasswordException" ? LOCKED : DAMAGED, { cause: error });
  } finally {
    await task.destroy();
  }
}
