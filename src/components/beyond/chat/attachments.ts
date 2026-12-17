/**
 * Beyond Brain chat — what the composer accepts as an attachment.
 *
 * Images, PDFs and zips ride along as data URLs the server writes to a temp
 * folder (a zip is unpacked there, server/utils/zip-attachment.js); anything
 * text-like is inlined into the prompt verbatim. The size caps keep a stray
 * drop of a log file or a RAW photo from blowing up the turn.
 */

export const TEXT_LIKE_MIME = /^(text\/|application\/(json|xml|javascript|typescript|x-yaml|yaml))/;
export const TEXT_LIKE_EXT = /\.(md|txt|json|ya?ml|csv|tsv|log|html?|css|js|ts|tsx|jsx|py|sh|toml|ini|env|jsonl)$/i;
export const MAX_TEXT_BYTES = 256 * 1024;
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_ZIP_BYTES = 20 * 1024 * 1024;

/** Windows reports zips as x-zip-compressed and iCloud with no type at all. */
export const isZipFile = (file: File): boolean =>
  /^application\/(zip|x-zip|x-zip-compressed)$/.test(file.type) || /\.zip$/i.test(file.name);
