use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn build_time_ms() -> u64 {
    let Some(raw) = std::env::var("LLMV_BUILD_TIME").ok().filter(|s| !s.trim().is_empty()) else {
        return SystemTime::now().duration_since(UNIX_EPOCH)
            .expect("system clock must follow Unix epoch").as_millis() as u64;
    };
    let raw = raw.trim();
    if let Ok(ms) = raw.parse::<u64>() {
        return ms;
    }
    // Accept older build pipelines supplying a git %cI / RFC3339 time string
    // (UTC or signed HH:MM offset, optional millisecond fraction).
    parse_iso_time(raw).expect("LLMV_BUILD_TIME must be Unix milliseconds or RFC3339")
}

fn parse_iso_time(s: &str) -> Option<u64> {
    if !s.is_ascii() || s.len() < 20 { return None; }
    if &s[4..5] != "-" || &s[7..8] != "-" || &s[10..11] != "T"
        || &s[13..14] != ":" || &s[16..17] != ":" { return None; }
    let year: i64 = s[0..4].parse().ok()?;
    let month: i64 = s[5..7].parse().ok()?;
    let day: i64 = s[8..10].parse().ok()?;
    let hour: i64 = s[11..13].parse().ok()?;
    let minute: i64 = s[14..16].parse().ok()?;
    let second: i64 = s[17..19].parse().ok()?;
    if !(1..=12).contains(&month) || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute) || !(0..=59).contains(&second) { return None; }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let month_days = [31, if leap {29} else {28}, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if !(1..=month_days[(month - 1) as usize]).contains(&day) { return None; }
    let mut suffix = &s[19..];
    let mut fraction_ms = 0;
    if let Some(frac) = suffix.strip_prefix('.') {
        let len = frac.bytes().take_while(u8::is_ascii_digit).count();
        if len == 0 { return None; }
        let significant = len.min(3);
        fraction_ms = frac[..significant].parse::<i64>().ok()? * 10_i64.pow((3-significant) as u32);
        suffix = &frac[len..];
    }
    let offset = match suffix {
        "Z" => 0,
        z if z.len() == 6 && matches!(&z[..1], "+" | "-") && &z[3..4] == ":" => {
            let h: i64 = z[1..3].parse().ok()?;
            let m: i64 = z[4..6].parse().ok()?;
            if !(0..=23).contains(&h) || !(0..=59).contains(&m) { return None; }
            (h * 3600 + m * 60) * if &z[..1] == "+" {1} else {-1}
        }
        _ => return None,
    };
    // Days from civil date (Howard Hinnant).
    let y = year - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = month + if month > 2 {-3} else {9};
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let seconds = days * 86_400 + hour * 3600 + minute * 60 + second - offset;
    u64::try_from(seconds * 1000 + fraction_ms).ok()
}

fn git_short_hash() -> String {
    if let Ok(v) = std::env::var("LLMV_BUILD_HASH") {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    Command::new("git")
        .args(["rev-parse", "--short=7", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "dev".to_string())
}

fn main() {
    println!("cargo:rerun-if-changed=web/dist");
    println!("cargo:rerun-if-env-changed=LLMV_BUILD_HASH");
    println!("cargo:rerun-if-env-changed=LLMV_BUILD_TIME");
    if !std::path::Path::new("web/dist/index.html").is_file() {
        panic!("Build the React app first: cd web && npm ci && npm run build");
    }
    let build_hash = git_short_hash();
    let build_time = build_time_ms();
    println!("cargo:rustc-env=LLMV_BUILD_HASH={build_hash}");
    println!("cargo:rustc-env=LLMV_BUILD_TIME={build_time}");
}
