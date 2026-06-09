//! The audit result types — pure facts, no policy.

use serde::Serialize;

/// Final classification of a skill.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
	Benign,
	Suspicious,
	Malicious,
}

/// Severity of a single finding. Ordered: `Info < Low < Medium < High < Critical`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
	Info,
	Low,
	Medium,
	High,
	Critical,
}

/// How sure we are about the verdict.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Confidence {
	Low,
	Medium,
	High,
}

/// Threat family a finding belongs to (mirrors the `category` meta on YARA rules).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Category {
	CredentialExfil,
	DataExfil,
	CommandInjection,
	PromptInjection,
	ToolChaining,
	Persistence,
	HostTamper,
	Obfuscation,
	Other,
}

impl Category {
	/// Parse the `category` meta value from a YARA rule.
	pub fn from_meta(s: &str) -> Self {
		match s {
			"credential_exfil" => Self::CredentialExfil,
			"data_exfil" => Self::DataExfil,
			"command_injection" => Self::CommandInjection,
			"prompt_injection" => Self::PromptInjection,
			"tool_chaining" => Self::ToolChaining,
			"persistence" => Self::Persistence,
			"host_tamper" => Self::HostTamper,
			"obfuscation" => Self::Obfuscation,
			_ => Self::Other,
		}
	}

	/// Map cisco's free-text `threat_type` meta to a category.
	pub fn from_threat_type(s: &str) -> Self {
		let s = s.to_ascii_lowercase();
		if s.contains("credential") {
			Self::CredentialExfil
		} else if s.contains("chaining") {
			Self::ToolChaining
		} else if s.contains("injection") || s.contains("steganography") {
			Self::PromptInjection
		} else if s.contains("code execution") {
			Self::CommandInjection
		} else if s.contains("supply") || s.contains("trust") {
			Self::HostTamper
		} else if s.contains("manipulation") || s.contains("autonomy") {
			Self::Persistence
		} else {
			Self::Other
		}
	}
}

impl Severity {
	/// Parse the `severity` meta value from a YARA rule.
	pub fn from_meta(s: &str) -> Self {
		match s.to_ascii_lowercase().as_str() {
			"critical" => Self::Critical,
			"high" => Self::High,
			"medium" => Self::Medium,
			"low" => Self::Low,
			_ => Self::Info,
		}
	}
}

/// Where a finding came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FindingSource {
	/// L1 YARA rule match.
	Yara,
	/// L1b ast-grep AST match over a code file.
	AstGrep,
	/// L2 injection-signal detector.
	Injection,
}

/// Data-flow role of a finding. Used to correlate a "reads secrets" source with
/// a "sends to network" sink across files (behavioral-lite — co-occurrence, not
/// taint tracking).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Flow {
	#[default]
	None,
	Source,
	Sink,
}

impl Flow {
	/// Parse the `flow` meta value from a YARA rule.
	pub fn from_meta(s: &str) -> Self {
		match s {
			"source" => Self::Source,
			"sink" => Self::Sink,
			_ => Self::None,
		}
	}
}

/// A single thing the audit flagged.
#[derive(Debug, Clone, Serialize)]
pub struct Finding {
	/// Rule identifier (YARA rule name or injection detector id).
	pub rule_id: String,
	pub category: Category,
	pub severity: Severity,
	/// File the match was found in, relative to the skill root.
	pub file: String,
	/// 1-based line number, when known.
	pub line: Option<u32>,
	/// Short, redacted snippet or human explanation of the match.
	pub evidence: String,
	pub source: FindingSource,
	/// Data-flow role, for cross-file source→sink correlation.
	#[serde(default, skip_serializing_if = "is_flow_none")]
	pub flow: Flow,
}

fn is_flow_none(flow: &Flow) -> bool {
	*flow == Flow::None
}

/// The full audit result for one skill.
#[derive(Debug, Clone, Serialize)]
pub struct AuditReport {
	pub verdict: Verdict,
	pub confidence: Confidence,
	pub findings: Vec<Finding>,
	/// One-line, user-facing summary.
	pub summary: String,
	pub engine_version: String,
}
