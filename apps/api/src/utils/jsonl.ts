import fs from "fs";
import readline from "readline";

export async function readJsonl<T = any>(filePath: string): Promise<T[]> {
  if (!fs.existsSync(filePath)) return [];

  const stream = fs.createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  const rows: T[] = [];
  for await (const line of rl) {
    const trimmed = String(line).trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      // ignore bad lines
    }
  }
  return rows;
}
