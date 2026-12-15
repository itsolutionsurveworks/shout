// A small reader for .xlsx files, so the Members tool needs no extra package.
// An .xlsx is a zip of XML files: read the zip's index, inflate the shared strings and the first sheet with the
// browser's own DecompressionStream, and return the cells as rows of text. Formulas give their last saved value.
// Old .xls files are a different format and are not supported (the caller says to save as .xlsx or .csv).

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);

interface Entry { name: string; method: number; size: number; offset: number }

function entries(buf: ArrayBuffer): Entry[] {
  const v = new DataView(buf);
  // The index ("end of central directory") sits at the very end, possibly before a short comment.
  let end = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 65535); i--) {
    if (u32(v, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("This is not an Excel (.xlsx) file.");
  const count = u16(v, end + 10);
  let p = u32(v, end + 16);
  const out: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (u32(v, p) !== 0x02014b50) throw new Error("This Excel file looks damaged.");
    const nameLen = u16(v, p + 28), extraLen = u16(v, p + 30), commentLen = u16(v, p + 32);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    out.push({ name, method: u16(v, p + 10), size: u32(v, p + 20), offset: u32(v, p + 42) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function read(buf: ArrayBuffer, e: Entry): Promise<string> {
  const v = new DataView(buf);
  const start = e.offset + 30 + u16(v, e.offset + 26) + u16(v, e.offset + 28);
  const data = new Uint8Array(buf, start, e.size);
  if (e.method === 0) return new TextDecoder().decode(data);
  if (e.method !== 8) throw new Error("This Excel file uses a compression Shout can't read. Save it as .csv instead.");
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const textOf = (el: Element) => Array.from(el.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("");

// "C" -> 2, "AA" -> 26
const column = (ref: string) => [...ref.replace(/[^A-Z]/gi, "").toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export async function readXlsxRows(buf: ArrayBuffer): Promise<string[][]> {
  const files = entries(buf);
  const sheet = files
    .filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))[0];
  if (!sheet) throw new Error("No sheet found in this Excel file.");

  const sharedEntry = files.find((f) => f.name === "xl/sharedStrings.xml");
  const shared = sharedEntry
    ? Array.from(xml(await read(buf, sharedEntry)).getElementsByTagName("si")).map(textOf)
    : [];

  const rows: string[][] = [];
  for (const row of Array.from(xml(await read(buf, sheet)).getElementsByTagName("row"))) {
    const cells: string[] = [];
    for (const c of Array.from(row.getElementsByTagName("c"))) {
      const type = c.getAttribute("t");
      const value = c.getElementsByTagName("v")[0]?.textContent ?? "";
      cells[column(c.getAttribute("r") ?? "A")] =
        type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? textOf(c) : value;
    }
    rows.push(Array.from(cells, (c) => c ?? "")); // fills any skipped columns with ""
  }
  return rows;
}
