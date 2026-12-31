// Minimal Valve KeyValues (KV1) helpers for video.txt, gameinfo.gi, and autoexec.cfg.
pub const IDENTITY_KEYS: [&str; 13] = [
    "Version",
    "VendorID",
    "DeviceID",
    "setting.defaultres",
    "setting.defaultresheight",
    "setting.recommendedheight",
    "setting.refreshrate_numerator",
    "setting.refreshrate_denominator",
    "setting.monitor_index",
    "setting.fullscreen",
    "setting.nowindowborder",
    "setting.aspectratiomode",
    "setting.coop_fullscreen",
];

pub fn strip_bom(text: &str) -> &str {
    text.strip_prefix('\u{FEFF}').unwrap_or(text)
}

/// Parse one `"key" "value"` pair.
pub fn parse_kv(line: &str) -> Option<(&str, &str)> {
    let t = line.trim_start();
    if !t.starts_with('"') {
        return None;
    }
    let rest = &t[1..];
    let close = rest.find('"')?;
    let k = &rest[..close];
    let after_key = rest[close + 1..].trim_start();
    let v = after_key.strip_prefix('"')?;
    let vclose = v.find('"')?;
    Some((k, &v[..vclose]))
}

/// Reject control chars, quotes, or braces so values cannot break VDF syntax.
pub fn is_safe_kv_value(val: &str) -> bool {
    !val.chars()
        .any(|c| matches!(c, '"' | '\r' | '\n' | '\0' | '{' | '}'))
}

/// Replace or disable the `r_aspectratio` line in `gameinfo.gi`.
pub fn set_aspect_ratio(gi_content: &str, ar: Option<&str>) -> String {
    let safe_ar = ar.filter(|v| {
        !v.trim().is_empty()
            && is_safe_kv_value(v)
            && v.trim().parse::<f64>().is_ok_and(|n| n.is_finite() && (1.0..=4.0).contains(&n))
    });
    let mut out = String::with_capacity(gi_content.len());
    let mut replaced = false;
    for line in strip_bom(gi_content).split_inclusive('\n') {
        let t = line.trim_start();
        let is_target = !replaced
            && (t.starts_with("\"r_aspectratio\"")
                || t.starts_with("r_aspectratio ")
                || t.starts_with("r_aspectratio\t")
                || t.starts_with("r_aspectratio\"")
                || t.starts_with("// \"r_aspectratio\"")
                || t.starts_with("//\"r_aspectratio\"")
                || t.starts_with("// r_aspectratio \"")
                || t.starts_with("//r_aspectratio \"")
                || t.starts_with("// r_aspectratio\"")
                || t.starts_with("//r_aspectratio\"")
                || t.starts_with("// r_aspectratio\t\"")
                || t.starts_with("//r_aspectratio\t\""));
        if is_target {
            let indent = &line[..line.len() - t.len()];
            match safe_ar {
                Some(val) => {
                    out.push_str(indent);
                    out.push_str("\"r_aspectratio\"\t\t\t\t\t\t\"");
                    out.push_str(val.trim());
                    out.push('"');
                }
                None => {
                    out.push_str(indent);
                    out.push_str("// \"r_aspectratio\"\t\t\t\t\t\t\"disabled\"");
                }
            }
            if line.ends_with('\n') {
                out.push('\n');
            }
            replaced = true;
        } else {
            out.push_str(line);
        }
    }
    out
}

/// Strip managed `// DLP BEGIN` .. `// DLP END` block from `autoexec.cfg`.
pub fn upsert_autoexec(existing: &str, _enabled: bool) -> String {
    let text = strip_bom(existing);
    let mut user_lines: Vec<&str> = Vec::new();
    let mut in_block = false;
    for line in text.lines() {
        if line.trim() == "// DLP BEGIN" {
            in_block = true;
            continue;
        }
        if line.trim() == "// DLP END" {
            in_block = false;
            continue;
        }
        if !in_block {
            user_lines.push(line);
        }
    }
    let mut s = user_lines.join("\n");
    if !s.is_empty() && (text.ends_with('\n') || s.contains('\n')) {
        s.push('\n');
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_aspect_ratio_real_number_and_disable() {
        let gi = "\t\t\"r_aspectratio\"\t\t\t\t\t\t\"2.15\"\n";
        let custom = set_aspect_ratio(gi, Some("2.40"));
        assert!(custom.contains("\"r_aspectratio\"\t\t\t\t\t\t\"2.40\""));

        let disabled = set_aspect_ratio(gi, None);
        assert!(disabled.contains("// \"r_aspectratio\"\t\t\t\t\t\t\"disabled\""));

        let reenabled = set_aspect_ratio(&disabled, Some("1.78"));
        assert!(reenabled.contains("\"r_aspectratio\"\t\t\t\t\t\t\"1.78\""));
        assert!(!reenabled.contains("// \"r_aspectratio\""));
    }

    #[test]
    fn set_aspect_ratio_rejects_injection() {
        let gi = "\t\t\"r_aspectratio\"\t\t\t\t\t\t\"2.15\"\n";
        let bad = set_aspect_ratio(gi, Some("2.0\"\n\"sv_cheats\" \"1"));
        assert!(bad.contains("disabled"));
        assert!(!bad.contains("sv_cheats"));
    }

    #[test]
    fn autoexec_disable_removes_block_only() {
        let existing = "my_cvar 1\n// DLP BEGIN\n\tcon_enable \"1\"\n// DLP END\nafter_cvar 2\n";
        let out = upsert_autoexec(existing, false);
        assert!(!out.contains("DLP"));
        assert!(out.contains("my_cvar 1\n"));
        assert!(out.contains("after_cvar 2"));
    }
}
