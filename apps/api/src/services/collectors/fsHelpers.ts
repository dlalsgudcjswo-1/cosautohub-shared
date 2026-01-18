import fs from "fs/promises";
import path from "path";

export async function ensureDir(dirPath: string) {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function findNewestChildDir(parentDir: string): Promise<string | null> {
  try {
    const entries = await fs.readdir(parentDir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
    if (dirs.length === 0) return null;
    const newest = dirs[dirs.length - 1];
    return path.join(parentDir, newest);
  } catch {
    return null;
  }
}
