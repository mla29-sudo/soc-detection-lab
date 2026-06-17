# Incident Report — Account Compromise & Lateral Movement on WS01

| Field | Value |
|-------|-------|
| Incident ID | IR-2026-0615-01 |
| Date detected | 2026-06-15 |
| Severity | **Critical** |
| Status | Contained (lab exercise) |
| Affected hosts | WS01 (10.0.0.21), FILESRV01 (10.0.0.15) |
| Affected account | `administrator` |
| Source of attack | 203.0.113.66 (external) |

## Executive summary

An external attacker brute-forced the `administrator` account over RDP on the
finance workstation **WS01**, gained access at **02:31**, executed an obfuscated
PowerShell payload, dumped credentials from memory, and used those credentials
to move laterally to the file server **FILESRV01**. The attacker established
persistence via a scheduled task and set up command-and-control beaconing to an
external server. The full intrusion took roughly **50 minutes** from first
attempt to active C2.

## Timeline

| Time (UTC) | Event | ATT&CK |
|------------|-------|--------|
| 02:14 | RDP brute force begins against `administrator` on WS01 (42 attempts) | T1110 |
| 02:31 | Successful logon — account compromised | T1078 |
| 02:35 | Hidden encoded PowerShell executed | T1059.001 |
| 02:38 | LSASS memory accessed (credential dumping) | T1003.001 |
| 02:45 | PsExec lateral movement to FILESRV01 | T1021.002 |
| 02:52 | Scheduled task `Updater` created for persistence | T1053.005 |
| 03:00+ | Regular C2 beaconing to 203.0.113.66:443 | T1071.001 |

## Impact

- The `administrator` account and at least one additional set of credentials
  (dumped from LSASS) must be considered **compromised**.
- Two hosts (WS01, FILESRV01) are confirmed affected; the file server's data
  should be treated as potentially accessed.

## Recommended remediation

1. **Isolate** WS01 and FILESRV01 from the network.
2. **Reset** the `administrator` password and any credentials that were valid on
   WS01; rotate Kerberos/krbtgt if domain admin exposure is suspected.
3. **Remove** the scheduled task `\Microsoft\Windows\Updater` and the
   `beacon.exe` / `m.exe` artifacts from Temp.
4. **Block** the external IP 203.0.113.66 at the firewall and hunt for other
   hosts connecting to it.
5. **Rebuild** affected hosts from a known-good image where feasible.

## Preventive recommendations

- Restrict RDP exposure (VPN/MFA, network-level authentication, account lockout
  thresholds).
- Enable LSASS protection (Credential Guard / RunAsPPL).
- Alert on the detections in this lab (see `detections/sigma/`).

---
*Lab exercise. All data is synthetic.*
