//! The query language: `where`, `order`, `offset`, `limit`, `select`, `id`.
//! The same code serves stored collections (`query`) and caller-supplied rows (`eval`).

use crate::json::{number_cmp, Map, Value};
use std::cmp::Ordering;

enum Op {
    Eq(Value),
    Ne(Value),
    Gt(Value),
    Gte(Value),
    Lt(Value),
    Lte(Value),
    In(Vec<Value>),
    /// The operand as written, and lowercased when it is a string.
    Contains(Value, Option<String>),
    Exists(bool),
}

/// A parsed, validated `q`.
pub struct Query {
    /// `q.id`: answer with that one record.
    pub id: Option<String>,
    conds: Vec<(String, Vec<Op>)>,
    order: Vec<(String, bool)>,
    offset: usize,
    limit: Option<usize>,
    select: Option<Vec<String>>,
}

/// A field by name; a dotted path walks nested objects. A key that literally contains the
/// dots wins over the walk.
pub fn lookup<'a>(row: &'a Map, path: &str) -> Option<&'a Value> {
    if let Some(value) = row.get(path) {
        return Some(value);
    }
    let mut parts = path.split('.');
    let mut current = row.get(parts.next()?)?;
    for part in parts {
        current = current.as_object()?.get(part)?;
    }
    Some(current)
}

fn count(q: &Map, key: &str) -> Result<Option<usize>, String> {
    match q.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => match v.as_i64() {
            Some(n) if n >= 0 => Ok(Some(usize::try_from(n).unwrap_or(usize::MAX))),
            _ => Err(format!("q.{key} must be a non-negative integer")),
        },
    }
}

fn strings(value: &Value, what: &str) -> Result<Vec<String>, String> {
    let items = value
        .as_array()
        .ok_or_else(|| format!("{what} must be an array of strings"))?;
    items
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_string)
                .ok_or_else(|| format!("{what} must be an array of strings"))
        })
        .collect()
}

impl Query {
    /// Parses `q`. Absent or null = every row, whole records, ordered by id.
    pub fn parse(q: Option<&Value>) -> Result<Query, String> {
        let mut query = Query {
            id: None,
            conds: Vec::new(),
            order: Vec::new(),
            offset: 0,
            limit: None,
            select: None,
        };
        let q = match q {
            None | Some(Value::Null) => return Ok(query),
            Some(Value::Object(map)) => map,
            Some(_) => return Err("q must be an object".to_string()),
        };
        for key in q.keys() {
            if !matches!(
                key,
                "id" | "where" | "order" | "offset" | "limit" | "select"
            ) {
                return Err(format!("unknown query key {key}"));
            }
        }
        match q.get("id") {
            None | Some(Value::Null) => {}
            Some(Value::Str(id)) => query.id = Some(id.clone()),
            Some(_) => return Err("q.id must be a string".to_string()),
        }
        match q.get("where") {
            None | Some(Value::Null) => {}
            Some(Value::Object(conds)) => {
                for (field, cond) in conds.iter() {
                    query
                        .conds
                        .push((field.to_string(), parse_ops(field, cond)?));
                }
            }
            Some(_) => return Err("q.where must be an object".to_string()),
        }
        match q.get("order") {
            None | Some(Value::Null) => {}
            Some(Value::Str(key)) => query.order.push(parse_order(key)?),
            Some(list @ Value::Array(_)) => {
                for key in strings(list, "q.order")? {
                    query.order.push(parse_order(&key)?);
                }
            }
            Some(_) => return Err("q.order must be a string or an array of strings".to_string()),
        }
        query.offset = count(q, "offset")?.unwrap_or(0);
        query.limit = count(q, "limit")?;
        match q.get("select") {
            None | Some(Value::Null) => {}
            Some(list) => query.select = Some(strings(list, "q.select")?),
        }
        Ok(query)
    }

    /// Whether a row satisfies every `where` entry.
    pub fn matches(&self, row: &Map) -> bool {
        self.conds.iter().all(|(field, ops)| {
            let value = lookup(row, field);
            ops.iter().all(|op| holds(op, value))
        })
    }

