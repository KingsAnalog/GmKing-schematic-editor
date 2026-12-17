import { parseEngineeringValue } from "../shared/engineeringUnits";

export function diodeGeometry(w: string, l: string, units: "meters" | "micrometers") {
  const width = parseEngineeringValue(w);
  const length = parseEngineeringValue(l);
  const scale = units === "micrometers" ? 1e6 : 1;
  if (width !== null && length !== null) {
    const area = (width * scale) * (length * scale);
    const perimeter = 2 * (width + length) * scale;
    if (width <= 0 || length <= 0 || area <= 0 || !Number.isFinite(area) || !Number.isFinite(perimeter)) return null;
    return { area: String(Number(area.toPrecision(14))), perimeter: String(Number(perimeter.toPrecision(14))), symbolic: false };
  }
  const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
  if ((width === null ? !identifier.test(w) : width <= 0 || !Number.isFinite(width))
    || (length === null ? !identifier.test(l) : length <= 0 || !Number.isFinite(length))) return null;
  // Use SI numeric literals inside expressions so suffixes have the same meaning in both simulators.
  const operands = [width ?? w, length ?? l];
  const product = operands.join("*");
  const sum = operands.join("+");
  return {
    area: scale === 1 ? product : product + "/1e-12",
    perimeter: "2*(" + sum + ")" + (scale === 1 ? "" : "/1e-6"),
    symbolic: true
  };
}
