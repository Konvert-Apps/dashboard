import { toJpeg } from "html-to-image";
import { EXPORT_HEIGHT, EXPORT_WIDTH } from "./brandSnapshotModel.js";

export const EXPORT_BACKGROUND = "#0b0b10";

// Renders the dedicated export node (fixed canvas, no app chrome) to a JPG and downloads it.
// Entirely client-side: nothing is uploaded or stored.
export async function exportNodeToJpg(node, filename) {
  if (!node) throw new Error("export node missing");
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready;
  }
  const dataUrl = await toJpeg(node, {
    width: EXPORT_WIDTH,
    height: EXPORT_HEIGHT,
    canvasWidth: EXPORT_WIDTH,
    canvasHeight: EXPORT_HEIGHT,
    pixelRatio: 1,
    quality: 0.92,
    cacheBust: true,
    backgroundColor: EXPORT_BACKGROUND,
    // The node is parked off-screen; render it in place on the canvas.
    style: { position: "static", left: "0", top: "0", transform: "none" },
  });
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
