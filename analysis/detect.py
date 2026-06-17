"""
detect.py
=========
A small, readable detection engine. It reads the raw log files, runs a series
of analytic detections over them, and produces an analyst-style findings
report. This is the "blue team + data analysis" core of the lab.

Each detection is a plain Python function that:
  * takes the parsed log records,
  * applies some analysis (filtering, grouping, time-window correlation,
    interval/beacon analysis), and
  * returns zero or more Finding objects.

No third-party libraries are required (standard library only), so it runs
anywhere Python 3.9+ is installed.

Run:  python analysis/detect.py
"""

import json
import os
from collections import defaultdict
from datetime import datetime
from statistics import mean, pstdev

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
HERE = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.abspath(os.path.join(HERE, "..", "logs"))
REPORT_DIR = os.path.abspath(os.path.join(HERE, "..", "reports"))

# How regular do connections have to be before we call it "beaconing"?
# A low standard deviation in the gaps between connections = machine-like
# regularity = likely automated command-and-control (C2).
BEACON_MIN_CONNECTIONS = 6
BEACON_MAX_STDDEV_SECONDS = 5.0

# How many failed logons from one source to one account counts as brute force?
BRUTEFORCE_THRESHOLD = 10


# ---------------------------------------------------------------------------
# A simple container for one detection result.
# ---------------------------------------------------------------------------
class Finding:
    def __init__(self, title, severity, mitre, host, when, summary, evidence):
        self.title = title          # short name of what we detected
        self.severity = severity    # Low / Medium / High / Critical
        self.mitre = mitre          # MITRE ATT&CK technique id + name
        self.host = host            # affected host
        self.when = when            # when it happened (timestamp string)
        self.summary = summary      # one-line analyst explanation
        self.evidence = evidence    # list of raw log records that prove it

    def to_dict(self):
        return {
            "title": self.title,
            "severity": self.severity,
            "mitre": self.mitre,
            "host": self.host,
            "timestamp": self.when,
            "summary": self.summary,
            "evidence_count": len(self.evidence),
            "evidence": self.evidence,
        }


def parse_time(s):
    return datetime.strptime(s, "%Y-%m-%dT%H:%M:%S")


def load_jsonl(path):
    """Load a .jsonl file into a list of dicts."""
    records = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))
    return records


# ===========================================================================
# DETECTIONS
# ===========================================================================

def detect_bruteforce(security):
    """T1110 - Brute Force, plus T1078 if it later succeeds.

    Group failed logons (event 4625) by (source IP, target account). If one
    pair has a lot of failures AND a later successful logon (4624) exists for
    the same account from the same IP, that is a successful password attack.
    """
    findings = []
    fails = defaultdict(list)
    for r in security:
        if r["event_id"] == 4625:
            fails[(r.get("src_ip"), r.get("target_user"))].append(r)

    for (src_ip, user), events in fails.items():
        if len(events) < BRUTEFORCE_THRESHOLD:
            continue  # a handful of typos is normal, ignore it

        # Was there a successful logon for the same account + IP afterwards?
        success = next(
            (
                r for r in security
                if r["event_id"] == 4624
                and r.get("src_ip") == src_ip
                and r.get("target_user") == user
            ),
            None,
        )

        if success:
            findings.append(Finding(
                title="Successful brute-force authentication",
                severity="Critical",
                mitre="T1110 Brute Force -> T1078 Valid Accounts",
                host=events[0].get("host"),
                when=success["timestamp"],
                summary=(
                    f"{len(events)} failed logons for '{user}' from {src_ip}, "
                    f"followed by a SUCCESSFUL logon from the same IP. "
                    f"The account was compromised."
                ),
                evidence=events[:3] + [{"...": f"{len(events)-3} more failures"}, success],
            ))
        else:
            findings.append(Finding(
                title="Brute-force attempt (no success observed)",
                severity="High",
                mitre="T1110 Brute Force",
                host=events[0].get("host"),
                when=events[0]["timestamp"],
                summary=f"{len(events)} failed logons for '{user}' from {src_ip}.",
                evidence=events[:3] + [{"...": f"{len(events)-3} more failures"}],
            ))
    return findings


