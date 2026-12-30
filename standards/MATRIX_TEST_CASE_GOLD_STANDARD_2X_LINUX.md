# Matrix Gen 2 2.x (Linux) Test Case Gold Standard

> TestFlow authoring reference. For publishing, follow [AGENTS.md](../AGENTS.md)
> and the [browser import workflow](../.devin/skills/xray-csv-import/SKILL.md)
> instead of legacy script or API instructions in this reference.

**Manual tests are UI-first.** Use one tester action and a visible result per
step. Linux commands, logs, service checks, configuration and API examples are
references only. Include engineering actions only when explicitly requested or
when the workflow cannot be performed or verified through the UI. Label the
minimum necessary step "(Engineering verification)" and explain why in coverage
notes. This rule takes precedence over technical examples throughout this guide.

**Platform:** Yocto Linux (single ELO PC)
**Version:** MG2 2.x
**Last Updated:** August 7, 2026
**Purpose:** Single source of truth for creating and updating Matrix Gen 2 2.x (Linux) test cases

**Note:** This file is the 2.x/Linux-specific counterpart to `MATRIX_TEST_CASE_GOLD_STANDARD_1X_WINDOWS.md`.
MG2 2.x replaced the dual-Windows-PC architecture with a single Yocto Linux ELO PC running
systemd services, a new NMS 2.0 (GraphQL/WebSocket) stack, and a Matrix Admin App for
configuration — none of the 1.x Windows-service/dual-touchscreen guidance applies here.

---

