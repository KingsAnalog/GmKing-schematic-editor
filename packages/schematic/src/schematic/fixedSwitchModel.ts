import { spntPosition, spntThrowCount } from "./spntSwitchModel";
import { switchNetlistParameters } from "./switchModel";
import type { ComponentInstance } from "./types";

export type FixedSwitchState = "on" | "off";

export interface FixedSwitchBranch {
  from: string;
  to: string;
  state: FixedSwitchState;
  resistance: string;
}

export interface FixedSwitchPlan {
  branches: FixedSwitchBranch[];
  /** Errors that prevent the fixed-state model from being used. */
  errors: string[];
  /** Explanations for a choice that is honored explicitly (for example switch controls). */
  notes: string[];
}

export interface FixedSwitchPlanOptions {
  /** Pins that are active on the resolved symbol. Hidden pins are not connected. */
  visiblePins: readonly string[];
  /** Whether a pin has an actual wire or another connection. */
  controlConnected?: (pinId: string) => boolean;
  invalid?: (label: string, value: string) => void;
}

/**
 * Shared fixed-state switch model for symbolic analysis and structural export.
 * Branch resistance is chosen from the user-visible state, never from a
 * dynamically solved control voltage.
 */
export function fixedSwitchPlan(instance: ComponentInstance, options: FixedSwitchPlanOptions): FixedSwitchPlan {
  const errors: string[] = [];
  const notes: string[] = [];
  const branches: FixedSwitchBranch[] = [];
  const read = () => switchNetlistParameters(instance, false, options.invalid ?? (() => {}));

  if (instance.type === "switch") {
    const hasControl = options.visiblePins.includes("ctrl");
    const connected = hasControl && (options.controlConnected?.("ctrl") ?? false);
    if (connected) {
      errors.push(`${instance.ref}: Ctrl is connected; this switch needs a dynamic control signal that symbolic analysis cannot resolve. Hide the Ctrl pin to analyze its fixed state.`);
    }
    const closed = instance.variantId === "closed";
    const { ron, roff } = read();
    branches.push({
      from: "p", to: "n", state: closed ? "on" : "off", resistance: closed ? ron : roff
    });
    return { branches, errors, notes };
  }

  if (instance.type === "spntSwitch") {
    const count = spntThrowCount(instance);
    const position = spntPosition(instance);
    const { ron, roff } = read();
    for (let index = 0; index < count; index += 1) {
      const selected = position === index + 1;
      branches.push({
        from: "common", to: `throw${index + 1}`, state: selected ? "on" : "off", resistance: selected ? ron : roff
      });
    }
    return { branches, errors, notes };
  }

  errors.push(`${instance.ref}: ${instance.type} is not a fixed-state switch.`);
  return { branches, errors, notes };
}
