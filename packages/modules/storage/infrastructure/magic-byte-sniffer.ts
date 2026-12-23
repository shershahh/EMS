// Magic-byte check of the declared content type on plaintext (R0 LLD §11.3 MIME validation).
// The LLD names the `file-type` library; it is not an installed dependency (rule: no new third-party
// dependency in this work), so this is a small signature table behind the same `ContentSniffer` port.
// [DERIVED, CONF-IMPL-R0-26] Fail closed: a declared type with no rule here never matches. Types that
// have no magic number (`text/plain`, `text/csv`) match only valid UTF-8 without NUL bytes. OOXML / ODF
// documents are ZIP containers, so they match the ZIP signature (the container is not unpacked).
import type { ContentSniffer } from '../ports/upload.js';

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

const ZIP: (b: Uint8Array) => boolean = (b) =>
  startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]);

function plainText(b: Uint8Array): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    // The head may cut a multi-byte sequence in half; tolerate up to 3 trailing bytes.
    for (let cut = 1; cut <= 3 && b.length > cut; cut++) {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, b.length - cut));
        return true;
      } catch {
        /* try a shorter prefix */
      }
    }
    return false;
  }
}

const RULES: Readonly<Record<string, (b: Uint8Array) => boolean>> = {
  'application/pdf': (b) => startsWith(b, ascii('%PDF-')),
  'image/png': (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  'image/gif': (b) => startsWith(b, ascii('GIF87a')) || startsWith(b, ascii('GIF89a')),
  'image/webp': (b) => startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8),
  'application/zip': ZIP,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ZIP,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ZIP,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ZIP,
  'application/vnd.oasis.opendocument.text': ZIP,
  'application/vnd.oasis.opendocument.spreadsheet': ZIP,
  'application/msword': (b) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  'application/vnd.ms-excel': (b) =>
    startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  'text/plain': plainText,
  'text/csv': plainText,
};

export class MagicByteSniffer implements ContentSniffer {
  matches(declaredType: string, head: Uint8Array): boolean {
    const rule = RULES[declaredType.trim().toLowerCase()];
    return rule !== undefined && rule(head);
  }
}
