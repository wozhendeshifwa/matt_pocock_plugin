// Keep untrusted excerpts in a single JSON value, including in Markdown drafts.
export function draftData(value, replacer) {
  return JSON.stringify(value, replacer).replace(/[<>`\u2028\u2029]/g, c =>
    '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}
