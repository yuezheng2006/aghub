//! The compiled YARA rule set, built once per process and cached.
//!
//! Rules are embedded at compile time and compiled on first use. cisco rules
//! (Apache-2.0) and clawhub-derived rules (MIT) live under `rules/`; see
//! `rules/NOTICE.md` for attribution.

use std::sync::OnceLock;
use yara_x::Rules;

/// Every bundled rule source, embedded into the binary at compile time.
const RULE_SOURCES: &[&str] = &[
	// cisco-ai-defense/skill-scanner (Apache-2.0)
	include_str!("../rules/cisco/autonomy_abuse_generic.yara"),
	include_str!("../rules/cisco/capability_inflation_generic.yara"),
	include_str!("../rules/cisco/code_execution_generic.yara"),
	include_str!("../rules/cisco/coercive_injection_generic.yara"),
	include_str!("../rules/cisco/command_injection_generic.yara"),
	include_str!("../rules/cisco/credential_harvesting_generic.yara"),
	include_str!("../rules/cisco/embedded_binary_detection.yara"),
	include_str!("../rules/cisco/indirect_prompt_injection_generic.yara"),
	include_str!("../rules/cisco/prompt_injection_generic.yara"),
	include_str!("../rules/cisco/prompt_injection_unicode_steganography.yara"),
	include_str!("../rules/cisco/script_injection_generic.yara"),
	include_str!("../rules/cisco/sql_injection_generic.yara"),
	include_str!("../rules/cisco/system_manipulation_generic.yara"),
	include_str!("../rules/cisco/tool_chaining_abuse_generic.yara"),
	// openclaw/clawhub, rewritten to YARA (MIT)
	include_str!("../rules/clawhub/agent_specific.yara"),
	// aghub's own rules, generalised from real-world SafeSkills samples
	include_str!("../rules/aghub/real_world.yara"),
	// aghub data-flow correlation (source/sink for cross-file chains)
	include_str!("../rules/aghub/dataflow.yara"),
];

static RULES: OnceLock<Rules> = OnceLock::new();

/// The process-wide compiled rule set (compiled on first access).
pub fn rules() -> &'static Rules {
	RULES.get_or_init(|| {
		let mut compiler = yara_x::Compiler::new();
		for src in RULE_SOURCES {
			compiler
				.add_source(*src)
				.expect("bundled YARA rules must compile");
		}
		compiler.build()
	})
}
