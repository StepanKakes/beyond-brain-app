/**
 * Beyond Brain — a zip dropped into the chat.
 *
 * The archive is unpacked next to the other attachments and the agent gets the
 * paths, so it reads only what it needs. A zip is untrusted input: every entry
 * name is rebuilt from safe segments (nothing can land outside `targetDir`, and
 * the names are valid on the Windows box), and the size is counted while
 * unpacking because the sizes in the header can lie.
 */
import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import JSZip from 'jszip';

export const ZIP_LIMITS = { files: 500, bytes: 100 * 1024 * 1024 };

const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** One path segment that is safe on Windows and cannot climb out of its folder. */
export function safeSegment(segment) {
  const cleaned = segment
    .replace(/[<>:"|?*\\/\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!cleaned) return '';
  const named = WINDOWS_RESERVED.test(cleaned) ? `_${cleaned}` : cleaned;
  if (named.length <= 100) return named;
  const ext = path.extname(named).slice(0, 12);
  return named.slice(0, 100 - ext.length) + ext;
}

function safeRelativePath(entryName) {
  return entryName.split(/[\\/]+/).map(safeSegment).filter(Boolean).join('/');
}

/** `a/b.md` → `a/b (2).md` when the name is taken (Windows ignores case). */
function uniquePath(relative, taken) {
  const { dir, name, ext } = path.posix.parse(relative);
  let candidate = relative;
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) {
    candidate = path.posix.join(dir, `${name} (${n})${ext}`);
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Unpack `buffer` into `targetDir`.
 * @returns {Promise<string[]>} relative paths of the files written
 * @throws {Error} with a message in Czech meant for the person in the chat;
 *   nothing stays on disk in that case
 */
export async function unpackZip(buffer, targetDir, limits = ZIP_LIMITS) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new Error(
      /encrypted/i.test(error?.message || '')
        ? 'zip je zamčený heslem'
        : 'soubor je poškozený nebo to není zip',
      { cause: error },
    );
  }

  const entries = Object.values(zip.files).filter((entry) => !entry.dir && !JUNK.test(entry.name));
  if (entries.length === 0) throw new Error('zip je prázdný');
  if (entries.length > limits.files) {
    throw new Error(`v zipu je ${entries.length} souborů, limit je ${limits.files}`);
  }

  const taken = new Set();
  const written = [];
  let total = 0;
  try {
    for (const entry of entries) {
      const safe = safeRelativePath(entry.name);
      if (!safe) continue;
      const relative = uniquePath(safe, taken);
      const destination = path.join(targetDir, ...relative.split('/'));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const counter = new Transform({
        transform(chunk, _encoding, done) {
          total += chunk.length;
          if (total > limits.bytes) {
            done(new Error(`rozbalený zip má přes ${Math.round(limits.bytes / 1024 / 1024)} MB`));
          } else {
            done(null, chunk);
          }
        },
      });
      await pipeline(entry.nodeStream(), counter, createWriteStream(destination, { flags: 'wx' }));
      written.push(relative);
    }
  } catch (error) {
    await fs.rm(targetDir, { recursive: true, force: true });
    throw error;
  }
  return written;
}

const LISTED = 60;

/** What the agent is told about an unpacked zip. */
export function zipNote(name, dir, files) {
  const listed = files.slice(0, LISTED).map((file) => `- ${file}`).join('\n');
  const rest = files.length > LISTED ? `\n- … and ${files.length - LISTED} more, list the folder to see them` : '';
  return `[The attached zip "${name}" is unpacked in ${dir}. The folder is temporary, copy out anything that should stay. Files inside, read them with the Read tool:]\n${listed}${rest}`;
}
