import type { AnalysisPortSelection } from "../../../src/schematic/types";

interface DifferentialCase {
  name: string;
  file?: string;
  numerator: string[];
  denominator: string[];
  smallSignal?: AnalysisPortSelection["smallSignal"];
  outputN?: string;
  currentOutput?: string;
  poles?: string[];
}

function matchedPair(type: string, parasitic = "", ro = "") {
  const bjt = type === "npn" || type === "pnp";
  const ref = bjt ? "Q" : "M";
  const model = {
    gm: "gm_" + ref + "1",
    ro: ro || "ro_" + ref + "1",
    ...(bjt ? { rpi: "rpi_Q1" } : {}),
    ...(parasitic ? { [parasitic]: parasitic + "_" + ref + "1" } : {})
  };
  return { [ref + "1"]: model, [ref + "2"]: model };
}

const longTail = ["nmos", "pmos", "npn", "pnp"].map(type => {
  const ref = type.endsWith("mos") ? "M1" : "Q1";
  return {
    name: type + "-long-tail",
    smallSignal: matchedPair(type),
    numerator: ["-gm_" + ref + "*RL*ro_" + ref],
    denominator: ["RL+ro_" + ref, "CL*RL*ro_" + ref]
  };
});

const feedbackZeros = ["nmos", "npn"].map(type => {
  const [ref, cap] = type === "nmos" ? ["M1", "Cgd"] : ["Q1", "Cmu"];
  return {
    name: type + "-differential-feedthrough",
    file: type + "-long-tail",
    smallSignal: matchedPair(type, cap),
    numerator: ["-gm_" + ref + "*RL*ro_" + ref, cap + "_" + ref + "*RL*ro_" + ref],
    denominator: ["RL+ro_" + ref, "(CL+" + cap + "_" + ref + ")*RL*ro_" + ref]
  };
});

const followers = ["nmos", "npn"].map(type => {
  const [ref, cap] = type === "nmos" ? ["M1", "Cgs"] : ["Q1", "Cpi"];
  const inputG = type === "nmos" ? "gm_M1" : "(gm_Q1+1/rpi_Q1)";
  const scale = "RL*ro_" + ref + (type === "nmos" ? "" : "*rpi_Q1");
  return {
    name: type + "-follower",
    smallSignal: matchedPair(type, cap),
    numerator: [scale + "*" + inputG, scale + "*" + cap + "_" + ref],
    denominator: [scale + "*(1/RL+1/ro_" + ref + "+" + inputG + ")", scale + "*(CL+" + cap + "_" + ref + ")"]
  };
});

const ctleIdeal = ["nmos", "npn"].map(type => {
  const gm = type === "nmos" ? "gm_M1" : "gm_Q1";
  const effectiveGm = type === "nmos" ? gm : "(gm_Q1+1/rpi_Q1)";
  const scale = type === "nmos" ? "1" : "rpi_Q1";
  return {
    name: type + "-ctle",
    smallSignal: matchedPair(type, "", "off"),
    numerator: ["-2*RL*" + gm + "*" + scale, "-2*RL*" + gm + "*RS*CS*" + scale],
    denominator: [
      scale + "*(2+RS*" + effectiveGm + ")",
      scale + "*(2*RS*CS+RL*CL*(2+RS*" + effectiveGm + "))",
      "2*RL*CL*RS*CS*" + scale
    ],
    poles: ["-1/(RL*CL)", "-(2+RS*" + effectiveGm + ")/(2*RS*CS)"]
  };
});

