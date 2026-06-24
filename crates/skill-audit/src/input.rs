//! Prepared input for an audit run — everything already read into memory.

/// One text resource bundled with a skill (a script, reference, or asset file).
#[derive(Debug, Clone)]
pub struct ResourceFile {
	/// Path relative to the skill root, e.g. `"scripts/setup.sh"`.
	pub path: String,
	pub content: String,
}

/// Everything the offline audit needs.
///
/// `skill_md` is the **raw** SKILL.md text including frontmatter — injection
/// detection must see the whole file, not the parsed markdown body.
#[derive(Debug, Clone)]
pub struct AuditInput {
	pub name: String,
	pub skill_md: String,
	pub resources: Vec<ResourceFile>,
}

#[cfg(feature = "from-path")]
mod from_path {
	use super::{AuditInput, ResourceFile};
	use std::path::Path;

	impl AuditInput {
		/// Build an input from an on-disk skill **directory**.
		///
		/// Reads the raw SKILL.md plus every declared script/reference/asset file.
		/// Files that aren't valid UTF-8 are skipped — text YARA rules have nothing
		/// to match against binary blobs anyway.
		pub fn from_skill_dir(dir: &Path) -> std::io::Result<Self> {
			let skill_md = read_raw_skill_md(dir)?;

			// Name from frontmatter when parseable, else the directory name —
			// a missing/invalid frontmatter must not stop the scan.
			let name = skill::parser::parse_skill_dir(dir)
				.map(|s| s.name)
				.unwrap_or_else(|_| {
					dir.file_name()
						.map(|n| n.to_string_lossy().into_owned())
						.unwrap_or_default()
				});

			// Scan every text file under the skill dir, not just
			// scripts/references/assets — real skills keep their code at the
			// root (e.g. process.py). Binaries are skipped (non-UTF-8 read).
			let mut resources = Vec::new();
			collect_text_files(dir, dir, &mut resources);

			Ok(AuditInput {
				name,
				skill_md,
				resources,
			})
		}

		/// Build an input from any skill path: a directory, a `SKILL.md` file, or
		/// a packaged `.skill`/`.zip`. All forms scan the whole skill tree
		/// (SKILL.md + scripts/references/assets), so the same skill yields the
		/// same findings whether the caller passes its folder or its SKILL.md.
		pub fn from_skill_path(path: &Path) -> std::io::Result<Self> {
			if path.is_dir() {
				return Self::from_skill_dir(path);
			}

			// A SKILL.md file identifies a skill directory — audit the whole
			// folder, so a file path and its directory path agree (and a payload
			// hidden in scripts/ is never skipped just because a file was passed).
			if path
				.file_name()
				.is_some_and(|n| n.eq_ignore_ascii_case("skill.md"))
			{
				if let Some(dir) = path.parent() {
					return Self::from_skill_dir(dir);
				}
			}

			let ext = path
				.extension()
				.and_then(|e| e.to_str())
				.unwrap_or_default()
				.to_ascii_lowercase();

			// Packaged .skill/.zip: unpack via the skill crate and scan the whole
			// tree like a directory. Reading only SKILL.md would let a package
			// hide its payload in scripts/ and bypass the gate entirely.
			if ext == "skill" || ext == "zip" {
				let skill_md = skill::read_skill_md(path).map_err(to_io)?;
				let dir = tempfile::tempdir()?;
				skill::unpack(path, dir.path()).map_err(to_io)?;
				let mut resources = Vec::new();
				collect_text_files(dir.path(), dir.path(), &mut resources);
				return Ok(AuditInput {
					name: skill_name(&skill_md, path),
					skill_md,
					resources,
				});
			}

			// Any other single file: scan it alone.
			let skill_md = std::fs::read_to_string(path)?;
			Ok(AuditInput {
				name: skill_name(&skill_md, path),
				skill_md,
				resources: Vec::new(),
			})
		}
	}

	/// Read the raw SKILL.md, tolerating the `skill.md` spelling the parser
	/// also accepts (so the audit can't be skipped on a casing mismatch).
	fn read_raw_skill_md(dir: &Path) -> std::io::Result<String> {
		for name in ["SKILL.md", "skill.md"] {
			let path = dir.join(name);
			if path.is_file() {
				return std::fs::read_to_string(path);
			}
		}
		Err(std::io::Error::new(
			std::io::ErrorKind::NotFound,
			format!("no SKILL.md in {}", dir.display()),
		))
	}

	/// Map a skill-crate error onto an io error at the audit boundary.
	fn to_io(e: skill::SkillError) -> std::io::Error {
		std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string())
	}

	/// Skill name from frontmatter, falling back to the file stem.
	fn skill_name(skill_md: &str, path: &Path) -> String {
		skill::parser::parse_skill_md(skill_md)
			.map(|s| s.name)
			.unwrap_or_else(|_| {
				path.file_stem()
					.map(|s| s.to_string_lossy().into_owned())
					.unwrap_or_default()
			})
	}

	/// Recursively collect every UTF-8 text file under `dir` (skipping SKILL.md
	/// and binaries) so the audit sees root-level scripts too.
	fn collect_text_files(
		root: &Path,
		dir: &Path,
		out: &mut Vec<ResourceFile>,
	) {
		let Ok(entries) = std::fs::read_dir(dir) else {
			return;
		};
		for entry in entries.flatten() {
			let path = entry.path();
			if path.is_dir() {
				collect_text_files(root, &path, out);
				continue;
			}
			if path
				.file_name()
				.is_some_and(|n| n.eq_ignore_ascii_case("skill.md"))
			{
				continue;
			}
			// read_to_string errors on non-UTF-8, so binaries are skipped.
			if let Ok(content) = std::fs::read_to_string(&path) {
				let rel = path
					.strip_prefix(root)
					.unwrap_or(&path)
					.to_string_lossy()
					.into_owned();
				out.push(ResourceFile { path: rel, content });
			}
		}
	}
}
