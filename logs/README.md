# Log Reference

The logs in this folder are **synthetic** and stored as **JSON Lines** (one JSON
object per line) so they are easy to read by eye and trivial to parse in code.

- `security.jsonl` — Windows **Security** event log
- `sysmon.jsonl` — **Sysmon** (System Monitor) event log

Regenerate them anytime with `python ../analysis/generate_logs.py`.

## Event IDs used in this lab

### Windows Security log
| Event ID | Meaning | Why it matters |
|----------|---------|----------------|
| 4624 | An account was **successfully** logged on | Confirms access; `LogonType` shows how (2 = interactive, 3 = network, 10 = RDP) |
| 4625 | An account **failed** to log on | Many in a row = brute force |
| 4698 | A **scheduled task** was created | Common persistence mechanism |
| 7045 | A **new service** was installed | PsExec and other lateral-movement tools install services |

### Sysmon log
| Event ID | Meaning | Why it matters |
|----------|---------|----------------|
| 1 | **Process creation** | Shows command lines — reveals malicious tooling |
| 3 | **Network connection** | Reveals C2 / beaconing traffic |
| 10 | **Process accessed another process** | Reveals credential dumping (e.g. reading `lsass.exe`) |

## Common Logon Types (Event 4624 / 4625)
| Type | Meaning |
|------|---------|
| 2 | Interactive (someone at the keyboard) |
| 3 | Network (e.g. accessing a share, PsExec) |
| 7 | Unlock (workstation unlocked) |
| 10 | RemoteInteractive (**RDP**) |

> These IDs and meanings come from standard Windows / Sysmon logging. The
> *values* in these files are fabricated for the lab.
