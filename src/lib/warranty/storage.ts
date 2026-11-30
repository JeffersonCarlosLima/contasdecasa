import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/i;

/** Pasta raiz dos arquivos (volume Docker em produção). */
export function warrantyRoot(): string {
  return process.env.WARRANTY_FILES_DIR || path.join(process.cwd(), ".data", "garantias");
}

function resolveSafe(familyId: string, key: string): string {
  if (!UUID.test(familyId) || !KEY.test(key)) throw new Error("Caminho de arquivo inválido.");
  const root = path.resolve(warrantyRoot());
  const full = path.resolve(root, familyId, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Caminho de arquivo inválido.");
  return full;
}

export async function storeWarrantyFile(familyId: string, data: Buffer, ext: string): Promise<string> {
  const key = `${randomUUID()}.${ext}`;
  const full = resolveSafe(familyId, key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data, { flag: "wx" });
  return key;
}

export async function readWarrantyFile(familyId: string, key: string): Promise<Buffer> {
  return readFile(resolveSafe(familyId, key));
}

export async function removeWarrantyFile(familyId: string, key: string): Promise<void> {
  try {
    await unlink(resolveSafe(familyId, key));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}
