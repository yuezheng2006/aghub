//! L1b: AST-level code scanning via the ast-grep CLI.
//!
//! Unlike the regex YARA layer, ast-grep matches *syntax* — a danger word in a
//! comment, docstring, or string literal does not match. Rules are bundled
//! inline (no rule files on disk) and each code resource is piped through
//! `ast-grep scan --stdin`, so nothing is written to disk.
//!
//! ast-grep is an optional enhancement: if the binary is missing the scan
//! returns nothing and the YARA layer still covers the file.

use crate::report::{Category, Finding, FindingSource, Flow, Severity};
use std::io::Write;
use std::process::{Command, Stdio};

const PYTHON_RULES: &str = include_str!("../../rules/astgrep/python.yml");
const JS_RULES: &str = include_str!("../../rules/astgrep/javascript.yml");

/// Map a file path to its bundled ast-grep rules, or None to skip. The rule's
/// own `language:` field tells ast-grep how to parse the piped code.
fn rules_for(path: &str) -> Option<&'static str> {
	match path.rsplit('.').next()? {
		"py" => Some(PYTHON_RULES),
		"js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" => Some(JS_RULES),
		_ => None,
	}
}

/// The ast-grep binary: `$AST_GREP_BIN`, else `ast-grep` on PATH.
fn astgrep_bin() -> String {
	std::env::var("AST_GREP_BIN").unwrap_or_else(|_| "ast-grep".to_string())
}

/// Scan one code file's text. Returns `[]` when the file isn't code we handle,
/// when ast-grep is unavailable, or on any error (the YARA layer still runs).
pub fn scan(file: &str, content: &str) -> Vec<Finding> {
	let Some(rules) = rules_for(file) else {
		return Vec::new();
	};

	let child = Command::new(astgrep_bin())
		.args(["scan", "--inline-rules", rules, "--stdin", "--json"])
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.stderr(Stdio::null())
		.spawn();
	let mut child = match child {
		Ok(c) => c,
		// ast-grep not installed: skip, YARA still covers this file.
		Err(_) => return Vec::new(),
	};

	{
		// Drop stdin at the end of this scope so ast-grep sees EOF. Skill files
		// are small, so a single write without a pump thread can't deadlock.
		let Some(mut stdin) = child.stdin.take() else {
			return Vec::new();
		};
		let _ = stdin.write_all(content.as_bytes());
	}

	match child.wait_with_output() {
		Ok(out) => parse(file, &out.stdout),
		Err(_) => Vec::new(),
	}
}

#[derive(serde::Deserialize)]
struct Match {
	#[serde(rename = "ruleId")]
	rule_id: String,
	text: String,
	range: MatchRange,
}

#[derive(serde::Deserialize)]
struct MatchRange {
	start: MatchPos,
}

#[derive(serde::Deserialize)]
struct MatchPos {
	line: u32,
}

fn parse(file: &str, stdout: &[u8]) -> Vec<Finding> {
	let matches: Vec<Match> =
		serde_json::from_slice(stdout).unwrap_or_default();
	matches
		.into_iter()
		.map(|m| Finding {
			rule_id: m.rule_id,
			// Every bundled ast-grep rule targets dynamic execution.
			category: Category::CommandInjection,
			severity: Severity::High,
			file: file.to_string(),
			line: Some(m.range.start.line),
			evidence: m.text,
			source: FindingSource::AstGrep,
			flow: Flow::None,
		})
		.collect()
}