def detect_encoded_powershell(sysmon):
    """T1059.001 - PowerShell with an encoded/hidden command.

    Attackers hide payloads by base64-encoding them and passing -enc, often
    with -w hidden. Legitimate admin scripts rarely do this.
    """
    findings = []
    suspicious_flags = ["-enc", "-encodedcommand", "-w hidden", "-nop", "frombase64"]
    for r in sysmon:
        if r["event_id"] != 1:
            continue
        cmd = (r.get("command_line") or "").lower()
        if r.get("image", "").lower().endswith("powershell.exe") and \
                any(flag in cmd for flag in suspicious_flags):
            findings.append(Finding(
                title="Suspicious encoded PowerShell execution",
                severity="High",
                mitre="T1059.001 Command and Scripting Interpreter: PowerShell",
                host=r.get("host"),
                when=r["timestamp"],
                summary="PowerShell ran a hidden, base64-encoded command "
                        "(classic download/execute cradle).",
                evidence=[r],
            ))
    return findings


def detect_lsass_access(sysmon):
    """T1003.001 - Credential dumping via LSASS memory access.

    LSASS holds credentials in memory. A non-system process opening LSASS with
    read access is the hallmark of tools like Mimikatz.
    """
    findings = []
    # Access masks commonly requested by credential-dumping tools.
    suspicious_access = {"0x1010", "0x1410", "0x1438", "0x143a", "0x1fffff"}
    for r in sysmon:
        if r["event_id"] != 10:
            continue
        if r.get("target_image", "").lower().endswith("lsass.exe") and \
                r.get("granted_access", "").lower() in suspicious_access:
            findings.append(Finding(
                title="Credential dumping: LSASS memory access",
                severity="Critical",
                mitre="T1003.001 OS Credential Dumping: LSASS Memory",
                host=r.get("host"),
                when=r["timestamp"],
                summary=f"{r.get('source_image')} opened lsass.exe with access "
                        f"{r.get('granted_access')} - likely credential theft.",
                evidence=[r],
            ))
    return findings


def detect_lateral_movement(security, sysmon):
    """T1021.002 - Lateral movement (PsExec / remote service install).

    PsExec creates a service named PSEXESVC on the target. A 7045 'service
    installed' event whose source is an internal host is a strong signal,
    especially right after a credential-theft event.
    """
    findings = []
    for r in security:
        if r["event_id"] == 7045 and "psexe" in (r.get("service_name", "").lower()):
            findings.append(Finding(
                title="Lateral movement via PsExec",
                severity="High",
                mitre="T1021.002 Remote Services: SMB/Windows Admin Shares",
                host=r.get("host"),
                when=r["timestamp"],
                summary=f"PsExec service '{r.get('service_name')}' installed on "
                        f"{r.get('host')} from internal host {r.get('src_ip')}.",
                evidence=[r],
            ))
    return findings


def detect_scheduled_task_persistence(security):
    """T1053.005 - Persistence via a scheduled task.

    A scheduled task (event 4698) that launches something out of a Temp
    directory is almost never legitimate.
    """
    findings = []
    for r in security:
        if r["event_id"] == 4698:
            cmd = (r.get("task_command") or "").lower()
            if "\\temp\\" in cmd or "appdata" in cmd:
                findings.append(Finding(
                    title="Persistence via scheduled task",
                    severity="High",
                    mitre="T1053.005 Scheduled Task/Job: Scheduled Task",
                    host=r.get("host"),
                    when=r["timestamp"],
                    summary=f"Scheduled task '{r.get('task_name')}' runs "
                            f"{r.get('task_command')} - persistence mechanism.",
                    evidence=[r],
                ))
    return findings


