"""
generate_logs.py
================
Creates the sample log files used by this lab:

    logs/security.jsonl   -> Windows Security event log (logon events, etc.)
    logs/sysmon.jsonl     -> Sysmon event log (process, network, lsass access)

The logs contain a lot of NORMAL activity ("noise") with a single multi-stage
intrusion hidden inside it. detect.py then has to find the attack in the noise,
the same way a real SOC analyst would.

Everything here is SYNTHETIC. No real systems, accounts, or IPs are involved.
The output is deterministic (fixed random seed) so the committed logs always
match, and anyone who clones the repo can reproduce them exactly.

Run:  python analysis/generate_logs.py
"""

import json
import os
import random
from datetime import datetime, timedelta

# Make the data reproducible: same seed -> same logs every time.
random.seed(1337)

# ---------------------------------------------------------------------------
# Environment we are pretending to monitor (all fictional / RFC-5737 test IPs)
# ---------------------------------------------------------------------------
ATTACKER_IP = "203.0.113.66"          # external attacker (TEST-NET-3, safe to use)
WS01 = {"host": "WS01", "ip": "10.0.0.21"}     # finance workstation (patient zero)
FILESRV01 = {"host": "FILESRV01", "ip": "10.0.0.15"}  # file server (lateral target)
DC01 = {"host": "DC01", "ip": "10.0.0.10"}     # domain controller

NORMAL_USERS = ["jdoe", "asmith", "bwong", "mgarcia", "klee"]
INTERNAL_IPS = ["10.0.0.31", "10.0.0.42", "10.0.0.55", "10.0.0.61"]

# Base date for the whole scenario.
DAY = datetime(2026, 6, 15)

security_events = []
sysmon_events = []


def ts(dt: datetime) -> str:
    """Format a datetime the way Windows logs typically show it (ISO 8601)."""
    return dt.strftime("%Y-%m-%dT%H:%M:%S")


def sec(dt, event_id, **fields):
    """Append one Windows Security log record."""
    rec = {"timestamp": ts(dt), "channel": "Security", "event_id": event_id}
    rec.update(fields)
    security_events.append(rec)


def sys(dt, event_id, **fields):
    """Append one Sysmon log record."""
    rec = {
        "timestamp": ts(dt),
        "channel": "Microsoft-Windows-Sysmon/Operational",
        "event_id": event_id,
    }
    rec.update(fields)
    sysmon_events.append(rec)


# ===========================================================================
# 1. NORMAL BACKGROUND ACTIVITY (the "noise")
#    Spread ordinary logons and processes across the working day so the
#    attack does not stick out trivially.
# ===========================================================================
def generate_normal_activity():
    # Routine successful logons throughout the day on various hosts.
    for _ in range(120):
        when = DAY + timedelta(
            hours=random.randint(8, 18),
            minutes=random.randint(0, 59),
            seconds=random.randint(0, 59),
        )
        user = random.choice(NORMAL_USERS)
        host = random.choice([WS01, FILESRV01, DC01])
        sec(
            when,
            4624,  # An account was successfully logged on
            target_user=user,
            logon_type=random.choice([2, 3, 7]),  # interactive / network / unlock
            src_ip=random.choice(INTERNAL_IPS),
            host=host["host"],
            status="success",
        )

    # A few harmless typo'd passwords (isolated failed logons, NOT a brute force).
    for _ in range(15):
        when = DAY + timedelta(
            hours=random.randint(8, 18),
            minutes=random.randint(0, 59),
            seconds=random.randint(0, 59),
        )
        sec(
            when,
            4625,  # An account failed to log on
            target_user=random.choice(NORMAL_USERS),
            logon_type=2,
            src_ip=random.choice(INTERNAL_IPS),
            host=WS01["host"],
            status="failed",
        )

    # Normal everyday processes so the malicious ones must be picked out.
    benign = [
        ("C:\\Program Files\\Microsoft Office\\OUTLOOK.EXE", ""),
        ("C:\\Windows\\System32\\notepad.exe", ""),
        ("C:\\Program Files\\Google\\Chrome\\chrome.exe", "--profile-directory=Default"),
        ("C:\\Windows\\System32\\svchost.exe", "-k netsvcs"),
        ("C:\\Program Files\\Microsoft Office\\EXCEL.EXE", ""),
    ]
    for _ in range(80):
        when = DAY + timedelta(
            hours=random.randint(8, 18),
            minutes=random.randint(0, 59),
            seconds=random.randint(0, 59),
        )
        image, args = random.choice(benign)
        host = random.choice([WS01, FILESRV01])
        sys(
            when,
            1,  # Sysmon: process creation
            host=host["host"],
            user=random.choice(NORMAL_USERS),
            image=image,
            command_line=f"{image} {args}".strip(),
            parent_image="C:\\Windows\\explorer.exe",
        )

    # Normal outbound web traffic to legitimate destinations.
    for _ in range(60):
        when = DAY + timedelta(
            hours=random.randint(8, 18),
            minutes=random.randint(0, 59),
            seconds=random.randint(0, 59),
        )
        sys(
            when,
            3,  # Sysmon: network connection
            host=random.choice([WS01, FILESRV01])["host"],
            user=random.choice(NORMAL_USERS),
            image="C:\\Program Files\\Google\\Chrome\\chrome.exe",
            dest_ip=random.choice(["142.250.72.14", "13.107.42.14", "151.101.0.81"]),
            dest_port=443,
            protocol="tcp",
        )


