// The one form text takes in the app, however it came in (Ctrl+V, the paste button, typed, saved
// earlier) and before it goes to any API: the same words always reach the detectors as the same
// characters. Clipboard text from Windows and web pages carries hidden differences (\r\n line
// breaks, no-break spaces, zero-width characters) that change detectors' verdicts.

/** Line breaks as \n, odd spaces as plain spaces, invisible characters dropped, no spaces at line ends. Words and punctuation are kept as they are. */
export function commonText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n')
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
    .replace(/[ \t]+$/gm, '');
}
