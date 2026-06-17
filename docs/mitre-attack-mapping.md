# MITRE ATT&CK Mapping

[MITRE ATT&CK](https://attack.mitre.org/) is the framework security teams use to
describe attacker behavior in a common language. Every stage of this lab's
intrusion is mapped below to its technique, the log evidence, and the detection
that catches it.

| Tactic | Technique | ID | Log evidence | Detection |
|--------|-----------|----|--------------|-----------|
| Credential Access / Initial Access | Brute Force | [T1110](https://attack.mitre.org/techniques/T1110/) | 42 × Event 4625 (logon type 10) from one IP | `detect_bruteforce` + `rdp_bruteforce_success.yml` |
| Initial Access / Defense Evasion | Valid Accounts | [T1078](https://attack.mitre.org/techniques/T1078/) | Event 4624 success from the brute-force IP | `detect_bruteforce` (correlation step) |
| Execution | PowerShell | [T1059.001](https://attack.mitre.org/techniques/T1059/001/) | Sysmon 1: `powershell.exe -w hidden -enc ...` | `detect_encoded_powershell` + `suspicious_powershell_encoded.yml` |
| Credential Access | LSASS Memory Dumping | [T1003.001](https://attack.mitre.org/techniques/T1003/001/) | Sysmon 10: process opens `lsass.exe`, access `0x1410` | `detect_lsass_access` + `lsass_credential_dumping.yml` |
| Lateral Movement | Remote Services (SMB/Admin Shares) | [T1021.002](https://attack.mitre.org/techniques/T1021/002/) | Event 7045: `PSEXESVC` service installed | `detect_lateral_movement` + `lateral_movement_psexec.yml` |
| Persistence | Scheduled Task | [T1053.005](https://attack.mitre.org/techniques/T1053/005/) | Event 4698: task runs binary from `Temp` | `detect_scheduled_task_persistence` + `scheduled_task_persistence.yml` |
| Command and Control | Web Protocols | [T1071.001](https://attack.mitre.org/techniques/T1071/001/) | Sysmon 3: regular beacons to external IP:443 | `detect_c2_beaconing` + `c2_beaconing.yml` |

## Coverage summary

This lab demonstrates detection coverage across **7 ATT&CK techniques** spanning
**6 tactics**: Initial Access, Execution, Credential Access, Lateral Movement,
Persistence, and Command and Control — i.e. an end-to-end intrusion chain.

## How to talk about this in an interview

> "I mapped a full intrusion to MITRE ATT&CK and built a detection for each
> technique. The trickiest was C2 beaconing — a static signature wouldn't work,
> so I did timing analysis on outbound connections and flagged the ones with
> machine-like regularity (low jitter), which separated the implant from normal
> web traffic."
