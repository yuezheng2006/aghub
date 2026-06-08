use crate::{eprintln_verbose, ResourceType};
use aghub_core::{
	manager::ConfigManager,
	models::{McpServer, Skill},
};
use anyhow::{anyhow, Result};
use std::path::PathBuf;

use super::parse_mcp_transport;

#[allow(clippy::too_many_arguments)]
pub fn execute(
	manager: &mut ConfigManager,
	resource: ResourceType,
	name: Option<String>,
	from: Option<PathBuf>,
	command: Option<String>,
	url: Option<String>,
	transport: String,
	headers: Vec<String>,
	env_vars: Vec<String>,
	description: Option<String>,
	author: Option<String>,
	version: Option<String>,
	tools: Vec<String>,
	force_unsafe: bool,
) -> Result<()> {
	match resource {
		ResourceType::Skills => {
			if let Some(from_path) = from {
				// Security audit before installing (blocks on Malicious unless --force-unsafe).
				match skill_audit::AuditInput::from_skill_path(&from_path) {
					Ok(input) => {
						handle_audit(&skill_audit::audit(&input), force_unsafe)?
					}
					Err(e) => eprintln!(
						"# Skill audit skipped — could not read skill: {e}"
					),
				}

				// Import skill from path (directory, .skill file, or SKILL.md)
				eprintln_verbose!(
					"Importing skill from: {}",
					from_path.display()
				);
				let mut skill = manager.add_skill_from_path(&from_path)?;

				// If explicit name provided, update the skill name
				if let Some(custom_name) = name {
					eprintln_verbose!(
						"Renaming skill from '{}' to '{}'",
						skill.name,
						custom_name
					);
					manager.remove_skill(&skill.name)?;
					skill.name = custom_name;
					manager.add_skill(skill.clone())?;
				}

				eprintln_verbose!("Skill '{}' added successfully", skill.name);
				println!("{}", serde_json::to_string_pretty(&skill)?);
			} else {
				// Manual skill creation, name is required
				let skill_name = name.ok_or_else(|| {
					anyhow!("--name is required when not using --from")
				})?;
				eprintln_verbose!("Adding skill: {}", skill_name);
				let mut skill = Skill::new(skill_name);
				skill.description = description;
				skill.author = author;
				skill.version = version;
				skill.tools = tools;
				manager.add_skill(skill.clone())?;
				eprintln_verbose!("Skill added successfully");
				println!("{}", serde_json::to_string_pretty(&skill)?);
			}
		}
		ResourceType::Mcps => {
			// MCP requires name
			let mcp_name = name
				.ok_or_else(|| anyhow!("--name is required for MCP servers"))?;

			let mcp_transport = parse_mcp_transport(
				command, url, &transport, headers, env_vars, None,
			)?;

			let transport = mcp_transport.ok_or_else(|| {
				anyhow!("Either --command or --url must be specified for MCP servers")
			})?;

			eprintln_verbose!("Adding MCP server: {}", mcp_name);
			let mcp = McpServer::new(mcp_name, transport);
			manager.add_mcp(mcp.clone())?;
			eprintln_verbose!("MCP server added successfully");
			println!("{}", serde_json::to_string_pretty(&mcp)?);
		}
	}

	Ok(())
}

/// Error mapped to exit code 2 at the CLI boundary when a Malicious verdict
/// blocks an install. With `--force-unsafe` the install proceeds instead.
#[derive(Debug)]
pub struct AuditBlocked;

impl std::fmt::Display for AuditBlocked {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.write_str(
			"# Refusing to install: skill flagged Malicious (re-run with --force-unsafe to override)",
		)
	}
}

impl std::error::Error for AuditBlocked {}

/// Print the verdict + findings to stderr, then apply the block policy.
/// Stdout stays reserved for the skill JSON, so audit output goes to stderr.
fn handle_audit(
	report: &skill_audit::AuditReport,
	force_unsafe: bool,
) -> Result<()> {
	use skill_audit::Action;
	match skill_audit::decide(report) {
		Action::Allow => {}
		Action::Warn => print_audit(report),
		Action::Block => {
			print_audit(report);
			if force_unsafe {
				eprintln!(
					"# --force-unsafe set: installing despite a malicious verdict"
				);
			} else {
				return Err(AuditBlocked.into());
			}
		}
	}
	Ok(())
}

fn print_audit(report: &skill_audit::AuditReport) {
	eprintln!("# Skill audit: {:?} — {}", report.verdict, report.summary);
	for f in &report.findings {
		eprintln!(
			"#   [{:?}/{:?}] {} in {}: {}",
			f.severity, f.category, f.rule_id, f.file, f.evidence
		);
	}
}
