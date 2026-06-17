# Investigation Writeup

This is how each stage of the attack was found in the logs — the reasoning, not
just the result. It mirrors how a SOC analyst triages an alert and pivots
through the data.

---

## 1. "Why are there so many failed logons overnight?"

Scanning the Security log, a burst of **Event ID 4625 (failed logon)** stands
out at 02:14 — dozens of them, all for `administrator`, all logon type **10
(RDP)**, all from the same external IP `203.0.113.66`.

A few failed logons are normal (people fumble passwords). The tell here is the
**volume from a single source against a single account**, and the **time of
day**. Grouping 4625 events by `(source IP, target account)` and counting them
makes this obvious — that's exactly what `detect_bruteforce` does.

**Pivot:** did any of those guesses succeed? Searching for a **4624 (success)**
for `administrator` from the same IP returns a hit at **02:31**. That turns a
"brute-force attempt" into a "**confirmed account compromise**" — severity goes
from High to Critical.

## 2. "What did they do once they were in?"

With the compromise time (02:31) and host (`WS01`) known, the next step is to
look at process activity on `WS01` just after. In Sysmon **Event ID 1 (process
creation)**, a PowerShell command appears at 02:35:

```
powershell.exe -nop -w hidden -enc SQBFAFgAKABOAGUAdwAt...
```

`-w hidden` (hidden window) + `-enc` (base64-encoded command) is a textbook
obfuscated payload. `detect_encoded_powershell` flags PowerShell whose command
line contains those markers.

## 3. "Did they steal credentials?"

Shortly after (02:38), Sysmon **Event ID 10 (process access)** shows a binary
from `...\Temp\m.exe` opening **`lsass.exe`** with access mask `0x1410`. LSASS
holds credentials in memory, so a random Temp executable reading it is a strong
credential-dumping signal (the technique used by Mimikatz). `detect_lsass_access`
matches non-system processes touching LSASS with risky access rights.

## 4. "Did the attack spread?"

At 02:45, `FILESRV01` logs **Event ID 7045 (service installed)** for a service
named **`PSEXESVC`**, sourced from `WS01`'s internal IP, immediately followed by
a **network logon (4624, type 3)** for `administrator`. `PSEXESVC` is the
service PsExec creates on a remote target — clear evidence the attacker used the
stolen admin credentials to move from `WS01` to `FILESRV01`.

## 5. "How are they staying persistent?"

At 02:52, **Event ID 4698 (scheduled task created)** shows a new task
`\Microsoft\Windows\Updater` that launches `...\Temp\beacon.exe`. A scheduled
task pointing at a Temp directory is almost never legitimate —
`detect_scheduled_task_persistence` flags exactly this.

## 6. "Is anything calling out to the internet?"

Finally, from 03:00 onward, Sysmon **Event ID 3 (network connection)** shows the
`beacon.exe` process connecting to `203.0.113.66:443` over and over — roughly
**every 60 seconds**. No single connection is suspicious, but the **regularity**
is. `detect_c2_beaconing` computes the time gaps between connections and flags
the destination because the standard deviation of the gaps is tiny (machine-like
timing), unlike the irregular timing of human web browsing.

---

## Outcome

Six findings, three of them Critical, reconstructing a complete intrusion from
initial access to command-and-control — all while ignoring the hundreds of
benign events around them (including 15 ordinary failed logons and 60 normal
outbound web connections that did **not** trigger false positives).

See [`../reports/sample-incident-report.md`](../reports/sample-incident-report.md)
for the formal writeup, and `../reports/findings.md` for the auto-generated
evidence.
