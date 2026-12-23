/**
 * Browser-side file download helper.
 *
 * Lives on its own (rather than inside a feature component) so every panel that
 * offers an export — CSV schedules, SVG/HTML/DXF drawing sets, JSON/IFC model
 * downloads — can share one implementation without importing a sibling panel.
 */

/** Trigger a client-side download of `text` as a file named `filename`. */
export function downloadText(filename: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Release the object URL after the browser has had a chance to start the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