def detect_c2_beaconing(sysmon):
    """T1071.001 - C2 beaconing detected by timing analysis.

    Malware "beacons" home on a timer. Humans and normal apps connect at
    irregular times; automated beacons connect at near-constant intervals.
    We group outbound connections by (host, destination) and measure how
    regular the gaps between them are. Very low standard deviation = beacon.

    This is the most "data analysis"-flavoured detection in the lab.
    """
    findings = []
    conns = defaultdict(list)
    for r in sysmon:
        if r["event_id"] == 3:  # network connection
            conns[(r.get("host"), r.get("dest_ip"), r.get("dest_port"))].append(r)

    for (host, dest_ip, dest_port), events in conns.items():
        if len(events) < BEACON_MIN_CONNECTIONS:
            continue

        times = sorted(parse_time(e["timestamp"]) for e in events)
        gaps = [(times[i + 1] - times[i]).total_seconds() for i in range(len(times) - 1)]
        if not gaps:
            continue

        avg = mean(gaps)
        spread = pstdev(gaps) if len(gaps) > 1 else 0.0

        # Low spread relative to the interval = machine-like regularity.
        if spread <= BEACON_MAX_STDDEV_SECONDS:
            findings.append(Finding(
                title="Command-and-control beaconing",
                severity="Critical",
                mitre="T1071.001 Application Layer Protocol: Web Protocols",
                host=host,
                when=events[0]["timestamp"],
                summary=(
                    f"{len(events)} outbound connections to {dest_ip}:{dest_port} "
                    f"at a regular ~{avg:.0f}s interval (jitter {spread:.1f}s). "
                    f"Strong indicator of an automated C2 implant."
                ),
                evidence=events[:3] + [{"...": f"{len(events)-3} more beacons"}],
            ))
    return findings


# ===========================================================================
# Reporting
# ===========================================================================

SEVERITY_ORDER = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}


def render_report(findings):
    """Build a readable Markdown report from the findings."""
    findings = sorted(findings, key=lambda f: (SEVERITY_ORDER.get(f.severity, 9), f.when))

    lines = []
    lines.append("# SOC Detection Lab - Findings Report")
    lines.append("")
    lines.append(f"_Generated by `analysis/detect.py`. Total findings: "
                 f"**{len(findings)}**._")
    lines.append("")

    # Quick severity tally.
    tally = defaultdict(int)
    for f in findings:
        tally[f.severity] += 1
    tally_str = ", ".join(f"{tally[s]} {s}" for s in
                          ["Critical", "High", "Medium", "Low"] if tally[s])
    lines.append(f"**Severity summary:** {tally_str}")
    lines.append("")
    lines.append("---")
    lines.append("")

    for i, f in enumerate(findings, 1):
        lines.append(f"## {i}. {f.title}  `[{f.severity}]`")
        lines.append("")
        lines.append(f"- **MITRE ATT&CK:** {f.mitre}")
        lines.append(f"- **Host:** {f.host}")
        lines.append(f"- **When:** {f.when}")
        lines.append(f"- **Analysis:** {f.summary}")
        lines.append("")
        lines.append("<details><summary>Evidence (raw log records)</summary>")
        lines.append("")
        lines.append("```json")
        for ev in f.evidence:
            lines.append(json.dumps(ev))
        lines.append("```")
        lines.append("")
        lines.append("</details>")
        lines.append("")

    return "\n".join(lines)


def main():
    security = load_jsonl(os.path.join(LOG_DIR, "security.jsonl"))
    sysmon = load_jsonl(os.path.join(LOG_DIR, "sysmon.jsonl"))

    print(f"Loaded {len(security)} Security events and {len(sysmon)} Sysmon events.")
    print("Running detections...\n")

    findings = []
    findings += detect_bruteforce(security)
    findings += detect_encoded_powershell(sysmon)
    findings += detect_lsass_access(sysmon)
    findings += detect_lateral_movement(security, sysmon)
    findings += detect_scheduled_task_persistence(security)
    findings += detect_c2_beaconing(sysmon)

    # Print a concise summary to the console.
    findings_sorted = sorted(
        findings, key=lambda f: (SEVERITY_ORDER.get(f.severity, 9), f.when)
    )
    for f in findings_sorted:
        print(f"  [{f.severity:8}] {f.when}  {f.title}  ({f.host})")
    print(f"\nTotal findings: {len(findings)}")

    # Write the full Markdown report and a machine-readable JSON version.
    os.makedirs(REPORT_DIR, exist_ok=True)
    with open(os.path.join(REPORT_DIR, "findings.md"), "w", encoding="utf-8") as f:
        f.write(render_report(findings))
    with open(os.path.join(REPORT_DIR, "findings.json"), "w", encoding="utf-8") as f:
        json.dump([fd.to_dict() for fd in findings_sorted], f, indent=2)

    print(f"\nReports written to:\n  reports/findings.md\n  reports/findings.json")


if __name__ == "__main__":
    main()