# ===========================================================================
# 2. THE INTRUSION (the signal hidden in the noise)
#    A coherent, staged attack mapped to MITRE ATT&CK.
# ===========================================================================
def generate_attack():
    # --- Stage 1: RDP brute force --- MITRE T1110 (Brute Force) ----------
    # Dozens of failed logons for "administrator" from one external IP,
    # in the middle of the night, hammering the RDP service (logon type 10).
    start = DAY + timedelta(hours=2, minutes=14)
    for i in range(42):
        sec(
            start + timedelta(seconds=i * 12),
            4625,
            target_user="administrator",
            logon_type=10,  # RemoteInteractive (RDP)
            src_ip=ATTACKER_IP,
            host=WS01["host"],
            status="failed",
        )

    # --- Stage 2: Successful login --- MITRE T1078 (Valid Accounts) ------
    # The guessing finally works: a successful RDP logon from the SAME IP.
    success_time = start + timedelta(minutes=17)
    sec(
        success_time,
        4624,
        target_user="administrator",
        logon_type=10,
        src_ip=ATTACKER_IP,
        host=WS01["host"],
        status="success",
    )

    # --- Stage 3: Malicious PowerShell --- MITRE T1059.001 ---------------
    # Base64-encoded ("-enc") PowerShell download cradle = classic red flag.
    sys(
        success_time + timedelta(minutes=4),
        1,
        host=WS01["host"],
        user="administrator",
        image="C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        command_line=(
            "powershell.exe -nop -w hidden -enc "
            "SQBFAFgAKABOAGUAdwAtAE8AYgBqAGUAYwB0ACAATgBlAHQALgBXAGUAYgBD"
        ),
        parent_image="C:\\Windows\\System32\\cmd.exe",
    )

    # --- Stage 4: Credential dumping --- MITRE T1003.001 (LSASS) ---------
    # A non-standard process opens LSASS memory with high access rights:
    # the signature of credential theft tools like Mimikatz.
    sys(
        success_time + timedelta(minutes=7),
        10,  # Sysmon: process accessed another process
        host=WS01["host"],
        user="administrator",
        source_image="C:\\Users\\administrator\\AppData\\Local\\Temp\\m.exe",
        target_image="C:\\Windows\\System32\\lsass.exe",
        granted_access="0x1410",  # PROCESS_VM_READ | QUERY_INFORMATION
    )

    # --- Stage 5: Lateral movement --- MITRE T1021 (Remote Services) -----
    # Stolen admin creds used to reach the file server. PsExec drops a
    # service (Security event 7045) and a network logon (type 3) appears.
    lm_time = success_time + timedelta(minutes=14)
    sys(
        lm_time,
        1,
        host=WS01["host"],
        user="administrator",
        image="C:\\Windows\\System32\\PsExec.exe",
        command_line="PsExec.exe \\\\FILESRV01 -s cmd.exe",
        parent_image="C:\\Windows\\System32\\cmd.exe",
    )
    sec(
        lm_time + timedelta(seconds=8),
        7045,  # A new service was installed
        host=FILESRV01["host"],
        service_name="PSEXESVC",
        service_file="C:\\Windows\\PSEXESVC.exe",
        src_ip=WS01["ip"],
    )
    sec(
        lm_time + timedelta(seconds=10),
        4624,
        target_user="administrator",
        logon_type=3,  # network logon
        src_ip=WS01["ip"],
        host=FILESRV01["host"],
        status="success",
    )

    # --- Stage 6: Persistence --- MITRE T1053.005 (Scheduled Task) -------
    # The attacker creates a scheduled task so they survive a reboot.
    persist_time = success_time + timedelta(minutes=21)
    sec(
        persist_time,
        4698,  # A scheduled task was created
        host=WS01["host"],
        target_user="administrator",
        task_name="\\Microsoft\\Windows\\Updater",
        task_command="C:\\Users\\administrator\\AppData\\Local\\Temp\\beacon.exe",
    )

    # --- Stage 7: C2 beaconing --- MITRE T1071.001 (Web C2) --------------
    # The implant "phones home" to the attacker at a very regular interval
    # (every 60s, low jitter). That regularity is what detect.py looks for.
    beacon_start = success_time + timedelta(minutes=30)
    for i in range(25):
        jitter = random.randint(-2, 2)  # tiny jitter, still very regular
        sys(
            beacon_start + timedelta(seconds=i * 60 + jitter),
            3,
            host=WS01["host"],
            user="administrator",
            image="C:\\Users\\administrator\\AppData\\Local\\Temp\\beacon.exe",
            dest_ip=ATTACKER_IP,
            dest_port=443,
            protocol="tcp",
        )


def main():
    generate_normal_activity()
    generate_attack()

    # Sort each log by time so it looks like a real, chronological log file.
    security_events.sort(key=lambda r: r["timestamp"])
    sysmon_events.sort(key=lambda r: r["timestamp"])

    out_dir = os.path.join(os.path.dirname(__file__), "..", "logs")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)

    # JSON Lines format: one JSON object per line. Easy to read AND to parse.
    with open(os.path.join(out_dir, "security.jsonl"), "w", encoding="utf-8") as f:
        for rec in security_events:
            f.write(json.dumps(rec) + "\n")

    with open(os.path.join(out_dir, "sysmon.jsonl"), "w", encoding="utf-8") as f:
        for rec in sysmon_events:
            f.write(json.dumps(rec) + "\n")

    print(f"Wrote {len(security_events)} Security events  -> logs/security.jsonl")
    print(f"Wrote {len(sysmon_events)} Sysmon events    -> logs/sysmon.jsonl")


if __name__ == "__main__":
    main()
