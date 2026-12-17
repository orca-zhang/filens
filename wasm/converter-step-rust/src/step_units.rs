//! Resolve a uniform length unit from the contexts actually used by shapes.
//! Mixed-unit geometry must be converted per representation; reject it here.
use std::collections::{BTreeMap, BTreeSet};
use truck_stepio::r#in::ruststep::ast::{EntityInstance, Exchange, Name, Parameter, Record};

fn params(record: &Record) -> Option<&[Parameter]> {
    match &record.parameter {
        Parameter::List(p) => Some(p),
        _ => None,
    }
}
fn reference(p: &Parameter) -> Option<u64> {
    match p {
        Parameter::Ref(Name::Entity(id)) => Some(*id),
        _ => None,
    }
}
fn number(p: &Parameter) -> Option<f64> {
    match p {
        Parameter::Real(n) => Some(*n),
        Parameter::Integer(n) => Some(*n as f64),
        Parameter::Typed { parameter, .. } => number(parameter),
        _ => None,
    }
}

#[derive(Clone, Copy)]
enum UnitKind {
    Length,
    PlaneAngle,
}

impl UnitKind {
    fn entity_name(self) -> &'static str {
        match self {
            Self::Length => "LENGTH_UNIT",
            Self::PlaneAngle => "PLANE_ANGLE_UNIT",
        }
    }

    fn si_unit_name(self) -> &'static str {
        match self {
            Self::Length => "METRE",
            Self::PlaneAngle => "RADIAN",
        }
    }

    fn si_base_scale(self) -> f64 {
        match self {
            Self::Length => 1000.0,
            Self::PlaneAngle => 1.0,
        }
    }

    fn measure_entity_names(self) -> &'static [&'static str] {
        match self {
            Self::Length => &["LENGTH_MEASURE_WITH_UNIT", "MEASURE_WITH_UNIT"],
            Self::PlaneAngle => &["PLANE_ANGLE_MEASURE_WITH_UNIT", "MEASURE_WITH_UNIT"],
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Length => "length",
            Self::PlaneAngle => "angle",
        }
    }
}

pub fn millimetres_per_unit(exchange: &Exchange) -> Result<f64, String> {
    resolve_context_unit(exchange, UnitKind::Length, true)?
        .ok_or_else(|| "STEP shape length unit is missing".into())
}

pub fn radians_per_unit(exchange: &Exchange) -> Result<f64, String> {
    Ok(resolve_context_unit(exchange, UnitKind::PlaneAngle, false)?.unwrap_or(1.0))
}