## Table of Contents
1. [System Architecture](#system-architecture)
2. [Matrix Admin App](#matrix-admin-app)
3. [Test Case Structure](#test-case-structure)
4. [BDD Format Guidelines](#bdd-format-guidelines)
5. [Test Steps Requirements](#test-steps-requirements)
6. [CSV Format Rules](#csv-format-rules)
7. [User Account Workflows](#user-account-workflows)
8. [Configuration Files](#configuration-files)
9. [Expected Behaviors](#expected-behaviors)
10. [Cross-OR Bandwidth Admission](#cross-or-bandwidth-admission)
11. [Navigation Patterns](#navigation-patterns)
12. [Common Workflows](#common-workflows)
13. [Common Data & Placeholders](#common-data--placeholders)
14. [Common Mistakes to Avoid](#common-mistakes-to-avoid)
15. [Platform-Specific Notes](#platform-specific-notes)

---

## System Architecture

### Single PC Architecture
- **ELO PC**: Runs all services (matrix-api, barco-nms, matrix-app, matrix-admin-app)
- **Linux-based**: Yocto Linux with systemd services
- **Electron applications**: matrix-app and matrix-admin-app deployed as .asar files
- **NMS 2.0**: Barco NMS with GraphQL/WebSocket API (replaces the REST-based NMS 1.x used on Windows/1.x)
- **No dual-touchscreen/Primary-Secondary split** — there is one PC and one UI surface per room; do not write dual-PC sync steps for 2.x

### Services (systemd)
- **matrix-api**: Node.js service, port 8443
- **barco-nms**: Java service, NMS 2.0 (GraphQL/WebSocket)
- **matrix-app**: Electron application (kiosk mode)
- **matrix-admin-app**: Electron application (admin interface)
- **act-kiosk-redis-svc**: Backend broker for system services

### Matrix Admin App Access
- **Admin password**: Set via Matrix Admin App → Admin Password
- Used for: Accessing Matrix Admin App, system configuration, updates

### UI Terminology
**Correct Terms:**
- **Display tiles** (NOT "destination tiles")
- **Source tiles**
- **Routing tab** (default view)
- **Available tabs**: Displays, Speakers, Secondary, Streaming, Fixed
- **Source categories**: This Room, External

---

## Matrix Admin App

### Overview
Matrix Admin App is the **primary administrative interface** for MG2 2.x. It provides:
- System information and build details
- Software updates (SWU)
- Network configuration
- Date/Time settings
- System logs
- Admin password management
- **Room configuration** (primary method for room setup)

### Accessing Matrix Admin App
**Method (MG2 2.x):**
1. From matrix-app, tap Settings icon (gear icon, top-right)
2. Tap "Exit Kiosk Mode" button
3. Enter admin password when prompted
4. Matrix Admin App launches in full-screen kiosk mode

**Note:** "Exit Kiosk Mode" is the access method for Matrix Admin App on MG2 2.x Linux — this
replaced the older direct admin-password-prompt method. Do not confuse this with 1.x's
"Exit Kiosk Mode" which drops to a Windows desktop; on 2.x it launches the Admin App directly.

### Admin App Features

#### System Information
- View system build info
- View service versions (matrix-api, barco-nms, matrix-app)
- View hardware details

#### System Update
- Apply software updates (.swu files)
- Upload from USB drive
- Monitor update progress
- System reboots automatically after update

#### Networking
- Configure IP address (default: 192.168.1.110)
- Configure netmask (default: 24)
- Configure hostname (default: admin)
- Apply network settings via act-kiosk-redis-svc

#### Date/Time
- Set system date and time
- Configure timezone
- Enable/disable NTP

#### Logs
- View system logs (journalctl output)
- Filter by service (matrix-api, barco-nms, matrix-app)
- Export logs to USB

#### Admin Password
- Set or change admin password
- Password required for Matrix Admin App access

#### Room Configuration
**Primary method for configuring Matrix rooms:**
1. Insert USB drive with room configuration archive (.zip)
2. Navigate to Room Configuration
3. Click "Select File" and browse to USB drive
4. Select configuration archive
5. Review configuration preview (facility, room, devices)
6. Click "Apply Configuration"
7. Confirm in dialog
8. System applies configuration and restarts services
9. Configuration written to `/usr/lib/node_modules/matrix.api/matrix.api.config.json`

---

## Test Case Structure

### Required Sections (in order)

```markdown
# TC-XXX-###: Test Case Title

**Priority**: Blocker|Critical|Major|Minor|Idea
**Story**: [ACTMG2-####](Jira URL)
**Label**: MG2_FeatureLabel

---

## Feature
MG2_FeatureName

## Scenario
Brief description of what is being tested (1 sentence)

## Preconditions
- NMS 2.0 (NexxisOR-2.x) is running on the host
- matrix-api service is running and connected to NMS via GraphQL/WebSocket
- matrix-app is running on the ELO PC
- Include SSH access only for a required or explicitly requested engineering workflow.
- Include any prerequisite test cases

---

## BDD Format

**GIVEN** [initial state]
**WHEN** [action performed]
**THEN** [expected outcome]
**AND** [additional outcome if needed]

---

## Test Steps

### Phase 1: Precondition Verification
| Step | Action | Data | Expected Result |
|------|--------|------|-----------------|
| 1 | [Action] | [Data] | [Expected Result] |

### Phase 2: Execution
| Step | Action | Data | Expected Result |
|------|--------|------|-----------------|
| # | [Action] | [Data] | [Expected Result] |

### Phase 3: Verification
| Step | Action | Data | Expected Result |
|------|--------|------|-----------------|
| # | [Action] | [Data] | [Expected Result] |

---

## Expected Outcomes
1. **Outcome 1** — Description
2. **Outcome 2** — Description

---

## Notes
- Platform: NMS 2.0 / matrix-api-linux
- Known issues or workarounds
- Related test cases
```

---

## BDD Format Guidelines

### Rules (same discipline as 1.x)
1. **Maximum 4 statements total**: GIVEN, WHEN, THEN, and optionally one AND
2. **Combine actions** in WHEN instead of multiple WHEN/AND statements
3. **Combine outcomes** in THEN instead of multiple AND statements
4. **Keep it concise** — details belong in Test Steps tables, not BDD
5. Include NMS 2.0 / GraphQL context when relevant (e.g. "registered in NMS", "GraphQL query returns...")

### Examples

**Good:**
```gherkin
GIVEN all MNA devices registered to the OR are active in NMS and video routing is functional
WHEN the OR enclosure is powered down and then powered back on
THEN all MNA devices automatically re-register in NMS without manual intervention
AND video routing resumes normally across OR displays
```

**Bad (vague, no measurable outcome):**
```gherkin
GIVEN the system is running
WHEN I restart the service
THEN it works
```

**Bad (too verbose — combine into WHEN/THEN):**
```gherkin
GIVEN matrix-api is running
AND barco-nms is running
WHEN I edit the config file
AND I save the changes
AND I restart the service
THEN the change takes effect
AND no errors appear
AND the service stays up
```

---

## Test Steps Requirements

### Table Format
```markdown
| Step | Action | Data | Expected Result |
|------|--------|------|-----------------|
| 1 | In Wall Settings, tap Encoder. | | The list opens without displaying the on-screen keyboard. |
| 2 | Tap a different encoder. | Available alternate encoder | The selected name appears and the keyboard stays hidden. |
```

### Step Numbering
- Use sequential numbers (1, 2, 3...)
- Or use `#` for auto-numbering in Xray
- Group related steps into phases

### Action Column
- Start with an action verb (Tap, Select, Enter, etc.).
- Name the control as displayed in the UI.
- **Include ALL descriptive details about the action**: where, which OR, which tile, timing/coordination info ("simultaneously with step X") — same discipline as 1.x

### Data Column
- Include all variable data
- Use placeholders: `<MATRIX_IP>`, `<ROOM_NUMBER>`
- Specify exact commands when needed
- **NOT descriptions or qualifiers** — those belong in Action; when in doubt, put it in Action

### Expected Result Column
- Describe observable outcome
- Include timing requirements (e.g., "within 2 minutes")
- Specify error messages if applicable

---

## CSV Format Rules

### Header Row
```csv
Step,Action,Data,Expected Result
```
Use the same 4-column header (`Step,Action,Data,Expected Result`) as 1.x for consistency with
the Xray CSV import tooling in this repo (`scripts/xray_csv_batch_import.py`,
`scripts/Add-XrayStepsFromCSV.ps1`) — do not omit the Step column even though Xray can
auto-number, since the shared import scripts assume 4 columns.

### Data Rows
- Escape commas in text: `"Action with, comma"`
- Escape quotes: `"Text with ""quotes"""`
- Sequential step numbers, no sub-numbering

### Example
```csv
Step,Action,Data,Expected Result
1,"In Wall Settings, tap Encoder.",,The list opens without displaying the on-screen keyboard.
2,Tap a different encoder.,Available alternate encoder,The selected name appears and the keyboard stays hidden.
```

**Reminder:** Xray's own "From csv" import parser hard-fails on rows whose column count doesn't
match the header. Always quote any field containing a literal comma, and validate column counts
before importing — see `scripts/xray-csv-import` skill in this repo.

---

## User Account Workflows

### SSH Access
```bash
# Connect to OR 9 (example)
ssh -p 209 arthrex@10.101.44.155

# Password retrieved via:
sudo act-mfg-eeprom display
```

### Retrieving NMS Password
```bash
sudo act-mfg-eeprom display
```

### Accessing Matrix Admin App
1. From matrix-app, tap Settings icon
2. Tap "Exit Kiosk Mode"
3. Enter admin password
4. Matrix Admin App launches

### Setting Admin Password (First Time)
1. Access Matrix Admin App
2. Navigate to Admin Password
3. Enter new password
4. Confirm password
5. Click Save

---

## Configuration Files

### matrix.api.config.json (Primary Config)
**Location:** `/usr/lib/node_modules/matrix.api/matrix.api.config.json`

**Key Sections:**
- `apiServer.masterPairKey`: Operating Room PIN
- `apiServer.reconnectDelayMs`: WebSocket reconnect delay (NMS 2.0)
- `nms.baseUrl`: NMS 2.0 GraphQL endpoint
- `room.name`: Operating Room name

### matrix-app-config.json
**Location:** `/usr/lib/electron/matrix-app-config.json`

```json
{
  "MATRIX_BASE_URL": "http://localhost:8080"
}
```

### NMS Configuration
**Location:** `/etc/barco/nms/application.yml` and `/etc/barco/nms/application-user.yml`

**Key Settings:**
- `ip`: NMS server IP address
- Database configuration

### Editing Configuration Files
```bash
# SSH into ELO PC
ssh -p [200 + room#] arthrex@10.101.44.155

# Edit matrix.api.config.json
sudo nano /usr/lib/node_modules/matrix.api/matrix.api.config.json

# Save: Ctrl+O, Enter
# Exit: Ctrl+X

# Restart matrix-api service
sudo systemctl restart matrix-api

# Verify service status
systemctl status matrix-api
```

### Restarting Services
```bash
# Restart matrix-api
sudo systemctl restart matrix-api

# Restart barco-nms
sudo systemctl restart barco-nms

# Restart matrix-app and matrix-admin-app (compositor)
sudo act-kiosk-utils restart-compositor

# Check service status
systemctl status matrix-api
systemctl status barco-nms
```

---

## Expected Behaviors

### NMS 2.0 Reconnection
- **WebSocket reconnect**: Honors `reconnectDelayMs` configuration
- **Device recovery**: All MNA devices automatically re-register after NMS restart
- **Routing restoration**: Video routing resumes after reconnection

### Device Auto-Discovery
- **MNA-120, MNA-240, MNA-440**: Auto-discover after power cycle
- **Known Issue**: MNA-4x0 may require single device reboot after power cycle (Barco issue)

### Display Tile States
- **Active**: Blue border, shows video feed
- **Inactive**: Gray border, shows placeholder
- **Error**: Red border or orange "no video" overlay

### Network Behavior
- **Connection Lost**: Display "Connection Lost" overlay
- **Reconnection**: Auto-reconnect within 5 seconds
- **Timeout**: Show error after 30 seconds

---

## Cross-OR Bandwidth Admission

MG2 2.x introduced directional bandwidth admission control between switches (e.g. switch 1 →
switch 2), enforced per-OR by matrix-api-linux before a route is allowed. This has no 1.x
equivalent and needs its own testing pattern — see `TC-BW-001` through `TC-BW-008` in
`test-cases/matrix-2.0/` for worked examples.

### Key Behaviors
- **Reservations are process-local per matrix-api instance** — each OR's matrix-api makes its
  own admission decision from its own view of directional usage; there is a sibling-report sync
  window (roughly 1-3.5s) during which two different ORs on the same destination switch can each
  independently admit a route that, combined, oversubscribes the link.
- **Route key dedup**: rapidly repeating an identical route request (same source, same
  destination) is rejected as `ALREADY_CROSSING` and does not create a duplicate reservation.
- **Rejection behavior**: a route that would exceed the directional limit is rejected with a
  user-facing bandwidth notification; the destination tile remains blank (no partial/flickering
  route).
- **Oversubscription from cross-OR races is logged as a warning**, not silently absorbed — expect
  a log entry, not just enforcement of the *next* request.

### Testing Pattern for Cross-OR / Rapid-Routing Scenarios
```markdown
1. Establish known directional bandwidth usage on the switch pair under test (state it explicitly, e.g. "4 Gbps of a 40 Gbps limit")
2. Perform the routing action(s) under test — rapid burst, duplicate, or simultaneous cross-OR — with explicit timing/coordination language ("without pausing", "at the same moment")
3. Verify per-request outcome: which routes were admitted vs rejected
4. Verify the bandwidth notification (for rejections) or oversubscription warning (for cross-OR races) appears
```

**Reference:** `GET /api/bandwidth/snapshot` on the OR's matrix-api reports `usedMbps` and
`reservedMbps`. Only use this if explicitly requested or the workflow requires
proving an internal reservation state that is not observable in the UI.

---

## Navigation Patterns

### Matrix App Tab Navigation
```
Routing (default) → Displays → Speakers → Secondary → Streaming → Fixed
```

### Matrix Admin App Navigation
```
Admin App Home
├── System Information
├── System Update
├── Networking
├── Date/Time
├── Logs
├── Admin Password
└── Room Configuration
```

### Source Panel
```
This Room
├── Camera 1
├── Camera 2
└── Microphone 1

External
├── OR 2 - Camera 1
└── OR 3 - Camera 2
```

---

## Common Workflows

### Basic Routing Workflow
1. matrix-app launches on Routing tab
2. Locate source tile in "This Room" panel
3. Locate display tile in main area
4. Tap source tile, then tap display tile
5. Display tile shows video feed within 1 second
6. Verify routing via NMS Devices page

### NMS Device Verification Workflow
1. Open browser
2. Navigate to `https://<MATRIX_IP>:11000 + room#/nms-demonstrator-gui/index.html#/devices`
3. Verify all expected MNA devices are listed and active
4. Note device count and types (MNA-120, MNA-240, MNA-440, MNA-240-CCU)

### Software Update Workflow (via Matrix Admin App)
1. Insert USB drive with .swu file
2. Access Matrix Admin App
3. Navigate to System Update
4. Click "Select File"
5. Browse to USB drive and select .swu file
6. Click "Apply Update"
7. Confirm in dialog
8. Wait for update to complete (system reboots automatically)
9. Verify new version via System Information

### Software Update Workflow (via Web Interface)
1. Navigate to `https://<MATRIX_IP>:8080`
2. Drag and drop .swu file onto file explorer
3. Wait for update to complete (system reboots automatically)

### Room Configuration Workflow
1. Prepare room configuration archive (.zip) on USB drive
2. Insert USB drive into ELO PC
3. Access Matrix Admin App
4. Navigate to Room Configuration
5. Click "Select File"
6. Browse to USB drive and select configuration archive
7. Review configuration preview
8. Click "Apply Configuration"
9. Confirm in dialog
10. Wait for configuration to apply (services restart automatically)
11. Verify configuration via matrix-app

### Service Restart Workflow
```bash
# SSH into ELO PC
ssh -p [200 + room#] arthrex@10.101.44.155

# Restart matrix-api
sudo systemctl restart matrix-api

# Restart barco-nms
sudo systemctl restart barco-nms

# Restart matrix-app (compositor)
sudo act-kiosk-utils restart-compositor

# Verify services
systemctl status matrix-api
systemctl status barco-nms
```

### Log Collection Workflow
```bash
# View matrix-app logs
journalctl -t matrix-app

# View matrix-api logs
journalctl -u matrix-api

# View matrix-api file logs
tail -f /usr/lib/node_modules/matrix.api/logs/matrixq1.log

# View barco-nms logs
journalctl -u barco-nms

# Export logs
journalctl -u matrix-api > /tmp/matrix-api.log
```

---

## Common Data & Placeholders

### IP Addresses and Ports
- `<MATRIX_IP>`: ELO PC IP address (e.g., 10.4.9.12 for OR 9)
- `<ROOM_NUMBER>`: Operating room number (e.g., 9)
- `<SSH_PORT>`: `200 + <ROOM_NUMBER>` (e.g., 209 for OR 9)
- `<SWU_PORT>`: `300 + <ROOM_NUMBER>` (e.g., 309 for OR 9)
- `<API_PORT>`: `10000 + <ROOM_NUMBER>` (e.g., 10009 for OR 9)
- `<NMS_PORT>`: `11000 + <ROOM_NUMBER>` (e.g., 11009 for OR 9)
- `<ROUTER_IP>`: 10.101.44.155 (common router IP)

### Credentials
- `<ARTHREX_SSH_PASSWORD>`: Retrieved via `sudo act-mfg-eeprom display`
- `<MATRIX_ADMIN_PASSWORD>`: Set via Matrix Admin App
- `<ROOM_PASSCODE>`: Operating Room PIN for API access (e.g., "9999")

### File Paths (Linux)
- `/usr/lib/node_modules/matrix.api/matrix.api.config.json`: Matrix API config
- `/usr/lib/node_modules/matrix.api/logs/matrixq1.log`: Matrix API logs
- `/usr/lib/electron/matrix-app-config.json`: Matrix app config
- `/usr/share/matrix-app/matrix-app.asar`: Matrix app executable
- `/usr/share/matrix-admin-app/matrix-admin-app.asar`: Matrix Admin App executable
- `/etc/barco/nms/application.yml`: NMS main config
- `/etc/barco/nms/application-user.yml`: NMS user config

### Device Names
- **MNA-120**: Encoder/Decoder
- **MNA-240**: Display encoder
- **MNA-240-CCU**: Camera Control Unit encoder (embedded in AR-3200-0020)
- **MNA-440**: Encoder/Decoder
- **MNA-4x0**: Generic term for MNA-440 or MNA-420

### Timing Requirements
- **Routing sync**: Within 1 second
- **UI response**: Within 1 second
- **Network reconnect**: Within 5 seconds
- **Device auto-discovery**: Up to 2 minutes after power-on
- **WebSocket reconnect**: Honors `reconnectDelayMs` (configurable)
- **Cross-OR bandwidth sibling-report sync window**: ~1-3.5 seconds (see Cross-OR Bandwidth Admission)

### Common Test Data
```markdown
Bandwidth admission testing: state directional usage explicitly (e.g. "4 Gbps of a 40 Gbps limit"), source bandwidth (e.g. "14 Gbps"), and OR numbers (e.g. OR4, OR5) rather than vague amounts.
```

**Note:** For sources and displays, use generic language ("Select a source" / "Select a display")
rather than specific names unless the test is specifically about naming/labeling behavior.

---

## Common Mistakes to Avoid

### ❌ DON'T:
1. Write dual-PC/Primary-Secondary sync steps — there is only one ELO PC per room on 2.x
2. Reference Windows Services, `services.msc`, or Windows-style service management — 2.x uses `systemctl`
3. Assume NMS is REST-based — NMS 2.0 is GraphQL/WebSocket
4. Combine multiple actions in one step
5. Use vague language like "check the service" instead of `systemctl status <service>`
6. Use more than 4 BDD statements
7. Hardcode IP addresses, ports, or passwords without user instruction — use placeholders
8. Put detailed values/qualifiers in the Data column — they belong in Action
9. Say "destination tiles" (use "display tiles")
10. Assume bandwidth admission decisions are globally synchronized in real time — they are process-local per matrix-api instance with a sync delay
11. Skip explicit statement of starting bandwidth usage/limits when writing bandwidth admission test cases — the numbers matter for correctness of the scenario

### ✅ DO:
1. Verify visible behavior through the application first.
2. Keep SSH and service commands out of routine manual steps.
3. Keep implementation details in coverage notes unless the workflow requires them.
4. Break steps into granular, testable actions with phase headers (h3)
5. Keep BDD concise with combined actions/outcomes (max 4 statements)
6. Use placeholders (`<MATRIX_IP>`, `<ROOM_NUMBER>`, etc.) for environment-specific values
7. Keep Action column generic/descriptive, Data column for exact values only
8. State bandwidth usage/limits and OR identifiers explicitly for cross-OR/bandwidth admission tests
9. Add an "(Engineering verification)" step querying `GET /api/bandwidth/snapshot` when a UI-only check can't distinguish correct vs. phantom reservations

---

## Platform-Specific Notes

### Platform Differences from MG2 1.x
- **Services**: Managed via systemd (not Windows Services)
- **NMS API**: GraphQL/WebSocket (not REST like NMS 1.x)
- **Single PC**: All services on one ELO PC (not dual PC setup)
- **Admin access**: Matrix Admin App (Electron), reached via Exit Kiosk Mode — not a Windows desktop
- **New in 2.x**: Cross-OR directional bandwidth admission control (see dedicated section above); no 1.x equivalent

---

## Security Notice

**IMPORTANT:** Credentials shown in this document are placeholders for test environments. Production credentials must be obtained from the team's secure credential management system.

- `<ARTHREX_SSH_PASSWORD>`: Retrieved via `sudo act-mfg-eeprom display` on target system
- `<MATRIX_ADMIN_PASSWORD>`: Set by admin during initial configuration
- `<ROOM_PASSCODE>`: Unique per operating room, set during configuration

---

## Related Documentation

- Matrix Linux Integration: https://arthrex.atlassian.net/wiki/spaces/AT/pages/6801817723
- 2.0.0 Matrix Gen 2 - Image Deployment: https://arthrex.atlassian.net/wiki/spaces/AMG2/pages/6844088401
- Matrix Gen 2 - API Documentation: https://arthrex.atlassian.net/wiki/spaces/AMG2/pages/5920325736
- Matrix Gen 2 - Software Architecture Documents (SAD): https://arthrex.atlassian.net/wiki/spaces/AMG2/pages/255984065

---

## Updates and Revisions

| Date | Version | Changes |
|------|---------|---------|
| 2026-01-10 | 1.0 | Initial MG2 2.x (Linux) gold standard created (originally maintained in the separate `devin-skills` reference repo) |
| 2026-08-07 | 1.1 | Brought into `Arthrex-SQA-AI` as the counterpart to `MATRIX_TEST_CASE_GOLD_STANDARD_1X_WINDOWS.md`; added Common Mistakes to Avoid section and dedicated Cross-OR Bandwidth Admission section documenting process-local reservations, route key dedup, and the sibling-report sync window, based on `TC-BW-001` through `TC-BW-008` |
