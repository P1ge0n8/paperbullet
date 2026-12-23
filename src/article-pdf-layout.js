// Match object-fit: cover using source pixels. Each panel has its own focus point.
export function photoCrop(naturalWidth, naturalHeight, width, height, fit, position) {
 if (fit !== 'cover') return [0, 0, naturalWidth, naturalHeight];
 const scale = Math.max(width / naturalWidth, height / naturalHeight);
 const w = width / scale, h = height / scale;
 const [x, y] = position.split(/\s+/).map(value => parseFloat(value) / 100);
 return [(naturalWidth - w) * x, (naturalHeight - h) * y, w, h];
}

// Coordinates are relative to the entire paper. Shared edges must round to
// the same output pixel, including at the joins of a row of photographs.
export function photoPlacement(box, scale, offset, bandHeight) {
 const left = Math.round(box.left * scale);
 const top = Math.round(box.top * scale);
 const right = Math.round(box.right * scale);
 const bottom = Math.round(box.bottom * scale);
 if (bottom <= offset || top >= offset + bandHeight || right <= left || bottom <= top) return null;
 return [left, top - offset, right - left, bottom - top];
}
