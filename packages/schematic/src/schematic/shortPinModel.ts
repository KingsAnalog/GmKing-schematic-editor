import { componentScale } from "./componentScaleModel";
import { componentSymbolPaths } from "./componentSymbolPaths";
import { hierarchyArtwork } from "./hierarchyArtwork";
import { voltageProbePolaritySymbol } from "./symbols/sourceSymbols";
import { mosfetCircleGeometry } from "./symbols/mosSymbols";
import { transistorCircleVisible } from "./transistorCircleModel";
import { GRID_SIZE, type ComponentDef, type ComponentInstance, type ComponentType, type Point } from "./types";

export const SHORT_PIN_VALUE_KEY = "shortPin";

const excluded = new Set<ComponentType>([
  "gm",
  "rectangle", "triangle", "circle", "polygon", "polyline", "arc", "annotation"
]);

export function supportsShortPins(type: ComponentType) {
  return !excluded.has(type);
}

export function shortPinsEnabled(instance: ComponentInstance) {
  return supportsShortPins(instance.type) && instance.values[SHORT_PIN_VALUE_KEY] === "true";
}

export function setShortPins(instance: ComponentInstance, enabled: boolean) {
  if (!supportsShortPins(instance.type)) return { kind: "noop", reason: "unsupported" } as const;
  if (shortPinsEnabled(instance) === enabled) return { kind: "noop", reason: "unchanged" } as const;
  if (enabled) instance.values[SHORT_PIN_VALUE_KEY] = "true";
  else delete instance.values[SHORT_PIN_VALUE_KEY];
  return { kind: "changed" } as const;
}

const leadLayers = ["path", "accentPath", "pinMarksPath"] as const;
type LeadPaths = Record<typeof leadLayers[number], string>;

interface PathCommand {
  op: string;
  raw: string;
  from: Point;
  to: Point;
}

const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

function readPath(data: string): PathCommand[] {
  let cursor = { x: 0, y: 0 };
  let start = cursor;
  const commands: PathCommand[] = [];
  for (const [raw, op, args] of data.matchAll(/([MLHVCSQTAZl])([^MLHVCSQTAZl]*)/g)) {
    const numbers = args.match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    const to = op === "Z" ? start : op === "H" ? { x: numbers[0], y: cursor.y }
      : op === "V" ? { x: cursor.x, y: numbers[0] }
      : op === "l" ? { x: cursor.x + numbers[0], y: cursor.y + numbers[1] }
      : { x: numbers.at(-2)!, y: numbers.at(-1)! };
    const command = { op, raw: isLine(op) ? `L ${to.x} ${to.y}` : raw.trim(), from: cursor, to };
    cursor = to;
    if (op === "M") start = to;
    const previous = commands.at(-1);
    if (previous && canJoinStraightCommands(previous, command)) {
      commands[commands.length - 1] = { op: "L", raw: `L ${to.x} ${to.y}`, from: previous.from, to };
    } else commands.push(command);
  }
  return commands;
}

function canJoinStraightCommands(first: PathCommand, second: PathCommand) {
  if (!isLine(first.op) || !isLine(second.op)) return false;
  const a = { x: first.to.x - first.from.x, y: first.to.y - first.from.y };
  const b = { x: second.to.x - second.from.x, y: second.to.y - second.from.y };
  return Math.abs(a.x * b.y - a.y * b.x) < 1e-6 && a.x * b.x + a.y * b.y > 0;
}

function isLine(op: string) {
  return op === "L" || op === "H" || op === "V" || op === "l";
}

function leadInterior(command: PathCommand, endpoint: Point) {
  if (!isLine(command.op)) return;
  const other = same(command.from, endpoint) ? command.to : same(command.to, endpoint) ? command.from : null;
  if (other && (Math.abs(other.x - endpoint.x) < 1e-6 || Math.abs(other.y - endpoint.y) < 1e-6)) return other;
}

function pointAlongLead(pin: Point, inner: Point, step: number, clearance: number) {
  const axis = Math.abs(inner.x - pin.x) < 1e-6 ? "y" : "x";
  const direction = Math.sign(inner[axis] - pin[axis]);
  const limit = inner[axis] - direction * clearance;
  const coordinate = (direction > 0 ? Math.floor(limit / step) : Math.ceil(limit / step)) * step;
  return direction * (coordinate - pin[axis]) > 1e-6 ? { ...pin, [axis]: coordinate } : pin;
}

