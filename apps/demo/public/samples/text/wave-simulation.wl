(* Wolfram Language / Mathics damped wave simulation *)

zeta = 0.15;
omega = 2 Pi;

response[t_] := Exp[-zeta * omega * t] * Cos[Sqrt[1 - zeta^2] * omega * t];
envelope[t_] := Exp[-zeta * omega * t];

Plot[{response[t], envelope[t], -envelope[t]}, {t, 0, 3},
  PlotLabel -> "Damped Harmonic Oscillator Response",
  Filling -> Axis]

ParametricPlot[{Exp[-0.18 * t] * Cos[2 * Pi * t], Exp[-0.18 * t] * Sin[2 * Pi * t]}, {t, 0, 4},
  PlotLabel -> "Phase-Space Spiral Trajectory"]

Plot3D[Sin[x] * Cos[y] * Exp[-0.15 * (x^2 + y^2)], {x, -3, 3}, {y, -3, 3},
  PlotLabel -> "2D Damped Standing Wave Surface"]

Print["Damping ratio zeta = ", zeta, ", omega = 2 Pi"];
