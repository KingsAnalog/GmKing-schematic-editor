* analog-tools structural netlist
.subckt schematic VDD GND
  VIP net0 GND DC 0.71
  VIN net1 GND DC 0.69
  R1 VDD net2 10k
  R2 VDD net3 10k
  M1 net2 net0 net4 GND NMOS w=2u l=0.15u m=8
  M2 net3 net1 net4 GND NMOS w=2u l=0.15u m=8
  I1 net4 GND DC 100u
.ends schematic

.model NMOS NMOS(level=1 vto=0.7 kp=120u gamma=0.5 phi=0.7 lambda=0.02)