fn resolve_context_unit(
    exchange: &Exchange,
    kind: UnitKind,
    required_per_context: bool,
) -> Result<Option<f64>, String> {
    let mut records: BTreeMap<u64, Vec<&Record>> = BTreeMap::new();
    for entity in exchange.data.iter().flat_map(|d| &d.entities) {
        match entity {
            EntityInstance::Simple { id, record } => {
                records.insert(*id, vec![record]);
            }
            EntityInstance::Complex { id, subsuper } => {
                records.insert(*id, subsuper.0.iter().collect());
            }
        }
    }
    let mut contexts = BTreeSet::new();
    for rows in records.values() {
        for record in rows {
            if matches!(
                record.name.as_str(),
                "SHAPE_REPRESENTATION"
                    | "ADVANCED_BREP_SHAPE_REPRESENTATION"
                    | "MANIFOLD_SURFACE_SHAPE_REPRESENTATION"
                    | "GEOMETRICALLY_BOUNDED_SURFACE_SHAPE_REPRESENTATION"
                    | "FACETED_BREP_SHAPE_REPRESENTATION"
                    | "GEOMETRICALLY_BOUNDED_WIREFRAME_SHAPE_REPRESENTATION"
                    | "EDGE_BASED_WIREFRAME_SHAPE_REPRESENTATION"
            ) {
                if let Some(id) = params(record).and_then(|p| p.last()).and_then(reference) {
                    contexts.insert(id);
                }
            }
        }
    }
    let mut scales = Vec::new();
    for context in contexts {
        let Some(assignment) = records.get(&context).and_then(|rows| {
            rows.iter()
                .find(|r| r.name.as_str() == "GLOBAL_UNIT_ASSIGNED_CONTEXT")
        }) else {
            return Err(format!(
                "STEP shape context #{context} has no unit assignment"
            ));
        };
        let Some(Parameter::List(units)) = params(assignment).and_then(|p| p.first()) else {
            return Err("invalid STEP unit assignment".into());
        };
        let mut found = Vec::new();
        for unit in units {
            let Some(id) = reference(unit) else {
                return Err("invalid STEP unit reference".into());
            };
            if records
                .get(&id)
                .is_some_and(|rows| rows.iter().any(|r| r.name.as_str() == kind.entity_name()))
            {
                found.push(unit_scale(id, kind, &records, &mut BTreeSet::new())?);
            }
        }
        if found.len() > 1 || (required_per_context && found.is_empty()) {
            return Err(format!(
                "STEP context #{context} must have one {} unit",
                kind.label()
            ));
        }
        if let Some(&scale) = found.first() {
            scales.push(scale);
        }
    }
    let Some(&scale) = scales.first() else {
        return Ok(None);
    };
    if scales.iter().any(|s| (s / scale - 1.0).abs() > 1e-10) {
        return Err(format!(
            "mixed STEP {} units require per-representation conversion",
            kind.label()
        ));
    }
    Ok(Some(scale))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;
    use truck_stepio::r#in::ruststep::ast::DataSection;

    fn exchange(definitions: &str) -> Exchange {
        Exchange {
            header: vec![], anchor: vec![], reference: vec![], signature: vec![],
            data: vec![DataSection::from_str(&format!("DATA;
                #1=SHAPE_REPRESENTATION('',(#2),#3);
                #2=AXIS2_PLACEMENT_3D('',#4,$,$); #4=CARTESIAN_POINT('',(0.,0.,0.));
                #3=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#10)) REPRESENTATION_CONTEXT('','3D'));
                {definitions} ENDSEC;")).unwrap()],
        }
    }

    #[test]
    fn metre_centimetre_and_millimetre() {
        for (prefix, scale) in [("$", 1000.), (".CENTI.", 10.), (".MILLI.", 1.)] {
            assert_eq!(
                millimetres_per_unit(&exchange(&format!(
                    "#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT({prefix},.METRE.));"
                )))
                .unwrap(),
                scale
            );
        }
    }

    #[test]
    fn conversion_uses_referenced_base_unit_without_selecting_it_as_context_unit() {
        let source = "#10=(CONVERSION_BASED_UNIT('INCH',#11) LENGTH_UNIT() NAMED_UNIT(*));
            #11=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#12);
            #12=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));";
        assert_eq!(millimetres_per_unit(&exchange(source)).unwrap(), 25.4);
    }

    #[test]
    fn nested_conversion_is_resolved() {
        let source = "#10=(CONVERSION_BASED_UNIT('FOOT',#11) LENGTH_UNIT() NAMED_UNIT(*));
            #11=LENGTH_MEASURE_WITH_UNIT(12.,#12);
            #12=(CONVERSION_BASED_UNIT('INCH',#13) LENGTH_UNIT() NAMED_UNIT(*));
            #13=LENGTH_MEASURE_WITH_UNIT(25.4,#14);
            #14=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));";
        assert!((millimetres_per_unit(&exchange(source)).unwrap() - 304.8).abs() < 1e-10);
    }

    #[test]
    fn mixed_context_units_are_rejected() {
        let source = "#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
            #20=SHAPE_REPRESENTATION('',(#2),#21);
            #21=(GLOBAL_UNIT_ASSIGNED_CONTEXT((#22)) REPRESENTATION_CONTEXT('','3D'));
            #22=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.CENTI.,.METRE.));";
        assert!(
            millimetres_per_unit(&exchange(source))
                .unwrap_err()
                .contains("mixed")
        );
    }

    #[test]
    fn cyclic_unit_definitions_are_rejected() {
        let source = "#10=(CONVERSION_BASED_UNIT('loop',#11) LENGTH_UNIT() NAMED_UNIT(*)); #11=LENGTH_MEASURE_WITH_UNIT(1.,#10);";
        assert!(
            millimetres_per_unit(&exchange(source))
                .unwrap_err()
                .contains("cyclic")
        );
    }

    #[test]
    fn zero_and_negative_factors_are_rejected() {
        for factor in [0., -1.] {
            let source = format!(
                "#10=(CONVERSION_BASED_UNIT('invalid',#11) LENGTH_UNIT() NAMED_UNIT(*)); #11=LENGTH_MEASURE_WITH_UNIT({factor:?},#12); #12=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));"
            );
            assert!(millimetres_per_unit(&exchange(&source)).is_err());
        }
    }

    #[test]
    fn missing_context_unit_is_not_guessed() {
        let source = "#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.)); #20=SHAPE_REPRESENTATION('',(#2),#21); #21=REPRESENTATION_CONTEXT('','3D');";
        assert!(
            millimetres_per_unit(&exchange(source))
                .unwrap_err()
                .contains("no unit assignment")
        );
    }

    #[test]
    fn plane_angle_radian_degree_and_default() {
        let radian = "#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
            #11=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));
            #3=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#11)) REPRESENTATION_CONTEXT('','3D'));";
        let ex_rad = Exchange {
            header: vec![], anchor: vec![], reference: vec![], signature: vec![],
            data: vec![DataSection::from_str(&format!("DATA; #1=SHAPE_REPRESENTATION('',(#2),#3); #2=AXIS2_PLACEMENT_3D('',#4,$,$); #4=CARTESIAN_POINT('',(0.,0.,0.)); {radian} ENDSEC;")).unwrap()],
        };
        assert_eq!(radians_per_unit(&ex_rad).unwrap(), 1.0);

        let degree = "#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
            #11=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));
            #12=PLANE_ANGLE_MEASURE_WITH_UNIT(PLANE_ANGLE_MEASURE(1.7453292519943295E-2),#11);
            #13=(CONVERSION_BASED_UNIT('DEGREE',#12) NAMED_UNIT(*) PLANE_ANGLE_UNIT());
            #3=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#13)) REPRESENTATION_CONTEXT('','3D'));";
        let ex_deg = Exchange {
            header: vec![], anchor: vec![], reference: vec![], signature: vec![],
            data: vec![DataSection::from_str(&format!("DATA; #1=SHAPE_REPRESENTATION('',(#2),#3); #2=AXIS2_PLACEMENT_3D('',#4,$,$); #4=CARTESIAN_POINT('',(0.,0.,0.)); {degree} ENDSEC;")).unwrap()],
        };
        assert!((radians_per_unit(&ex_deg).unwrap() - std::f64::consts::PI / 180.0).abs() < 1e-12);

        // Missing PLANE_ANGLE_UNIT defaults to 1.0 radian.
        assert_eq!(
            radians_per_unit(&exchange("#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));")).unwrap(),
            1.0
        );
    }

    #[test]
    fn mixed_angle_units_are_rejected() {
        let source = "#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
            #11=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));
            #3=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#11)) REPRESENTATION_CONTEXT('','3D'));
            #20=SHAPE_REPRESENTATION('',(#2),#21);
            #21=(GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#23)) REPRESENTATION_CONTEXT('','3D'));
            #22=PLANE_ANGLE_MEASURE_WITH_UNIT(PLANE_ANGLE_MEASURE(1.7453292519943295E-2),#11);
            #23=(CONVERSION_BASED_UNIT('DEGREE',#22) NAMED_UNIT(*) PLANE_ANGLE_UNIT());";
        let ex = Exchange {
            header: vec![], anchor: vec![], reference: vec![], signature: vec![],
            data: vec![DataSection::from_str(&format!("DATA; #1=SHAPE_REPRESENTATION('',(#2),#3); #2=AXIS2_PLACEMENT_3D('',#4,$,$); #4=CARTESIAN_POINT('',(0.,0.,0.)); {source} ENDSEC;")).unwrap()],
        };
        assert!(radians_per_unit(&ex).unwrap_err().contains("mixed"));
    }
}

fn unit_scale(
    id: u64,
    kind: UnitKind,
    records: &BTreeMap<u64, Vec<&Record>>,
    visiting: &mut BTreeSet<u64>,
) -> Result<f64, String> {
    if visiting.len() >= 32 || !visiting.insert(id) {
        return Err("cyclic or too-deep STEP unit definition".into());
    }
    let rows = records
        .get(&id)
        .ok_or_else(|| format!("missing STEP unit #{id}"))?;
    let scale = if let Some(si) = rows.iter().find(|r| r.name.as_str() == "SI_UNIT") {
        let p = params(si).ok_or("invalid SI_UNIT")?;
        if !matches!(p.get(1), Some(Parameter::Enumeration(s)) if s == kind.si_unit_name()) {
            return Err(format!(
                "{} SI_UNIT must be {}",
                kind.label(),
                kind.si_unit_name()
            ));
        }
        let base = kind.si_base_scale();
        match p.first() {
            Some(Parameter::NotProvided) => base,
            Some(Parameter::Enumeration(prefix)) => {
                base * match prefix.as_str() {
                    "EXA" => 1e18,
                    "PETA" => 1e15,
                    "TERA" => 1e12,
                    "GIGA" => 1e9,
                    "MEGA" => 1e6,
                    "KILO" => 1e3,
                    "HECTO" => 1e2,
                    "DECA" => 1e1,
                    "DECI" => 1e-1,
                    "CENTI" => 1e-2,
                    "MILLI" => 1e-3,
                    "MICRO" => 1e-6,
                    "NANO" => 1e-9,
                    "PICO" => 1e-12,
                    "FEMTO" => 1e-15,
                    "ATTO" => 1e-18,
                    _ => return Err(format!("unsupported STEP SI prefix {prefix}")),
                }
            }
            _ => return Err("invalid SI_UNIT prefix".into()),
        }
    } else if let Some(conversion) = rows
        .iter()
        .find(|r| r.name.as_str() == "CONVERSION_BASED_UNIT")
    {
        let measure = params(conversion)
            .and_then(|p| p.get(1))
            .and_then(reference)
            .and_then(|id| records.get(&id))
            .and_then(|rows| {
                rows.iter()
                    .find(|r| kind.measure_entity_names().contains(&r.name.as_str()))
            })
            .and_then(|r| params(r))
            .ok_or_else(|| format!("invalid STEP {} conversion factor", kind.label()))?;
        let factor = measure
            .first()
            .and_then(number)
            .ok_or_else(|| format!("invalid STEP {} measure", kind.label()))?;
        let base = measure
            .get(1)
            .and_then(reference)
            .ok_or("invalid STEP base unit")?;
        factor * unit_scale(base, kind, records, visiting)?
    } else {
        return Err(format!("unsupported STEP {} unit #{id}", kind.label()));
    };
    visiting.remove(&id);
    if !scale.is_finite() || scale <= 0.0 {
        return Err(format!(
            "STEP {} scale must be positive and finite",
            kind.label()
        ));
    }
    Ok(scale)
}
