use match_contract::json::{parse, Json};
use match_contract::schema::{opt, req, EnumDef, Record};
use match_contract::stored::{cuts, damaged, to_text, Reader, Stored};

const TRIP: Stored = Stored {
    name: "trip",
    fields: &[
        req("v", "v", "int"),
        req("title", "title", "string"),
        opt("mode", "mode", "Mode"),
        req("spans", "spans", "[[double;2]]"),
        req("reached", "reached", "{double}"),
        opt("points", "points", "[Point]"),
    ],
    enums: &[EnumDef { name: "Mode", values: &["fast", "slow"], doc: "" }],
    records: &[Record { name: "Point", fields: &[req("lat", "lat", "double"), opt("ele", "ele", "double")], doc: "" }],
    write_only: &[("v", "for a later format")],
    old_names: &[("name", "version 1")],
};
const GOOD: &str = r#"{"v":1,"title":"a","mode":"fast","spans":[[1,2.5]],"reached":{"7":3},"points":[{"lat":1,"ele":null}]}"#;

fn refused(text: &str) -> String { TRIP.check(&parse(text).unwrap()).unwrap_err() }

#[test]
fn the_writer_is_held_to_the_declaration() {
    TRIP.check(&parse(GOOD).unwrap()).unwrap();
    TRIP.check(&parse(r#"{"v":1,"title":"","spans":[],"reached":{}}"#).unwrap()).unwrap();
    for (from, to, says) in [
        (r#""title":"a","#, "", "trip.title is missing"),
        (r#""title""#, r#""tittle""#, "trip.tittle is not declared"),
        (r#""v":1"#, r#""v":1.5"#, "trip.v"),
        (r#""v":1"#, r#""v":1,"v":2"#, "written twice"),
        (r#""fast""#, r#""warp""#, "trip.mode"),
        ("[1,2.5]", "[1]", "trip.spans[0]"),
        ("[1,2.5]", "[1,\"2\"]", "trip.spans[0][1]"),
        (r#"{"7":3}"#, r#"{"7":true}"#, "trip.reached.7"),
        (r#"{"7":3}"#, "[]", "trip.reached"),
        (r#""lat":1"#, r#""lat":null"#, "trip.points[0].lat is missing"),
        (r#""lat":1"#, r#""lat":1e999"#, "trip.points[0].lat"),
    ] {
        assert!(GOOD.contains(from));
        let e = refused(&GOOD.replacen(from, to, 1));
        assert!(e.contains(says), "{to}: {e}");
    }
}

#[test]
fn the_reader_is_held_to_it_too() {
    let v = parse(GOOD).unwrap();
    let read = |keys: &[&'static str]| {
        let r = Reader::new(&v);
        for k in keys { r.get(k); }
        TRIP.check_reader(&r)
    };
    let all = ["title", "mode", "spans", "reached", "points"];
    read(&all).unwrap();
    read(&[&all[..], &["name"]].concat()).unwrap();
    assert!(read(&all[1..]).unwrap_err().contains("trip.title is written and never read"));
    assert!(read(&[&all[..], &["tittle"]].concat()).unwrap_err().contains("nothing writes it"));
    assert!(read(&[&all[..], &["v"]].concat()).unwrap_err().contains("write-only"));
}

#[test]
fn a_reader_never_takes_one_type_for_another() {
    let v = parse(r#"{"n":"1","inf":1e999,"s":2,"empty":"","b":1,"l":{},"o":[]}"#).unwrap();
    let r = Reader::new(&v);
    assert_eq!((r.num("n"), r.num("inf"), r.text("s"), r.text("empty"), r.flag("b")), (None, None, None, None, None));
    assert!(r.list("l").is_empty() && r.entries("o").is_empty());
}

#[test]
fn damage_reaches_every_value_and_survives_the_text() {
    let v = parse(GOOD).unwrap();
    let all = damaged(&v);
    for what in [".title is missing", ".v is \"x\"", ".spans[0][1] is 1e999", ".points[0].lat is null", ".reached.7 is []"] {
        assert!(all.iter().any(|(w, _)| w == what), "no {what}");
    }
    for (what, x) in &all {
        assert_ne!(x, &v, "{what} changed nothing");
        assert_eq!(&parse(&to_text(x)).unwrap(), x, "{what}");
    }
    assert_eq!(to_text(&v), GOOD);
    assert!(matches!(parse(&to_text(&Json::Num(f64::INFINITY))), Ok(Json::Num(n)) if n == f64::INFINITY));
    assert_eq!(cuts("aé").collect::<Vec<_>>(), ["", "a"]);
}
