use super::{tool, Point};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub(super) const PADS: [&str; 8] = ["S1", "S2", "S3", "S4", "A", "B", "C", "D"];
const CARGO: [&str; 4] = ["C01", "C02", "C03", "C04"];
pub(super) fn known(id: &str) -> bool {
    CARGO.contains(&id)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Rig {
    attached: bool,
    carrying: Option<String>,
    load_kg: f64,
    capacity_kg: f64,
    available: Vec<String>,
    dock: Point,
    free_pads: Vec<String>,
}
impl Rig {
    fn skills(&self) -> &'static [&'static str] {
        if !self.attached {
            &["attach_arm"]
        } else if self.carrying.is_some() {
            &["find_cargo", "unload_cargo"]
        } else {
            &["find_cargo", "load_cargo", "detach_arm"]
        }
    }
    pub(super) fn valid(&self) -> bool {
        self.capacity_kg == 1.0
            && (0.0..=1.42).contains(&self.load_kg)
            && (self.attached || self.load_kg == 0.)
            && self
                .carrying
                .as_deref()
                .is_none_or(|c| self.attached && known(c))
            && self.available == self.skills()
            && self.free_pads.len()
                == PADS.len() - CARGO.len() + usize::from(self.carrying.is_some())
            && self.free_pads.iter().collect::<BTreeSet<_>>().len() == self.free_pads.len()
            && self.free_pads.iter().all(|p| PADS.contains(&p.as_str()))
    }
    pub(super) fn tools(&self, more: &Value) -> Vec<Value> {
        self.skills()
            .iter()
            .map(|name| match *name {
                "attach_arm" => tool(
                    name,
                    "飞至仓库工具柜安装机械臂，安装完成后解锁货物工具。若要继续运货，more=true。",
                    json!({"more":more}),
                    &["more"],
                ),
                "detach_arm" => tool(
                    name,
                    "空载时飞至仓库工具柜，卸下机械臂。",
                    json!({"more":more}),
                    &["more"],
                ),
                "find_cargo" => tool(
                    name,
                    "查询可取货物，返回实际编号、kind（shelf 货架或 truck 车厢）、货位 pad、位置、质量和距离。查询后继续决策。",
                    json!({}),
                    &[],
                ),
                "load_cargo" => tool(
                    name,
                    "按查询结果飞入仓库货架或货车后门，夹持并提起一件货物。继续运送时 more=true。",
                    json!({"id":{"type":"string","enum":CARGO},"more":more}),
                    &["id", "more"],
                ),
                "unload_cargo" => tool(
                    name,
                    "将夹持的货物放入空闲货位。S1–S4 是仓库货架，A–D 是同一辆货车车厢内的位置。",
                    json!({"destination":{"type":"string","enum":self.free_pads},"more":more}),
                    &["destination", "more"],
                ),
                _ => unreachable!(),
            })
            .collect()
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Cargo {
    id: String,
    name: String,
    pad: String,
    kind: String,
    mass_kg: f64,
    position: Point,
    distance_m: f64,
}
pub(super) fn valid_cargo(list: &[Cargo]) -> bool {
    let mut ids = BTreeSet::new();
    let mut pads = BTreeSet::new();
    list.len() <= CARGO.len()
        && list.iter().all(|c| {
            known(&c.id)
                && ids.insert(&c.id)
                && PADS.contains(&c.pad.as_str())
                && c.kind
                    == if c.pad.starts_with('S') {
                        "shelf"
                    } else {
                        "truck"
                    }
                && pads.insert(&c.pad)
                && (0.01..=1.).contains(&c.mass_kg)
                && (0.0..=1600.).contains(&c.distance_m)
                && !c.name.is_empty()
                && c.name.len() <= 48
                && !c.name.chars().any(char::is_control)
        })
}

pub(super) fn valid_after_drop(list: &[Cargo], destination: &str, id: Option<&str>) -> bool {
    list.len() == CARGO.len()
        && valid_cargo(list)
        && list
            .iter()
            .any(|c| c.pad == destination && id.is_none_or(|expected| c.id == expected))
}
