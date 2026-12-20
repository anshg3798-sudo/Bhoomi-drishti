export function rectangleGeometry(a, b) {
  const west = Math.min(a[0], b[0]), east = Math.max(a[0], b[0]);
  const south = Math.min(a[1], b[1]), north = Math.max(a[1], b[1]);
  return { type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] };
}