export const differentialCases: DifferentialCase[] = [
  ...longTail,
  ...feedbackZeros,
  ...followers,
  ...ctleIdeal,
  {
    name: "nmos-unequal-transconductance",
    file: "nmos-long-tail",
    smallSignal: { M1: { ro: "off" }, M2: { ro: "off" } },
    numerator: ["-RL*(gm_M1+gm_M2+4*RT*gm_M1*gm_M2)"],
    denominator: ["2*(1+RT*(gm_M1+gm_M2))", "2*RL*CL*(1+RT*(gm_M1+gm_M2))"]
  },
  {
    name: "nmos-ctle-finite-ro",
    file: "nmos-ctle",
    smallSignal: matchedPair("nmos"),
    numerator: ["-2*gm_M1*RL*ro_M1", "-2*gm_M1*RL*ro_M1*RS*CS"],
    denominator: [
      "2*(RL+ro_M1)+RS*(1+gm_M1*ro_M1)",
      "2*RL*ro_M1*CL+2*RS*CS*(RL+ro_M1)+RS*RL*CL*(1+gm_M1*ro_M1)",
      "2*RS*CS*RL*ro_M1*CL"
    ]
  },
  {
    name: "nmos-inductive-peaking",
    smallSignal: matchedPair("nmos", "", "off"),
    numerator: ["-gm_M1*RL", "-gm_M1*LL"],
    denominator: ["1", "RL*CL", "LL*CL"]
  },
  {
    name: "nmos-common-gate",
    smallSignal: matchedPair("nmos"),
    numerator: ["RL*(1+gm_M1*ro_M1)"],
    denominator: ["RL+ro_M1", "RL*ro_M1*CL"]
  },
  {
    name: "nmos-cascode",
    smallSignal: {
      ...matchedPair("nmos"),
      M3: { gm: "gm_M3", ro: "ro_M3" },
      M4: { gm: "gm_M3", ro: "ro_M3" }
    },
    numerator: ["-gm_M1*ro_M1*(1+gm_M3*ro_M3)*RL"],
    denominator: ["RL+ro_M1+ro_M3+gm_M3*ro_M1*ro_M3", "(ro_M1+ro_M3+gm_M3*ro_M1*ro_M3)*CL*RL"]
  },
  {
    name: "nmos-current-mirror-load",
    smallSignal: {
      ...matchedPair("nmos", "", "off"),
      M3: { gm: "gm_M3", ro: "off" },
      M4: { gm: "gm_M3", ro: "off" }
    },
    outputN: "0",
    numerator: ["2*RL*gm_M1*gm_M3", "RL*gm_M1*CM"],
    denominator: ["2*gm_M3", "2*(CM+gm_M3*RL*CL)", "2*CM*RL*CL"],
    poles: ["-1/(RL*CL)", "-gm_M3/CM"]
  },
  {
    name: "nmos-cross-coupled-load",
    smallSignal: {
      ...matchedPair("nmos", "", "off"),
      M3: { gm: "gm_M3", ro: "off" },
      M4: { gm: "gm_M3", ro: "off" }
    },
    numerator: ["-gm_M1*RL"],
    denominator: ["1-gm_M3*RL", "RL*CL"]
  },
  {
    name: "cmos-inverter-pair",
    smallSignal: {
      ...matchedPair("nmos"),
      M3: { gm: "gm_M3", ro: "ro_M3" },
      M4: { gm: "gm_M3", ro: "ro_M3" }
    },
    numerator: ["-(gm_M1+gm_M3)*ro_M1*ro_M3"],
    denominator: ["ro_M1+ro_M3", "CL*ro_M1*ro_M3"]
  },
  {
    name: "fully-differential-ota-c",
    numerator: ["-2*GT*RL"],
    denominator: ["1", "2*RL*CL"]
  },
  {
    name: "fully-differential-ota-c-current",
    file: "fully-differential-ota-c",
    currentOutput: '["CL1"]',
    numerator: ["0", "-2*GT*RL*CL"],
    denominator: ["1", "2*RL*CL"]
  },
  {
    name: "opamp-subtractor",
    outputN: "0",
    numerator: ["A*RF"],
    denominator: ["RF+RI+A*RI"]
  },
  {
    name: "fully-differential-vcvs-rc",
    numerator: ["A*RB"],
    denominator: ["RB+RL", "2*RL*CL*RB"]
  }
];
