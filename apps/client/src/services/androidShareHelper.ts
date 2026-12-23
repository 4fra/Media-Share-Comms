import type { IncomingAndroidShare } from "./androidBridge";

export function extractShareUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return null;
  }
  const match = trimmed.match(/https?:\/\/[^\s<>"]+/i);
  return match ? match[0] : null;
}

export function decodeBase64ToBytes(base64Data: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64Data.includes(",")
    ? base64Data.slice(base64Data.indexOf(",") + 1)
    : base64Data;
  const binary = atob(cleaned);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function sharedFileToBrowserFile(
  share: Extract<IncomingAndroidShare, { kind: "file" }>,
): File {
  const safeName = share.name.trim() || "udostepniony-plik";
  const safeMime = share.mimeType.trim() || "application/octet-stream";
  const bytes = decodeBase64ToBytes(share.base64Data);
  return new File([bytes], safeName, {
    type: safeMime,
    lastModified: Date.now(),
  });
}