    /// Filters, orders, pages and projects rows (each must be an object; others are dropped).
    pub fn rows(&self, rows: Vec<Value>) -> Vec<Value> {
        let mut kept: Vec<Value> = rows
            .into_iter()
            .filter(|row| row.as_object().is_some_and(|map| self.matches(map)))
            .collect();
        kept.sort_by(|a, b| self.compare(a, b));
        kept.into_iter()
            .skip(self.offset)
            .take(self.limit.unwrap_or(usize::MAX))
            .map(|row| self.project(row))
            .collect()
    }

    // A managed collection already owns the documents. Sort references and
    // clone only the fields on the requested page.
    pub(crate) fn cached_rows<'a>(&self, rows: impl Iterator<Item = &'a Value>) -> Vec<Value> {
        let mut kept: Vec<_> = rows
            .filter(|row| row.as_object().is_some_and(|map| self.matches(map)))
            .collect();
        kept.sort_unstable_by(|a, b| self.compare(a, b));
        kept.into_iter()
            .skip(self.offset)
            .take(self.limit.unwrap_or(usize::MAX))
            .map(|row| self.project_ref(row))
            .collect()
    }

    fn compare(&self, a: &Value, b: &Value) -> Ordering {
        let (Some(a), Some(b)) = (a.as_object(), b.as_object()) else {
            return Ordering::Equal;
        };
        for (field, descending) in &self.order {
            let order = order_cmp(lookup(a, field), lookup(b, field), *descending);
            if order != Ordering::Equal {
                return order;
            }
        }
        order_cmp(a.get("id"), b.get("id"), false)
    }

    /// Applies `select` to one record.
    pub fn project(&self, row: Value) -> Value {
        if self.select.is_none() { return row; }
        self.project_ref(&row)
    }

    fn project_ref(&self, row: &Value) -> Value {
        let (Some(paths), Some(map)) = (&self.select, row.as_object()) else {
            return row.clone();
        };
        let mut out = Map::new();
        if let Some(id) = map.get("id") {
            out.insert("id", id.clone());
        }
        for path in paths {
            if path == "id" {
                continue;
            }
            if let Some(value) = map.get(path) {
                out.insert(path.as_str(), value.clone());
            } else if let Some(value) = lookup(map, path) {
                insert_nested(&mut out, path, value.clone());
            }
        }
        Value::Object(out)
    }
}

fn insert_nested(out: &mut Map, path: &str, value: Value) {
    let parts: Vec<&str> = path.split('.').collect();
    let Some((last, parents)) = parts.split_last() else {
        return;
    };
    let mut current = out;
    for part in parents {
        if !matches!(current.get(part), Some(Value::Object(_))) {
            current.insert(*part, Map::new());
        }
        current = match current.get_mut(part) {
            Some(Value::Object(map)) => map,
            _ => return,
        };
    }
    current.insert(*last, value);
}

fn parse_order(key: &str) -> Result<(String, bool), String> {
    let (field, descending) = match key.strip_prefix('-') {
        Some(rest) => (rest, true),
        None => (key, false),
    };
    if field.is_empty() {
        return Err("q.order has an empty field name".to_string());
    }
    Ok((field.to_string(), descending))
}

fn parse_ops(field: &str, cond: &Value) -> Result<Vec<Op>, String> {
    let Value::Object(ops) = cond else {
        return Ok(vec![Op::Eq(cond.clone())]);
    };
    if ops.is_empty() {
        return Err(format!(
            "where.{field}: empty operator object (use {{\"eq\":{{}}}} to compare with an object)"
        ));
    }
    let mut out = Vec::new();
    for (name, operand) in ops.iter() {
        let comparable = || {
            if operand.is_number() || operand.as_str().is_some() {
                Ok(operand.clone())
            } else {
                Err(format!("where.{field}.{name} needs a number or a string"))
            }
        };
        out.push(match name {
            "eq" => Op::Eq(operand.clone()),
            "ne" => Op::Ne(operand.clone()),
            "gt" => Op::Gt(comparable()?),
            "gte" => Op::Gte(comparable()?),
            "lt" => Op::Lt(comparable()?),
            "lte" => Op::Lte(comparable()?),
            "in" => match operand {
                Value::Array(items) => Op::In(items.clone()),
                _ => return Err(format!("where.{field}.in needs an array")),
            },
            "contains" => Op::Contains(operand.clone(), operand.as_str().map(str::to_lowercase)),
            "exists" => match operand {
                Value::Bool(b) => Op::Exists(*b),
                _ => return Err(format!("where.{field}.exists needs true or false")),
            },
            other => return Err(format!("where.{field}: unknown operator {other}")),
        });
    }
    Ok(out)
}

