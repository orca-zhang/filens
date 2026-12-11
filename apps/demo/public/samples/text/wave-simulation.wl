(* Wolfram Language / Mathics damped wave simulation script *)

zeta = 0.15;
omega = 2 Pi;

response[t_] := Exp[-zeta omega t] Cos[Sqrt[1 - zeta^2] omega t];

samples = Table[{N[t], N[response[t]]}, {t, 0, 2.5, 0.1}];

energy[t_] := Module[{x = response[t], v = D[response[u], u] /. u -> t},
  1/2 (v^2 + omega^2 x^2)
];

Print["Initial amplitude: ", response[0]];
Print["Sample points generated: ", Length[samples]];
