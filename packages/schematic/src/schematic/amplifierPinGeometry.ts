import { GRID_SIZE, SYMBOL_GRID_SIZE } from "./types";

export const AMPLIFIER_PIN_ROW = SYMBOL_GRID_SIZE;
export const COMPARATOR_CLOCK_PIN_Y = 4 * GRID_SIZE;

export const SINGLE_ENDED_AMPLIFIER_PINS = {
  inputX: -3 * SYMBOL_GRID_SIZE,
  triangleOutputX: 3 * SYMBOL_GRID_SIZE,
  trapezoidOutputX: 1.5 * SYMBOL_GRID_SIZE
};

export const DIFFERENTIAL_AMPLIFIER_PINS = {
  inputX: -4 * SYMBOL_GRID_SIZE,
  triangleOutputX: SYMBOL_GRID_SIZE,
  trapezoidOutputX: SYMBOL_GRID_SIZE / 2
};
