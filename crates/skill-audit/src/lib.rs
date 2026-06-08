//! Security audit for AI agent skills.
//!
//! Two offline layers — no network, no API key, no external process:
//! - **L1 static**: YARA rules (cisco + clawhub) over SKILL.md and resource files.
//! - **L2 injection**: zero-width / bidi chars, hidden comments, prompt-override phrases.
//!
//! The crate only produces *facts* ([`AuditReport`]) and a suggested [`Action`].
//! Enforcement (block / override / exit code) is the caller's job — see [`policy`].

pub mod engine;
pub mod input;
pub mod policy;
pub mod report;
pub mod rules;
pub mod verdict;

pub use input::{AuditInput, ResourceFile};
pub use policy::{decide, Action};
pub use report::{
	AuditReport, Category, Confidence, Finding, FindingSource, Severity,
	Verdict,
};

/// Run the offline audit (L1 YARA + L2 injection) over a prepared input.
/// No I/O — it only inspects the text already in `input`.
pub fn audit(input: &AuditInput) -> AuditReport {
	engine::run(input)
}
