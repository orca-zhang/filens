import { FormulaError } from './formula-array';

type TemperatureZeros = readonly [celsius: number, kelvin: number];
type UnitDefinition = readonly [aliases: string, factor: number, prefixed?: boolean, zeros?: TemperatureZeros];
type Unit = { group: UnitDefinition[]; factor: number; prefixed?: boolean; zeros?: TemperatureZeros; power: number };

const information: UnitDefinition[] = [['bit', 1, true], ['byte', 8, true]];
// Factors are expressed in the base unit for each group. Excel keeps legacy values for some units.
const groups: UnitDefinition[][] = [
  [ // Mass in grams
    ['g', 1, true], ['sg', 14593.902937206363], ['lbm', 453.59237], ['u', 1.660538782e-24, true],
    ['ozm', 28.349523125], ['grain', 0.06479891], ['cwt shweight', 45359.237], ['uk_cwt lcwt hweight', 50802.34544],
    ['stone', 6350.29318], ['ton', 907184.74], ['uk_ton LTON brton', 1016046.9088]
  ],
  [ // Distance in meters
    ['m', 1, true], ['mi', 1609.344], ['Nmi', 1852], ['in', 0.0254], ['ft', 0.3048], ['yd', 0.9144],
    ['ang', 1e-10, true], ['ell', 1.143], ['ly', 9460730472580800, true], ['parsec pc', 30856775812815531, true],
    ['Picapt Pica', 0.0254 / 72], ['pica', 0.0254 / 6], ['survey_mi', 1609.3472186944373]
  ],
  [ // Time in seconds
    ['s sec', 1, true], ['mn min', 60], ['hr', 3600], ['d day', 86400], ['yr', 31557600]
  ],
  [ // Pressure in pascals
    ['Pa p', 1, true], ['atm at', 101325, true], ['mmHg', 133.322, true],
    ['psi', 6894.757293168362], ['Torr', 101325 / 760]
  ],
  [ // Force in newtons
    ['N', 1, true], ['dyn dy', 1e-5, true], ['lbf', 4.4482216152605005]
  ],
  [ // Energy in joules
    ['J', 1, true], ['e', 1e-7, true], ['c', 4.184, true], ['cal', 4.1868, true], ['eV ev', 1.602176487e-19, true],
    ['HPh hh', 2684519.537696173], ['Wh wh', 3600, true], ['flb', 1.3558179483314003], ['BTU btu', 1055.05585262]
  ],
  [ // Power in watts
    ['W w', 1, true], ['HP h', 745.69987158227025], ['PS', 735.49875]
  ],
  [ // Magnetism in teslas
    ['T', 1, true], ['ga', 1e-4, true]
  ],
  [ // Temperature in kelvin, with readings at 0 °C and 0 K for relative scales
    ['K kel', 1, true], ['Rank', 5 / 9], ['C cel', 1, false, [0, -273.15]],
    ['F fah', 5 / 9, false, [32, -459.67]], ['Reau', 1.25, false, [0, -218.52]]
  ],
  [ // Volume in liters
    ['l L lt', 1, true], ['tsp', 0.00492892159375], ['tspm', 0.005], ['tbs', 0.01478676478125],
    ['oz', 0.0295735295625], ['cup', 0.2365882365], ['pt us_pt', 0.473176473], ['uk_pt', 0.56826125, true],
    ['qt', 0.946352946], ['uk_qt', 1.1365225], ['gal', 3.785411784], ['uk_gal', 4.54609],
    ['ang3', 1e-27, true], ['barrel', 158.987294928], ['bushel', 35.23907016688],
    ['ft3', 28.316846592], ['in3', 0.016387064], ['ly3', 8.467866646237152e50], ['m3', 1000, true],
    ['mi3', 4168181825440.5794], ['yd3', 764.554857984], ['Nmi3', 6352182208000],
    ['Picapt3 Pica3', 4.39039566186557e-8], ['GRT regton', 2831.6846592], ['MTON', 1132.67386368]
  ],
  [ // Area in square meters
    ['uk_acre', 4046.8564224], ['us_acre', 4046.872609874252], ['ang2', 1e-20, true], ['ar', 100, true],
    ['ft2', 0.09290304], ['ha', 10000], ['in2', 0.00064516], ['ly2', 8.950542107481889e31], ['m2', 1, true],
    ['Morgen', 2500], ['mi2', 2589988.110336], ['Nmi2', 3429904],
    ['Picapt2 Pica2', 1.2445216049382715e-7], ['yd2', 0.83612736]
  ],
  information,
  [ // Speed in meters per hour
    ['m/h m/hr', 1, true], ['m/s m/sec', 3600, true], ['admkn', 1853.184], ['kn', 1852], ['mph', 1609.344, true]
  ]
];
const units = new Map<string, Unit>();
for (const group of groups) for (const [aliases, factor, prefixed, zeros] of group) {
  for (const name of aliases.split(' ')) units.set(name, {
    group, factor, prefixed, zeros, power: /[23]$/.test(name) ? Number(name.at(-1)) : 1
  });
}

const metric = new Map([
  ['Y', 24], ['Z', 21], ['E', 18], ['P', 15], ['T', 12], ['G', 9], ['M', 6], ['k', 3], ['h', 2], ['da', 1], ['e', 1],
  ['d', -1], ['c', -2], ['m', -3], ['u', -6], ['n', -9], ['p', -12], ['f', -15], ['a', -18], ['z', -21], ['y', -24]
]);

function readUnit(code: string, group?: UnitDefinition[]): [Unit, number] | undefined {
  const name = code.replace(/\^([23])$/, '$1');
  for (const length of [0, 2, 1]) {
    const unit = units.get(name.slice(length));
    if (!unit || (group && unit.group !== group)) continue;
    if (!length) return [unit, 1];
    if (!unit.prefixed) continue;
    const exponent = metric.get(name.slice(0, length));
    if (exponent !== undefined) return [unit, 10 ** (exponent * unit.power)];
    if (length === 2 && unit.group === information && name[1] === 'i') {
      const binary = 'kMGTPEZY'.indexOf(name[0]);
      if (binary >= 0) return [unit, 2 ** (10 * (binary + 1))];
    }
  }
}

export function convertUnit(value: number, fromCode: string, toCode: string): number {
  let source = readUnit(fromCode), destination = readUnit(toCode);
  if (source && destination && source[0].group !== destination[0].group) {
    // The other unit disambiguates spellings such as pc (parsec or picocalorie).
    const matchingSource = readUnit(fromCode, destination[0].group);
    if (matchingSource) source = matchingSource;
    else destination = readUnit(toCode, source[0].group);
  }
  if (!source || !destination) throw new FormulaError('#N/A');
  const [from, fromPrefix] = source, [to, toPrefix] = destination;
  const scale = (from.factor * fromPrefix) / (to.factor * toPrefix);
  // Relative scales share 0 °C. Conversions involving an absolute scale use 0 K.
  if (from.zeros && to.zeros) return (value - from.zeros[0]) * scale + to.zeros[0];
  const zero = from.zeros?.[1] ?? -(to.zeros?.[1] ?? 0) / scale;
  return (value - zero) * scale;
}
