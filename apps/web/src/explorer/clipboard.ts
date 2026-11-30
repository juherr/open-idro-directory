// The copy of the API request line, without the DOM: the page script hands
// it the clipboard writer and shows the confirmation only on `true`.

/** Writes `text` to the clipboard. */
export type ClipboardWriter = (text: string) => Promise<void>;

/**
 * Copies `text` with `write` and tells whether the copy succeeded. A writer
 * that throws or rejects (no clipboard in a non-secure local context, a
 * denied permission) yields `false`.
 */
export async function copyText(write: ClipboardWriter, text: string): Promise<boolean> {
  try {
    await write(text);
    return true;
  } catch {
    // The clipboard can be unavailable in non-secure local contexts.
    return false;
  }
}
