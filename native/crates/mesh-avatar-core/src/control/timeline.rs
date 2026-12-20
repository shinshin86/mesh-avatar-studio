use super::*;
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Timeline {
    pub version: u32,
    pub fps: Option<f64>,
    pub duration: Option<f64>,
    pub seed: Option<u32>,
    pub auto_idle: Option<bool>,
    pub auto_motion: Option<bool>,
    pub audio: Option<String>,
    #[serde(default)]
    pub events: Vec<Event>,
    #[serde(default)]
    pub tweens: Vec<Tween>,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct Event {
    pub at: f64,
    #[serde(flatten)]
    pub command: ControlCommand,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Tween {
    pub at: f64,
    pub duration: f64,
    #[serde(default)]
    pub easing: Easing,
    #[serde(default)]
    pub from: Values,
    pub to: Values,
    pub weight: Option<f64>,
}
#[derive(Default, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Easing {
    #[default]
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
}
impl Easing {
    fn sample(&self, t: f64) -> f64 {
        match self {
            Self::Linear => t,
            Self::EaseIn => t * t,
            Self::EaseOut => t * (2. - t),
            Self::EaseInOut => t * t * (3. - 2. * t),
        }
    }
}
impl Timeline {
    pub fn parse(bytes: &[u8]) -> Result<Self> {
        let mut value: Self = serde_json::from_slice(bytes)?;
        value.validate()?;
        Ok(value)
    }
    fn validate(&mut self) -> Result<()> {
        ensure!(self.version == 1, "timeline version must be 1");
        for (k, v) in [("fps", self.fps), ("duration", self.duration)] {
            ensure!(
                v.is_none_or(|x| x.is_finite() && x > 0.),
                "{k} must be positive"
            )
        }
        for e in &self.events {
            ensure!(e.at.is_finite() && e.at >= 0., "invalid event time")
        }
        self.events.sort_by(|a, b| a.at.partial_cmp(&b.at).unwrap());
        for t in &self.tweens {
            ensure!(
                t.at >= 0. && t.duration > 0. && (t.at + t.duration).is_finite(),
                "invalid tween timing"
            );
            ensure!(
                !t.to.is_empty() && t.from.keys().all(|k| t.to.contains_key(k)),
                "invalid tween keys"
            );
            validate(&t.from, t.weight.unwrap_or(1.))?;
            validate(&t.to, 1.)?
        }
        self.tweens.sort_by(|a, b| a.at.total_cmp(&b.at));
        Ok(())
    }
}
pub struct TimelinePlayer {
    timeline: Timeline,
    next: usize,
    tick: u64,
    active: Vec<usize>,
    started: usize,
}
impl TimelinePlayer {
    pub fn new(mut timeline: Timeline) -> Result<Self> {
        timeline.validate()?;
        Ok(Self {
            timeline,
            next: 0,
            tick: 0,
            started: 0,
            active: vec![],
        })
    }
    /// Call before tick(0) and each subsequent tick(1/60).
    pub fn step(&mut self, a: &mut Avatar) -> Result<()> {
        let t = self.tick as f64 / 60.;
        let timeline = &mut self.timeline;
        if self.tick == 0 {
            if let Some(v) = timeline.auto_idle {
                a.set_auto_idle(v)
            }
            if let Some(v) = timeline.auto_motion {
                a.set_auto_motion(v)
            }
        }
        while let Some(e) = timeline.events.get(self.next).filter(|e| e.at <= t) {
            a.apply_command(&e.command)
                .with_context(|| format!("event at {}s", e.at))?;
            self.next += 1;
        }
        while let Some(x) = timeline.tweens.get_mut(self.started).filter(|x| x.at <= t) {
            for k in x.to.keys() {
                x.from
                    .entry(k.clone())
                    .or_insert_with(|| a.parameters().get(k).unwrap_or_default());
            }
            self.active.push(self.started);
            self.started += 1;
        }
        if !self.active.is_empty() {
            let mut values = BTreeMap::new();
            self.active.retain(|&i| {
                let x = &timeline.tweens[i];
                let u = ((t - x.at) / x.duration).min(1.);
                let f = x.easing.sample(u);
                for (k, end) in &x.to {
                    let start = x.from[k];
                    values.insert(
                        k.clone(),
                        (start + (end - start) * f, x.weight.unwrap_or(1.)),
                    );
                }
                u < 1.
            });
            a.set_parameters_weighted_map(values);
        }
        self.tick += 1;
        Ok(())
    }
}

#[test]
fn scripted_control() {
    use serde_json::json;
    for v in [
        json!({"version":2}),
        json!({"version":1,"fps":0}),
        json!({"version":1,"events":[{"at":-1,"op":"clearParameters"}]}),
        json!({"version":1,"tweens":[{"at":0,"duration":1,"to":{"angleX":31}}]}),
    ] {
        assert!(Timeline::parse(v.to_string().as_bytes()).is_err())
    }
    let mut a = Avatar::open("../../../samples/miko-qipao").unwrap();
    for v in [
        json!({"op":"setVoice","level":2}),
        json!({"op":"setParameters","values":{"foo":0}}),
        json!({"op":"setExpression","name":"invalid"}),
        json!({"op":"playMotion","id":"?"}),
        json!({"op":"setOverlays","names":["?"]}),
    ] {
        assert!(a
            .apply_command(&serde_json::from_value(v).unwrap())
            .is_err())
    }
    let clear: ControlCommand =
        serde_json::from_value(json!({"op":"setVoice","vowel":null})).unwrap();
    assert!(matches!(
        clear,
        ControlCommand::SetVoice {
            vowel: Some(None),
            ..
        }
    ));
    let timeline=Timeline::parse(br#"{"version":1,"events":[{"at":1,"op":"clearParameters"},{"at":0,"op":"setExpression","name":"smile"},{"at":0,"op":"setExpression","name":"neutral"}],"tweens":[{"at":0,"duration":0.5,"from":{"angleX":0},"to":{"angleX":20}}]}"#).unwrap();
    let mut p = TimelinePlayer::new(timeline).unwrap();
    for i in 0..=31 {
        p.step(&mut a).unwrap();
        assert_eq!(a.expression().0, "neutral");
        assert!(
            (a.advance_parameters(1. / 60.).angle_x - 20. * (i.min(30) as f64 / 30.)).abs() < 1e-8
        )
    }
    for e in [
        Easing::Linear,
        Easing::EaseIn,
        Easing::EaseOut,
        Easing::EaseInOut,
    ] {
        assert_eq!(e.sample(0.), 0.);
        assert_eq!(e.sample(1.), 1.)
    }
}
