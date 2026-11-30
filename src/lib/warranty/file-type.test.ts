import { describe, expect, it } from "vitest";
import { sniffFile } from "./file-type";

describe("sniffFile", () => {
  it("reconhece PDF, JPEG, PNG e WebP", () => {
    expect(sniffFile(Buffer.from("%PDF-1.7 ..."))?.ext).toBe("pdf");
    expect(sniffFile(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(sniffFile(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext).toBe("png");
    expect(sniffFile(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe("webp");
  });
  it("rejeita o resto", () => {
    expect(sniffFile(Buffer.from("<html></html>"))).toBeNull();
    expect(sniffFile(new Uint8Array())).toBeNull();
  });
});
