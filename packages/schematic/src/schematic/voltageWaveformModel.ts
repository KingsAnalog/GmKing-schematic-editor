import { parseEngineeringValue } from "../shared/engineeringUnits";
import { MAX_PWL_PAIRS, voltageSourceFieldValue } from "./voltageSourceModel";
import type { ComponentInstance } from "./types";

/** A sum allows a delayed ramp to retain its named time parameters. */
export interface VoltageWaveformPoint {
  time: string | readonly [string, string];
  value: string;
}

type Level = (key: string, fallback: string) => string;

export function rampWaveform(instance: ComponentInstance, level: Level, delay: string, duration: string): VoltageWaveformPoint[] {
  const down = instance.values["vsource:ramp:direction"] === "down";
  const start = down ? level("highValue", "1") : level("lowValue", "0");
  const end = down ? level("lowValue", "0") : level("highValue", "1");
  const delayIsZero = parseEngineeringValue(delay) === 0;
  return [
    { time: "0", value: start },
    ...(delayIsZero ? [] : [{ time: delay, value: start }]),
    { time: delayIsZero ? duration : [delay, duration], value: end }
  ];
}

export function bitWaveform(instance: ComponentInstance, level: Level): VoltageWaveformPoint[] {
  const raw = (key: string, fallback: string) => instance.values["vsource:bit:" + key]?.trim() || fallback;
  const sequence = raw("sequence", "01").replace(/\s+/g, "");
  if (!/^[01]+$/.test(sequence)) throw new Error("Bit sequence must contain only 0 and 1.");
  const repeats = Number(raw("repeats", "1"));
  if (!Number.isSafeInteger(repeats) || repeats < 1 || sequence.length * repeats > MAX_PWL_PAIRS) {
    throw new Error("Bit sequence and repeat count must generate 1 to " + MAX_PWL_PAIRS + " bits.");
  }
  const time = (field: string, fallback: string, positive = false) => readNumber(raw(field, fallback), field, "s", positive);
  const period = time("period", "1u", true);
  const delay = time("delay", "0");
  const rise = time("riseTime", String(period / 100));
  const fall = time("fallTime", String(period / 100));
  const riseDelay = time("riseDelay", "0");
  const fallDelay = time("fallDelay", "0");
  const values = { "0": level("zeroValue", "0"), "1": level("oneValue", "1") };
  const bits = sequence.repeat(repeats).split("") as ("0" | "1")[];
  const points = [{ time: "0", value: values[bits[0]] }];
  const end = Number(timeText(delay + bits.length * period));
  let previousEnd = 0;
  let previousTime = 0;
  const append = (t: number, value: string) => {
    if (!Number.isFinite(t) || t < previousTime || (t === previousTime && points.at(-1)?.value !== value)) {
      throw new Error("Bit timing overlaps or exceeds time precision.");
    }
    if (t === previousTime) return;
    points.push({ time: timeText(t), value });
    previousTime = t;
  };
  for (let i = 1; i < bits.length; i++) {
    if (bits[i] === bits[i - 1]) continue;
    const high = bits[i] === "1";
    const start = Number(timeText(delay + i * period + (high ? riseDelay : fallDelay)));
    // A PWL edge needs two distinct sample times, including for a zero transition time.
    const stop = Number(timeText(start + ((high ? rise : fall) || period * 1e-9)));
    if (start < previousEnd || stop <= start || stop > end) throw new Error("Bit edges overlap or extend past the waveform end.");
    append(start, values[bits[i - 1]]);
    append(stop, values[bits[i]]);
    previousEnd = stop;
  }
  append(end, values[bits[bits.length - 1]]);
  if (points.length > MAX_PWL_PAIRS) throw new Error("Bit waveform exceeds " + MAX_PWL_PAIRS + " PWL points.");
  return points;
}

export function noiseWaveform(instance: ComponentInstance): VoltageWaveformPoint[] {
  const raw = (key: string, fallback: string) => instance.values["vsource:noise:" + key]?.trim() || fallback;
  const amplitude = readNumber(voltageSourceFieldValue(instance, "main"), "Noise RMS amplitude", "V");
  const interval = readNumber(raw("interval", "10n"), "Sample interval", "s", true);
  const duration = readNumber(raw("duration", "1u"), "Noise duration", "s", true);
  const fallbackSeed = [...instance.id].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const seed = Number(raw("seed", String(fallbackSeed)));
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Random seed must be an unsigned 32-bit integer.");
  const count = Math.max(1, Math.ceil(duration / interval - 1e-12)) + 1;
  if (count < 2 || count > MAX_PWL_PAIRS) throw new Error("Noise waveform must contain 2 to " + MAX_PWL_PAIRS + " PWL points.");
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return (((x ^ (x >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => {
    const sample = amplitude * Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    if (!Number.isFinite(sample)) throw new Error("Noise amplitude exceeds numeric range.");
    return { time: timeText(i === count - 1 ? duration : i * interval), value: String(sample) };
  });
}

function timeText(time: number) {
  return String(Number(time.toPrecision(15)));
}

function readNumber(raw: string, field: string, baseUnit: string, positive = false) {
  const number = parseEngineeringValue(raw, { baseUnit });
  if (number === null || !Number.isFinite(number) || number < 0 || (positive && number === 0)) {
    throw new Error(field + (positive ? " must be a positive number." : " must be a nonnegative number."));
  }
  return number;
}
