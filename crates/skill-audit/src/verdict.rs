//! Fold raw findings into a single verdict — the security stance of the crate.
//!
//! This is the one place that encodes "how paranoid are we". Everything else is
//! plumbing (read files, run YARA, serialize). Keep the logic here small and
//! readable so the stance stays auditable.

use crate::report::{Finding, FindingSource, Severity, Verdict};

/// Aggregate findings into a [`Verdict`] (plan "a").
///
/// Stance:
/// - any **Critical** finding → `Malicious` (Critical is reserved, by the rules
///   themselves, for low-false-positive patterns like `ssh key + curl`).
/// - a single **High**, **two or more** Medium across categories, or any L2
///   injection signal → `Suspicious`.
/// - otherwise → `Benign`.
///
/// False positives are tolerated on purpose: an extra yellow finding is cheaper
/// than a missed malicious skill, and Critical (the only blocking tier) is kept
/// deliberately narrow.
pub fn aggregate(findings: &[Finding]) -> Verdict {
	// TODO(akarachen): this is THE security-stance knob — review/tune to taste.
	// Tweak the thresholds below (e.g. require 2+ Medium, or treat a lone Medium
	// as Benign) until it matches how aggressive you want the gate to be.
	if findings.iter().any(|f| f.severity == Severity::Critical) {
		return Verdict::Malicious;
	}

	let has_high = findings.iter().any(|f| f.severity == Severity::High);
	let medium_count = findings
		.iter()
		.filter(|f| f.severity == Severity::Medium)
		.count();
	let has_injection = findings
		.iter()
		.any(|f| f.source == FindingSource::Injection);

	if has_high || medium_count >= 2 || has_injection {
		Verdict::Suspicious
	} else {
		Verdict::Benign
	}
}
