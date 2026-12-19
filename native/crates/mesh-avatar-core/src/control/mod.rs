//! Shared wire commands for scripted and live avatars.
pub mod timeline;
use crate::{
    engine::{
        kana::Vowel, lip_sync::LipSyncSettings, motion::SpeakOptions, motions::find_motion,
        rig::PARAMS, vowel_detector::VoiceVowel,
    },
    rig::ClothTuningUpdate,
    Avatar,
};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;
pub use timeline::{Timeline, TimelinePlayer};
type Values = BTreeMap<String, f64>;
fn nullable<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<VoiceVowel>>, D::Error> {
    Option::deserialize(d).map(Some)
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ControlCommand {
    SetExpression {
        name: String,
        parameters: Option<bool>,
    },
    SetEmotion {
        tag: String,
        play_motion: Option<bool>,
    },
    PlayMotion {
        id: String,
    },
    SetOverlays {
        names: Vec<String>,
    },
    SetParameters {
        values: Values,
        weight: Option<f64>,
    },
    ClearParameters,
    SetVoice {
        level: Option<f64>,
        speaking: Option<bool>,
        #[serde(
            default,
            deserialize_with = "nullable",
            skip_serializing_if = "Option::is_none"
        )]
        vowel: Option<Option<VoiceVowel>>,
        confidence: Option<f64>,
    },
    SpeakKana {
        text: String,
        speed: Option<f64>,
        #[serde(rename = "loop", default)]
        looping: bool,
    },
    HoldMouth {
        vowel: Vowel,
    },
    StopLipSync,
    SetAutoIdle {
        enabled: bool,
    },
    SetAutoMotion {
        enabled: bool,
    },
    SetSwayGain {
        gain: f64,
    },
    SetTalkGain {
        gain: f64,
    },
    SetLipSync {
        settings: LipSyncSettings,
    },
    SetClothTuning {
        name: Option<String>,
        tuning: ClothTuningUpdate,
    },
    Batch {
        commands: Vec<ControlCommand>,
    },
}
fn range(key: &str, v: f64, min: f64, max: f64) -> Result<()> {
    ensure!(
        (min..=max).contains(&v),
        "{key}: expected {min}..{max}, got {v}"
    );
    Ok(())
}
fn validate(values: &Values, weight: f64) -> Result<()> {
    range("weight", weight, 0., 1.)?;
    for (k, &v) in values {
        if k == "eyeSmileL" {
            range(k, v, 0., 1.)?;
            continue;
        }
        let p = PARAMS
            .iter()
            .find(|p| p.id == k)
            .with_context(|| format!("unknown parameter {k}"))?;
        range(k, v, p.min, p.max)?
    }
    Ok(())
}
impl Avatar {
    pub fn overlay_names(&self) -> Vec<&str> {
        self.package()
            .overlays
            .iter()
            .flat_map(|s| s.overlays.iter().map(|o| o.name.as_str()))
            .collect()
    }
    pub fn apply_command(&mut self, command: &ControlCommand) -> Result<()> {
        use ControlCommand::*;
        match command {
            SetExpression { name, parameters } => {
                ensure!(
                    self.expressions().iter().any(|e| e.id == *name),
                    "unknown expression {name}"
                );
                self.set_expression_parameters(name, parameters.unwrap_or(true))
            }
            SetEmotion { tag, play_motion } => {
                ensure!(
                    matches!(
                        tag.as_str(),
                        "neutral" | "normal" | "happy" | "sad" | "angry" | "surprised" | "relaxed"
                    ),
                    "unknown emotion {tag}"
                );
                self.set_emotion_with_motion(tag, play_motion.unwrap_or(true))
            }
            PlayMotion { id } => {
                ensure!(find_motion(id).is_some(), "unknown motion {id}");
                self.play(id)
            }
            SetOverlays { names } => {
                let available = self.overlay_names();
                for name in names {
                    ensure!(available.contains(&name.as_str()), "unknown overlay {name}")
                }
                self.set_overlays(&names.iter().map(String::as_str).collect::<Vec<_>>())
            }
            SetParameters { values, weight } => {
                let w = weight.unwrap_or(1.);
                validate(values, w)?;
                self.set_parameters_weighted(values.clone(), w)
            }
            ClearParameters => self.set_parameters(Values::new()),
            SetVoice {
                level,
                speaking,
                vowel,
                confidence,
            } => {
                if let Some(v) = level {
                    range("level", *v, 0., 1.)?
                }
                let c = confidence.unwrap_or(1.);
                range("confidence", c, 0., 1.)?;
                ensure!(
                    confidence.is_none() || matches!(vowel, Some(Some(_))),
                    "confidence requires vowel"
                );
                if let Some(v) = speaking {
                    self.set_speaking(*v)
                }
                if let Some(v) = level {
                    self.set_voice_level(*v)
                }
                if let Some(v) = vowel {
                    self.set_voice_vowel(*v, c)
                }
            }
            SpeakKana {
                text,
                speed,
                looping,
            } => {
                ensure!(!text.trim().is_empty(), "empty kana");
                if let Some(v) = speed {
                    range("speed", *v, 4., 12.)?
                }
                self.speak_kana(
                    text,
                    SpeakOptions {
                        speed: *speed,
                        looping: *looping,
                    },
                )
            }
            HoldMouth { vowel } => self.hold_mouth(*vowel),
            StopLipSync => {
                self.stop_lip_sync();
                self.set_speaking(false);
                self.set_voice_level(0.);
                self.set_voice_vowel(None, 0.)
            }
            SetAutoIdle { enabled } => self.set_auto_idle(*enabled),
            SetAutoMotion { enabled } => self.set_auto_motion(*enabled),
            SetSwayGain { gain } => {
                range("gain", *gain, 0., 10.)?;
                self.set_sway_gain(*gain)
            }
            SetTalkGain { gain } => {
                range("gain", *gain, 0., 10.)?;
                self.set_talk_gain(*gain)
            }
            SetLipSync { settings } => self.set_lip_sync(settings)?,
            SetClothTuning { name, tuning } => self.set_cloth_tuning(name.as_deref(), tuning)?,
            Batch { commands } => {
                for (i, c) in commands.iter().enumerate() {
                    self.apply_command(c)
                        .with_context(|| format!("commands[{i}]"))?
                }
            }
        }
        Ok(())
    }
}
