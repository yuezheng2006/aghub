//! L1 static layer: run the YARA rule set over one text artifact.

use crate::report::{Category, Finding, FindingSource, Flow, Severity};
use crate::rules::rules;
use yara_x::Scanner;

/// Scan one file's text, emitting one [`Finding`] per matching rule.
///
/// Severity and category come from each rule's `meta` block; a rule with no
/// `severity` meta defaults to `High` (a rule fired, so it is not nothing).
pub fn scan(file: &str, content: &str) -> Vec<Finding> {
	let mut scanner = Scanner::new(rules());
	let results = match scanner.scan(content.as_bytes()) {
		Ok(r) => r,
		// Couldn't inspect the file: surface it as a finding, never as "clean".
		Err(e) => return vec![scan_error(file, &e.to_string())],
	};

	let mut findings = Vec::new();
	for rule in results.matching_rules() {
		findings.push(finding_from_rule(file, content, &rule));
	}
	findings
}

fn finding_from_rule(
	file: &str,
	content: &str,
	rule: &yara_x::Rule,
) -> Finding {
	let mut severity: Option<Severity> = None;
	let mut classification: Option<String> = None;
	let mut category: Option<Category> = None;
	let mut threat_type: Option<String> = None;
	let mut flow = Flow::None;
	let mut evidence = String::new();

	// Two meta conventions: clawhub uses `severity`/`category`; cisco uses
	// `classification` ("harmful") plus free-text `threat_type`.
	for (key, value) in rule.metadata() {
		if let yara_x::MetaValue::String(s) = value {
			match key {
				"severity" => severity = Some(Severity::from_meta(s)),
				"classification" => classification = Some(s.to_string()),
				"category" => category = Some(Category::from_meta(s)),
				"threat_type" => threat_type = Some(s.to_string()),
				"flow" => flow = Flow::from_meta(s),
				"description" => evidence = s.to_string(),
				_ => {}
			}
		}
	}

	// Severity: explicit `severity` wins; else map cisco's `classification`.
	// TODO(akarachen): security stance — "harmful" → Critical means any cisco
	// "harmful" hit blocks (Malicious). Drop it to High if you'd rather cisco
	// hits only warn (Suspicious).
	let severity = severity.unwrap_or(match classification.as_deref() {
		Some("harmful") => Severity::Critical,
		Some("suspicious") => Severity::High,
		_ => Severity::High,
	});

	// Category: explicit `category` wins; else map cisco's `threat_type`.
	let category = category
		.or_else(|| threat_type.as_deref().map(Category::from_threat_type))
		.unwrap_or(Category::Other);

	// Earliest match offset across the rule's patterns → 1-based line number.
	let line = rule
		.patterns()
		.flat_map(|pattern| pattern.matches())
		.map(|m| m.range().start)
		.min()
		.map(|offset| byte_offset_to_line(content, offset));

	Finding {
		rule_id: rule.identifier().to_string(),
		category,
		severity,
		file: file.to_string(),
		line,
		evidence,
		source: FindingSource::Yara,
		flow,
	}
}

/// Convert a 0-based byte offset into a 1-based line number.
fn byte_offset_to_line(content: &str, offset: usize) -> u32 {
	let end = offset.min(content.len());
	content[..end].bytes().filter(|&b| b == b'\n').count() as u32 + 1
}

/// Stand-in finding for a file that could not be scanned — fail closed so a
/// scan error is treated as a concern, not silently passed as Benign.
fn scan_error(file: &str, msg: &str) -> Finding {
	Finding {
		rule_id: "yara_scan_error".to_string(),
		category: Category::Other,
		severity: Severity::High,
		file: file.to_string(),
		line: None,
		evidence: format!("YARA scan failed: {msg}"),
		source: FindingSource::Yara,
		flow: Flow::None,
	}
}
