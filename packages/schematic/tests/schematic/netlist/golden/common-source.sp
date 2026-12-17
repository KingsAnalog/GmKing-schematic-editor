* analog-tools structural netlist
.subckt schematic VDD GND
  VIN net0 GND DC 0.7
  R1 VDD net1 10k
  M1 net1 net0 GND GND NMOS w=2u l=0.15u m=8
.ends schematic

.model NMOS NMOS(level=1 vto=0.7 kp=120u gamma=0.5 phi=0.7 lambda=0.02)
