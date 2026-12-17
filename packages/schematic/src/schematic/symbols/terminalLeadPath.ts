import type { PinDef, Point } from "../types";
import { SYMBOL_STROKE_WIDTH } from "./symbolPrimitives";

/** Separate terminal-adjacent straight segments without changing the artwork.
 * Symbol builders emit absolute SVG commands; pin IDs/geometry remain catalog-owned.
 */
export function separateTerminalLeads(data: string, pins: readonly PinDef[], width: number, height: number, renderedPins = pins,
  options?: { widths?: ReadonlyMap<string, number>; separateAll: boolean }) {
  const xy = (pin: PinDef) => ({ x: width / 2 + pin.x, y: height / 2 + pin.y });
  const terminals = pins.map((pin, index) => ({ origin: xy(pin), target: xy(renderedPins[index]), width: options?.widths?.get(pin.id) }));
  const terminalAt = (point: Point) => terminals.find(({ origin }) =>
    Math.abs(origin.x - point.x) < 1e-6 && Math.abs(origin.y - point.y) < 1e-6);
  let point = { x: 0, y: 0 };
  let start = point;
  const body: string[] = [];
  const leads: string[] = [];
  const leadGroups = new Map<number, string[]>();
  const commands = Array.from(data.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/g));
  for (const [index, match] of commands.entries()) {
    const [, command, args] = match;
    const numbers = args.match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    const next = command === "Z" ? start : command === "H" ? { x: numbers[0], y: point.y }
      : command === "V" ? { x: point.x, y: numbers[0] }
      : { x: numbers.at(-2)!, y: numbers.at(-1)! };
    if (command === "M") start = next;
    const startPin = terminalAt(point);
    const endPin = terminalAt(next);
    const stroke = Math.max(startPin?.width ?? 0, endPin?.width ?? 0);
    if ((startPin || endPin) && (stroke || options?.separateAll !== false) && ["L", "H", "V"].includes(command)) {
      const from = startPin?.target ?? point;
      const to = endPin?.target ?? next;
      const lead = ["M", from.x, from.y, "L", to.x, to.y].join(" ");
      if (stroke) {
        const group = leadGroups.get(stroke) ?? [];
        group.push(lead);
        leadGroups.set(stroke, group);
      } else {
        leads.push(lead);
      }
      // Keep the original join where a pin lead is part of the same path as the body.
      // A separate butt-capped stroke alone can expose a notch at the first bend.
      if (startPin && !endPin && commands[index + 1] && commands[index + 1][1] !== "M") {
        const stub = joinStub(next, point);
        body.push(`M ${stub.x} ${stub.y} L ${next.x} ${next.y}`);
      } else if (endPin && !startPin && commands[index - 1]?.[1] !== "M") {
        const stub = joinStub(point, next);
        body.push(`L ${stub.x} ${stub.y} M ${next.x} ${next.y}`);
      } else {
        body.push(`M ${next.x} ${next.y}`);
      }
    } else body.push(match[0].trim());
    point = next;
  }
  return { body: body.join(" "), leads: leads.join(" "), leadGroups };
}

function joinStub(bend: Point, pin: Point) {
  const dx = pin.x - bend.x;
  const dy = pin.y - bend.y;
  const fraction = Math.min(1, SYMBOL_STROKE_WIDTH / Math.hypot(dx, dy));
  return { x: bend.x + dx * fraction, y: bend.y + dy * fraction };
}
