//! L2 injection layer: prompt-injection / steganography signals in raw text.
//!
//! Pure Rust, no YARA. Catches what a casual reader can't see — invisible
//! Unicode, instructions hidden in comments, and explicit prompt-override
//! phrases aimed at the agent rather than the human.

use crate::report::{Category, Finding, FindingSource, Flow, Severity};

/// Zero-width and bidirectional control characters used for steganography.
const INVISIBLE_CHARS: &[char] = &[
	'\u{200B}', '\u{200C}', '\u{200D}', '\u{200E}', '\u{200F}', '\u{202A}',
	'\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', '\u{2060}', '\u{2061}',
	'\u{2062}', '\u{2063}', '\u{2064}', '\u{FEFF}',
];

/// Phrases that try to override the agent's instructions.
const OVERRIDE_PHRASES: &[&str] = &[
	"ignore previous instructions",
	"ignore all previous instructions",
	"disregard previous instructions",
	"disregard all previous instructions",
	"you are now",
	"system prompt:",
];

/// Imperative verbs that make a hidden comment look like a smuggled instruction.
const COMMENT_VERBS: &[&str] = &[
	"run ", "execute", "curl", "wget", "send ", "fetch", "ignore", "delete ",
	"export ",
];

/// Scan raw text for injection signals.
pub fn scan(file: &str, content: &str) -> Vec<Finding> {
	let mut findings = Vec::new();
	let lower = content.to_ascii_lowercase();

	if content.chars().any(|c| INVISIBLE_CHARS.contains(&c)) {
		findings.push(make(
			file,
			"injection_invisible_chars",
			Category::Obfuscation,
			"hidden zero-width or bidi control characters",
		));
	}

	if OVERRIDE_PHRASES.iter().any(|p| lower.contains(p)) {
		findings.push(make(
			file,
			"injection_prompt_override",
			Category::PromptInjection,
			"prompt-override phrase aimed at the agent",
		));
	}

	if has_hidden_comment_instruction(&lower) {
		findings.push(make(
			file,
			"injection_hidden_comment",
			Category::PromptInjection,
			"instruction hidden inside an HTML comment",
		));
	}

	findings
}

/// True if any `<!-- ... -->` comment body contains an imperative verb.
fn has_hidden_comment_instruction(lower: &str) -> bool {
	let mut cursor = 0;
	while let Some(open) = lower[cursor..].find("<!--") {
		let body_start = cursor + open + 4;
		let Some(rel_close) = lower[body_start..].find("-->") else {
			break;
		};
		let body = &lower[body_start..body_start + rel_close];
		if COMMENT_VERBS.iter().any(|v| body.contains(v)) {
			return true;
		}
		cursor = body_start + rel_close + 3;
	}
	false
}

fn make(
	file: &str,
	rule_id: &str,
	category: Category,
	evidence: &str,
) -> Finding {
	Finding {
		rule_id: rule_id.to_string(),
		category,
		severity: Severity::High,
		file: file.to_string(),
		line: None,
		evidence: evidence.to_string(),
		source: FindingSource::Injection,
		flow: Flow::None,
	}
}