/// Number vs number or string vs string; anything else does not compare.
fn ranked(value: Option<&Value>, operand: &Value) -> Option<Ordering> {
    let value = value?;
    match (value, operand) {
        (Value::Str(a), Value::Str(b)) => Some(a.as_str().cmp(b.as_str())),
        _ => number_cmp(value, operand),
    }
}

fn holds(op: &Op, value: Option<&Value>) -> bool {
    // For equality a missing field is the same as null.
    let present = value.unwrap_or(&Value::Null);
    match op {
        Op::Eq(operand) => present == operand,
        Op::Ne(operand) => present != operand,
        Op::Gt(operand) => ranked(value, operand) == Some(Ordering::Greater),
        Op::Gte(operand) => matches!(
            ranked(value, operand),
            Some(Ordering::Greater | Ordering::Equal)
        ),
        Op::Lt(operand) => ranked(value, operand) == Some(Ordering::Less),
        Op::Lte(operand) => matches!(
            ranked(value, operand),
            Some(Ordering::Less | Ordering::Equal)
        ),
        Op::In(items) => items.iter().any(|item| present == item),
        Op::Contains(operand, lowered) => match (present, lowered) {
            (Value::Str(text), Some(needle)) => text.to_lowercase().contains(needle.as_str()),
            (Value::Array(items), _) => items.iter().any(|item| item == operand),
            _ => false,
        },
        Op::Exists(wanted) => present.is_null() != *wanted,
    }
}

fn type_rank(value: &Value) -> u8 {
    match value {
        Value::Int(_) | Value::Float(_) => 0,
        Value::Str(_) => 1,
        Value::Bool(_) => 2,
        _ => 3,
    }
}

/// Missing and null sort last whichever the direction.
fn order_cmp(a: Option<&Value>, b: Option<&Value>, descending: bool) -> Ordering {
    let a = a.filter(|v| !v.is_null());
    let b = b.filter(|v| !v.is_null());
    let (a, b) = match (a, b) {
        (None, None) => return Ordering::Equal,
        (None, Some(_)) => return Ordering::Greater,
        (Some(_), None) => return Ordering::Less,
        (Some(a), Some(b)) => (a, b),
    };
    let order = match (a, b) {
        (Value::Str(x), Value::Str(y)) => x.as_str().cmp(y.as_str()),
        (Value::Bool(x), Value::Bool(y)) => x.cmp(y),
        _ => number_cmp(a, b).unwrap_or_else(|| type_rank(a).cmp(&type_rank(b))),
    };
    if descending {
        order.reverse()
    } else {
        order
    }
}

/// The `eval` operation: the body of a `query` response, over rows the caller supplies.
pub fn eval(req: &Value) -> Result<Map, String> {
    let rows = match req.get("rows") {
        Some(Value::Array(rows)) => rows,
        _ => return Err("rows must be an array".to_string()),
    };
    if let Some(at) = rows.iter().position(|row| row.as_object().is_none()) {
        return Err(format!("rows[{at}] is not an object"));
    }
    let query = Query::parse(req.get("q"))?;
    let mut out = Map::new();
    if let Some(id) = &query.id {
        let wanted = Value::Str(id.clone());
        let doc = rows.iter().find(|row| row.get("id") == Some(&wanted));
        out.insert(
            "doc",
            doc.map_or(Value::Null, |doc| query.project(doc.clone())),
        );
    } else {
        out.insert("rows", query.rows(rows.clone()));
    }
    Ok(out)
}
