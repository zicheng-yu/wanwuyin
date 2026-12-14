// Short Chinese object names only. Read the unmodified liblouis zhcn-cbs table,
// preferring phrase mappings (e.g. 长颈) to individual characters. This is not
// a document translator. Keep the curated seals' existing cells intact.
export function labelTranslator(source: string) {
  const dictionary = new Map<string, string>();
  let longest = 0;
  for (const line of source.split(/\r?\n/)) {
    const match = /^(?:sign|always)\s+((?:\\x[\da-f]{4})+)\s+([1-6-]+)(?:\s|$)/i.exec(line);
    if (!match) continue;
    const word = match[1].replace(/\\x([\da-f]{4})/ig, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (!/^\p{Script=Han}+$/u.test(word) || dictionary.has(word)) continue;
    const cells = match[2].split("-").map(dots =>
      String.fromCharCode([...dots].reduce((cell, n) => cell | (1 << (+n - 1)), 0x2800))).join("");
    dictionary.set(word, cells);
    longest = Math.max(longest, word.length);
  }
  return (label: string) => {
    let cells = "";
    for (let i = 0; i < label.length;) {
      let end = Math.min(label.length, i + longest);
      while (end > i && !dictionary.has(label.slice(i, end))) end--;
      if (end === i) return undefined;
      cells += dictionary.get(label.slice(i, end));
      i = end;
    }
    return cells || undefined;
  };
}

let translate: ReturnType<typeof labelTranslator> | undefined;
export async function nameCells(label: string) {
  if (!translate) {
    const table = await fetch("braille/zhcn-cbs.ctb.gz");
    if (!table.ok) throw new Error("字表加载失败，请刷新重试。");
    const bytes = new Uint8Array(await table.arrayBuffer());
    // Some static hosts already set Content-Encoding: gzip.
    const text = bytes[0] === 31 && bytes[1] === 139
      ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
      : new TextDecoder().decode(bytes);
    translate = labelTranslator(text);
  }
  return translate(label.trim());
}