/** Project onto the existing straight lead, choosing the innermost legal grid point. */
export function resolveShortPinGeometry(instance: ComponentInstance, normal: ComponentDef): ComponentDef {
  const scale = componentScale(instance);
  const { width, height } = normal.size;
  if (normal.symbol === "voltageProbe-polarity") {
    // This view has no leads to trim. Keep the established pin spacing and draw the signs from it.
    if (scale === 0.5) return normal;
    const pinDistance = 3 * GRID_SIZE;
    const pins = normal.pins.map(pin => ({
      ...pin,
      y: Math.sign(pin.y) * pinDistance,
      approach: { x: 0, y: -Math.sign(pin.y) }
    }));
    return { ...normal, pins, shortLeadPaths: {
      path: voltageProbePolaritySymbol(width, height, pinDistance), accentPath: "", pinMarksPath: ""
    } };
  }
  const artwork = hierarchyArtwork(instance);
  const paths = artwork ? { path: artwork.path, accentPath: "", pinMarksPath: "" }
    : pickLeadPaths(componentSymbolPaths(instance, normal));
  const segments = Object.values(paths).flatMap(readPath);
  const mos = instance.type === "nmos" || instance.type === "pmos";
  const circleVisible = transistorCircleVisible(instance);
  const pins = normal.pins.map(pin => {
    if (mos && (pin.id === "g" || pin.id === "b")) return pin;
    if (circleVisible && (instance.type === "npn" || instance.type === "pnp") && pin.id === "b") return pin;
    const endpoint = { x: pin.x + width / 2, y: pin.y + height / 2 };
    const interior = segments.flatMap(command => leadInterior(command, endpoint) ?? [])
      .filter(point => !same(point, endpoint))
      .sort((a, b) => Math.hypot(a.x - endpoint.x, a.y - endpoint.y) - Math.hypot(b.x - endpoint.x, b.y - endpoint.y))[0];
    if (!interior) return pin;
    let clearance = artwork ? 0 : 3;
    if (mos && circleVisible) {
      const circle = mosfetCircleGeometry(width, height);
      const distance = Math.sqrt(Math.max(0, circle.radius ** 2 - (endpoint.x - circle.x) ** 2));
      clearance = Math.max(clearance, distance - Math.abs(interior.y - circle.y) + 4);
    }
    const guide = { x: interior.x - width / 2, y: interior.y - height / 2 };
    const step = GRID_SIZE / Math.min(1, scale);
    // The normal inverter supply leads extend one grid farther than their original endpoints.
    // Short mode still measures from the original endpoints before trimming the longer artwork.
    const shortOrigin = (normal.type === "inverter" || normal.type === "digitalBuffer")
      && (pin.id === "vdd" || pin.id === "gnd")
      ? { ...pin, y: Math.sign(pin.y) * 2 * GRID_SIZE } : pin;
    const preferred = pointAlongLead(shortOrigin, guide, step, clearance);
    const target = preferred === shortOrigin && !circleVisible
      ? pointAlongLead(shortOrigin, guide, step, 0) : preferred;
    return { ...pin, x: target.x, y: target.y,
      approach: { x: Math.sign(guide.x - pin.x), y: Math.sign(guide.y - pin.y) } };
  });
  trimComponentLeads(paths, normal, pins);
  return { ...normal, pins, shortLeadPaths: paths };
}

function pickLeadPaths({ path, accentPath, pinMarksPath }: LeadPaths): LeadPaths {
  return { path, accentPath, pinMarksPath };
}

function trimComponentLeads(paths: LeadPaths, normal: ComponentDef, short: ComponentDef["pins"]) {
  const { width, height } = normal.size;
  const moves = normal.pins.flatMap(pin => {
    const next = short.find(candidate => candidate.id === pin.id);
    if (!next) return [];
    const from = { x: pin.x + width / 2, y: pin.y + height / 2 };
    const to = { x: next.x + width / 2, y: next.y + height / 2 };
    return same(from, to) ? [] : [{ from, to }];
  });
  for (const layer of leadLayers) {
    const commands = readPath(paths[layer]);
    const output = commands.map(command => command.raw);
    commands.forEach((command, index) => {
      const move = moves.find(({ from, to }) => {
        const inner = leadInterior(command, from);
        return inner && Math.hypot(inner.x - from.x, inner.y - from.y) >= Math.hypot(to.x - from.x, to.y - from.y);
      });
      if (!move) return;
      if (same(command.from, move.from)) {
        const start = `M ${move.to.x} ${move.to.y}`;
        if (commands[index - 1]?.op === "M") {
          output[index - 1] = start;
          output[index] = `L ${command.to.x} ${command.to.y}`;
        } else {
          output[index] = `${start} L ${command.to.x} ${command.to.y}`;
        }
      } else {
        output[index] = `L ${move.to.x} ${move.to.y}`;
        if (commands[index + 1] && commands[index + 1].op !== "M") output[index] += ` M ${command.to.x} ${command.to.y}`;
      }
    });
    paths[layer] = output.join(" ");
  }
}
