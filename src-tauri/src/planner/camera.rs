use super::{Feedback, Point, Scene, KINDS};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sighting {
    id: u32,
    kind: String,
    center: Point,
    distance_m: f64,
    coverage_pct: f64,
    screen: [f64; 2],
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Camera {
    pub(super) position: Point,
    pub(super) elapsed_s: f64,
    yaw_deg: f64,
    pitch_deg: f64,
    vertical_fov_deg: u16,
    range_m: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) aim_id: Option<u32>,
    visible: Vec<Sighting>,
    truncated: bool,
}

impl Camera {
    pub(super) fn valid(&self, feedback: &Feedback, scene: &Scene) -> bool {
        let count = scene.counts.values().copied().map(u64::from).sum::<u64>();
        let id_valid = |id: u32| id > 0 && u64::from(id) <= count;
        let mut ids = BTreeSet::new();
        self.position == feedback.position
            && self.elapsed_s == feedback.elapsed_s
            && self.vertical_fov_deg == 58
            && self.range_m == 80
            && (0.0..360.).contains(&self.yaw_deg)
            && (-90.0..=90.).contains(&self.pitch_deg)
            && self.aim_id.is_none_or(id_valid)
            && self.visible.len() <= 16
            && (!self.truncated || self.visible.len() == 16)
            && self.visible.iter().map(|o| o.coverage_pct).sum::<f64>() <= 100.01
            && self.visible.iter().all(|o| {
                id_valid(o.id)
                    && ids.insert(o.id)
                    && KINDS.contains(&o.kind.as_str())
                    && scene.counts.contains_key(&o.kind)
                    && (0.085..=80.).contains(&o.distance_m)
                    && (0.001..=100.).contains(&o.coverage_pct)
                    && o.screen.iter().all(|v| (0.0..=1.).contains(v))
                    && o.center
                        .iter()
                        .enumerate()
                        .all(|(i, v)| (scene.limits.lo[i]..=scene.limits.hi[i]).contains(v))
            })
    }
}

// Accept only the simulator's inline JPEG format. A link, a filesystem
// path or a different image size must never be handed off to the service.
pub(super) fn jpeg(frame: &str) -> bool {
    let Some(encoded) = frame.strip_prefix("data:image/jpeg;base64,") else {
        return false;
    };
    if encoded.len() > 350000 {
        return false;
    }
    let Ok(bytes) = STANDARD.decode(encoded) else {
        return false;
    };
    if !bytes.starts_with(&[0xff, 0xd8]) || !bytes.ends_with(&[0xff, 0xd9]) {
        return false;
    }
    let mut i = 2;
    while i + 9 < bytes.len() && bytes[i] == 0xff {
        let marker = bytes[i + 1];
        let size = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        if size < 2 || i + 2 + size > bytes.len() {
            return false;
        }
        if matches!(marker, 0xc0 | 0xc2) {
            return size >= 8 && bytes[i + 4] == 8 && bytes[i + 5..i + 9] == [1, 176, 3, 0];
        }
        if marker == 0xda {
            return false;
        }
        i += size + 2;
    }
    false
}
