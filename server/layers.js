/**
 * Layer names in an SVG, for the UI's layer picker.
 */

// Inkscape layer enumeration: <g inkscape:groupmode="layer" inkscape:label="N - name">.
// Inkscape writes the two attributes in either order.
const GROUP_TAG_RE = /<g\b[^>]*>/gi;
const GROUPMODE_LAYER_RE = /\binkscape:groupmode\s*=\s*["']layer["']/i;
const LABEL_RE = /\binkscape:label\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

/** [{ label, number }] in document order; number is the leading integer of the label, or null. */
export function extractLayers(svgString) {
  const layers = [];
  for (const [tag] of svgString.matchAll(GROUP_TAG_RE)) {
    if (!GROUPMODE_LAYER_RE.test(tag)) continue;
    const m = tag.match(LABEL_RE);
    if (!m) continue;
    const label = m[1] ?? m[2];
    const numMatch = label.match(/^\s*(\d+)/);
    layers.push({
      label,
      number: numMatch ? Number(numMatch[1]) : null,
    });
  }
  return layers;
}
