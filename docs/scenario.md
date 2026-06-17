# Scenario: Intrusion at "Northwind Finance"

> This is the fictional story behind the logs in this lab. It is written the
> way a SOC analyst would reconstruct events *after* investigating — but the
> detections in `analysis/detect.py` are what actually surface each step.

## The environment

A small corporate network being monitored by the SOC:

| Host | Role | IP |
|------|------|----|
| `WS01` | Finance workstation (patient zero) | 10.0.0.21 |
| `FILESRV01` | File server | 10.0.0.15 |
| `DC01` | Domain controller | 10.0.0.10 |

Normal users: `jdoe`, `asmith`, `bwong`, `mgarcia`, `klee`.
External attacker IP: `203.0.113.66` (a reserved documentation address).

Logs are collected from two sources:
- **Windows Security log** — logons, service installs, scheduled tasks.
- **Sysmon** — process creation, network connections, and process access.

## Timeline of the attack (2026-06-15)

**02:14 — Brute force begins (T1110).**
The attacker points an RDP password-guessing tool at `WS01`, targeting the
`administrator` account. Over ~17 minutes, **42 failed logons** (Event ID 4625,
logon type 10 = RDP) arrive from `203.0.113.66`. This happens in the middle of
the night, when no legitimate admin is working.

**02:31 — Initial access (T1078).**
One guess works. A **successful logon** (Event ID 4624) for `administrator`
appears from the same attacker IP. The attacker is now inside `WS01`.

**02:35 — Execution (T1059.001).**
The attacker launches **PowerShell with a hidden, base64-encoded command**
(`-nop -w hidden -enc ...`) — a download cradle to pull in more tooling. Sysmon
Event ID 1 records the suspicious command line.

**02:38 — Credential theft (T1003.001).**
A binary dropped in `...\Temp\m.exe` **opens `lsass.exe`** with read access
(Sysmon Event ID 10, GrantedAccess `0x1410`). This is how tools like Mimikatz
scrape passwords and hashes from memory. The attacker now has more credentials.

**02:45 — Lateral movement (T1021.002).**
Using the stolen admin credentials, the attacker runs **PsExec** against
`FILESRV01`. The target logs a new service install — `PSEXESVC` (Event ID 7045)
— and a network logon (4624, logon type 3) sourced from `WS01`. The intrusion
has spread to a second machine.

**02:52 — Persistence (T1053.005).**
The attacker creates a **scheduled task** named `\Microsoft\Windows\Updater`
(Event ID 4698) that runs `...\Temp\beacon.exe`. Now the implant survives a
reboot.

**03:00 onward — Command and control (T1071.001).**
The implant **beacons home** to `203.0.113.66:443` roughly every 60 seconds.
Individually each connection looks ordinary; it's the *machine-like regularity*
that gives it away. The timing analysis in `detect.py` flags it.

## The defender's job

Buried in this timeline are only a handful of malicious events — surrounded by
**hundreds of normal logons, processes, and web requests**. The challenge (and
the point of the lab) is to write detections that find the attack **without**
drowning in false positives. See
[`investigation-writeup.md`](investigation-writeup.md) for how each step was
detected.
