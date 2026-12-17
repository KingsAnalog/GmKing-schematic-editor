# 小信号符号验收电路

另有 [差分放大器验收电路](differential/README.md)，覆盖长尾对、差分 CTLE、有源负载和全差分滤波。

这里的 18 份 `.sch.json` 可直接导入 Schematic Editor。导入后按 **F** 适合视图，打开 **分析**，以 `V(V1)` 为激励，以 `OUT` 和 `0` 之间的电压为观察量，点击 **计算 H(s)**。无源器件参数保留为符号。

含晶体管的样例需在分析面板的 **小信号模型** 中勾选表内指定的电容，并将其数值留空。沿用默认开启的 \(g_m\)、\(r_o\) 和 BJT 的 \(r_\pi\)。其余寄生参数保持关闭。VDD 在小信号模型中为交流地。

## 晶体管放大器

| 拓扑 | NMOS / PMOS | NPN / PNP | 启用的寄生电容 |
| --- | --- | --- | --- |
| 共源极 / 共射极 | [NMOS](nmos-common-source.sch.json) · [PMOS](pmos-common-source.sch.json) | [NPN](npn-common-emitter.sch.json) · [PNP](pnp-common-emitter.sch.json) | MOS 的 \(C_{gd}\) / BJT 的 \(C_\mu\) |
| 共栅极 / 共基极 | [NMOS](nmos-common-gate.sch.json) · [PMOS](pmos-common-gate.sch.json) | [NPN](npn-common-base.sch.json) · [PNP](pnp-common-base.sch.json) | MOS 的 \(C_{gd}\) / BJT 的 \(C_\mu\) |
| 源极跟随器 / 射极跟随器 | [NMOS](nmos-source-follower.sch.json) · [PMOS](pmos-source-follower.sch.json) | [NPN](npn-emitter-follower.sch.json) · [PNP](pnp-emitter-follower.sch.json) | MOS 的 \(C_{gs}\) / BJT 的 \(C_\pi\) |

令 \(G_L=1/R_1\)、\(g_o=1/r_o\)。共源／共射与共栅／共基中的 \(C_f\) 是启用的 \(C_{gd}\) 或 \(C_\mu\)。跟随器中的 \(C_i\) 是启用的 \(C_{gs}\) 或 \(C_\pi\)，\(g_f=g_m\)（MOS）或 \(g_m+1/r_\pi\)（BJT）。

| 拓扑 | \(H(s)\) | \(H(0)\) | 零点 | 极点 |
| --- | --- | --- | --- | --- |
| 共源 / 共射 | \((sC_f-g_m)/(G_L+g_o+s(C_1+C_f))\) | \(-g_m/(G_L+g_o)\) | \(g_m/C_f\) | \(-(G_L+g_o)/(C_1+C_f)\) |
| 共栅 / 共基 | \((g_m+g_o)/(G_L+g_o+s(C_1+C_f))\) | \((g_m+g_o)/(G_L+g_o)\) | 无有限零点 | \(-(G_L+g_o)/(C_1+C_f)\) |
| 源极 / 射极跟随器 | \((g_f+sC_i)/(G_L+g_o+g_f+s(C_1+C_i))\) | \(g_f/(G_L+g_o+g_f)\) | \(-g_f/C_i\) | \(-(G_L+g_o+g_f)/(C_1+C_i)\) |

参考 [密歇根大学的 MOS 小信号模型](https://eecs311.eecs.umich.edu/exam3/index_review.html) 和 [MIT 的 BJT 混合 π 模型](https://ocw.mit.edu/courses/6-101-introductory-analog-electronics-laboratory-spring-2007/1bc47ee7271866912a6eb9d2d1596ff5_hybrid_pi.pdf)。

## 滤波器

令 \(D_{\mathrm{RLC}}(s)=1+sR_1C_1+s^2L_1C_1\)。下表的分母给出极点方程，分子的根给出有限零点。

| 样例 | 分子 | 分母 | \(H(0)\) | 有限零点 |
| --- | --- | --- | --- | --- |
| [RC 低通](rc-low-pass.sch.json) | \(1\) | \(1+sR_1C_1\) | \(1\) | 无 |
| [RC 高通](rc-high-pass.sch.json) | \(sR_1C_1\) | \(1+sR_1C_1\) | \(0\) | \(0\) |
| [RLC 低通](rlc-low-pass.sch.json) | \(1\) | \(D_{\mathrm{RLC}}(s)\) | \(1\) | 无 |
| [RLC 带通](rlc-band-pass.sch.json) | \(sR_1C_1\) | \(D_{\mathrm{RLC}}(s)\) | \(0\) | \(0\) |
| [RLC 陷波](rlc-notch.sch.json) | \(1+s^2L_1C_1\) | \(D_{\mathrm{RLC}}(s)\) | \(1\) | \(\pm j/\sqrt{L_1C_1}\) |
| [Sallen–Key 低通](sallen-key-low-pass.sch.json) | \(1\) | \(1+s(R_1+R_2)C_2+s^2R_1R_2C_1C_2\) | \(1\) | 无 |

Sallen–Key 使用增益为 1 的理想电压控制电压源。\(C_1\) 接在电阻中点与输出之间，\(C_2\) 接在缓冲器输入与地之间。[TI 的 Sallen–Key 分析](https://www.ti.com/lit/an/sloa024b/sloa024b.pdf#page=5)

## 验收方式

在源码仓库根目录运行 `npm exec -- vitest run packages/schematic/tests/schematic/analysis/symbolicEngineering.test.ts`。测试通过实际导入入口读取样例，使用符号交叉相乘验证 \(H(s)\)、结果面板主公式及 \(H(0)\)，校验约分后的分子和分母阶数，并检查一阶根、二阶公式及其系数定义。手工验收时可检查器件下标、陷波零点和二阶系数是否容易辨认。
