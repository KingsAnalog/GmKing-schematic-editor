# 差分放大器符号验收

导入任一 `.sch.json`，在 **分析** 中选择 `V(V1)` 为激励，观察量选电压，输出依次选择 `OUTP`、`OUTN`。标注为单端输出的电路改选 `OUTP`、`0`。输入和输出的正负端顺序都影响符号。图中同名网络标签表示电气连接，`VDD` 为小信号交流地。

匹配器件在 **小信号模型** 中填入相同参数符号。例如 M1 和 M2 的 \(g_m\) 都填 `gm_M1`，\(r_o\) 都填 `ro_M1`。NPN 或 PNP 用 `gm_Q1`、`ro_Q1`、`rpi_Q1`。双管跟随器和前馈测试使用同样的方法匹配寄生电容。说明中取 \(G_L=1/R_L\)、\(g_o=1/r_o\)，\(G=g_m\)（MOS）或 \(g_m+1/r_\pi\)（BJT）。[差模半电路推导，MIT](https://ocw.mit.edu/courses/6-012-microelectronic-devices-and-circuits-fall-2009/9932f87a7b5ec3d088d0e0836a05c622_MIT6_012F09_lec19.pdf#page=24)

## 长尾对与跟随器

| 电路 | 模型设置与验收式 |
| --- | --- |
| [NMOS 共源](nmos-long-tail.sch.json)、[PMOS 共源](pmos-long-tail.sch.json)、[NPN 共射](npn-long-tail.sch.json)、[PNP 共射](pnp-long-tail.sch.json) | 双管匹配，保留 \(r_o\)。\(H=-g_m/(G_L+g_o+sC_L)\)。有限尾电阻 \(R_T\) 从差模结果中消失。 |
| 长尾对前馈零点 | 在 NMOS 长尾对上匹配开启 \(C_{gd}\)，在 NPN 长尾对上匹配开启 \(C_\mu\)。\(H=(sC_f-g_m)/(G_L+g_o+s(C_L+C_f))\)，零点 \(s=g_m/C_f\)。 |
| 跨导失配 | 在 NMOS 长尾对上关闭两管 \(r_o\)，各自的 \(g_m\) 留空。分母为 \(2[1+R_T(g_{m1}+g_{m2})](1+sR_LC_L)\)，分子为 \(-R_L(g_{m1}+g_{m2}+4R_Tg_{m1}g_{m2})\)。此时 \(R_T\) 保留在增益中。 |
| [NMOS 共栅](nmos-common-gate.sch.json) | 双管匹配，保留 \(r_o\)。\(H=(g_m+g_o)/(G_L+g_o+sC_L)\)。 |
| [NMOS 源极跟随](nmos-follower.sch.json)、[NPN 射极跟随](npn-follower.sch.json) | 双管匹配，保留 \(r_o\)，并启用 \(C_i=C_{gs}\) 或 \(C_\pi\)。\(H=(G+sC_i)/(G_L+g_o+G+s(C_L+C_i))\)。 |

## CTLE 与电感峰化

令 \(Z_s=R_S/[2(1+sR_SC_S)]\) 为差模半电路的源端或射端退化阻抗，\(Y_L=1/R_L+sC_L\)。

| 电路 | 模型设置与验收式 |
| --- | --- |
| [NMOS CTLE](nmos-ctle.sch.json)、[NPN CTLE](npn-ctle.sch.json) | 双管匹配，关闭 \(r_o\)。\(H=-g_m/[Y_L(1+GZ_s)]\)。零点为 \(-1/(R_SC_S)\)，极点为 \(-1/(R_LC_L)\) 和 \(-(2+GR_S)/(2R_SC_S)\)。 |
| NMOS CTLE 保留 \(r_o\) | 在同一张图上启用并匹配 \(r_o\)。\(H=-g_m/[Y_L+g_o+(g_m+g_o)Z_sY_L]\)。零点仍为 \(-1/(R_SC_S)\)，极点由二阶分母确定。 |
| [电感峰化差分对](nmos-inductive-peaking.sch.json) | 匹配 \(g_m\)，关闭 \(r_o\)。\(H=-g_m(R_L+sL_L)/(1+sR_LC_L+s^2L_LC_L)\)。 |

## 有源负载与理想放大器

| 电路 | 模型设置与验收式 |
| --- | --- |
| [共源共栅差分对](nmos-cascode.sch.json) | M1/M2 和 M3/M4 分组匹配，保留 \(r_o\)。令 \(R_O=r_{o1}+r_{o3}+g_{m3}r_{o1}r_{o3}\)，\(H=-g_{m1}r_{o1}(1+g_{m3}r_{o3})/[R_L+R_O(1+sR_LC_L)]\cdot R_L\)。 |
| [PMOS 电流镜负载](nmos-current-mirror-load.sch.json) | 单端输出。成对匹配 M1/M2 和 M3/M4，关闭全部 \(r_o\)。\(H=g_{m1}R_L(2g_{m3}+sC_M)/[2(g_{m3}+sC_M)(1+sR_LC_L)]\)。 |
| [交叉耦合有源负载](nmos-cross-coupled-load.sch.json) | 成对匹配 M1/M2 和 M3/M4，关闭全部 \(r_o\)。\(H=-g_{m1}/(G_L-g_{m3}+sC_L)\)。保留负电导项的符号。 |
| [CMOS 反相器式差分对](cmos-inverter-pair.sch.json) | NMOS 与 PMOS 各自匹配，保留 \(r_o\)。\(H=-(g_{m1}+g_{m3})/(1/r_{o1}+1/r_{o3}+sC_L)\)。 |
| [全差分 OTA-C](fully-differential-ota-c.sch.json) | \(H_V=-2G_TR_L/(1+2sR_LC_L)\)。如果观察量选择 `I(CL1, p→n)`，则 \(H_I=sC_LH_V\)，单位 A/V。 |
| [有限增益运放减法器](opamp-subtractor.sch.json) | 单端输出。\(H=AR_F/[R_F+(1+A)R_I]\)。 |
| [全差分 VCVS-RC](fully-differential-vcvs-rc.sch.json) | \(H=AR_B/[R_B+R_L+2sR_LC_LR_B]\)。输出偏置电阻 \(R_B\) 保留在结果中。 |

自动验收从导入文件计算等价式，逐项交叉相乘核对 \(H(s)\)、面板主公式和 DC 增益，核对约分阶数，并验证显式根或二阶公式的系数。运行 `npm exec -- vitest run packages/schematic/tests/schematic/analysis/symbolicEngineering.test.ts`。
