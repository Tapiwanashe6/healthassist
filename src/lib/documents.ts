/*
 * Document rules (D38), shared by the upload action and its tests. The type is
 * decided from the file's own bytes, never from its name or the browser's
 * claim, and must match what the storage bucket accepts.
 */

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const DOCUMENT_CATEGORIES = [
  "lab_report",
  "imaging",
  "letter",
  "discharge_summary",
  "other",
] as const;

export type DocumentMime = "application/pdf" | "image/jpeg" | "image/png";

const SIGNATURES: { mime: DocumentMime; bytes: number[] }[] = [
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
];

/** The document type from its first bytes, or null if it isn't PDF, PNG or JPEG. */
export function detectDocumentType(head: Uint8Array): DocumentMime | null {
  return (
    SIGNATURES.find((s) => s.bytes.length <= head.length && s.bytes.every((b, i) => head[i] === b))
      ?.mime ?? null
  );
}
