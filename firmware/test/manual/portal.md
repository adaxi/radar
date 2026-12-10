# Setup portal check (005/T3, R1.1–R1.9, NFR3)

Firmware commit: ______  Date: ______

Start setup mode (hold BOOT 5 s). Do every row on **one iPhone** and **one Android phone**.

| Step | Expected | iPhone (iOS __) | Android (__) |
|------|----------|-----------------|--------------|
| Scan the panel's QR with the camera | Offers to join `radar-XXXX` | | |
| Join | Setup page opens by itself (captive portal) within ~10 s | | |
| Network list | Nearby networks, strongest first, lock on secured ones | | |
| Pick yours, wrong password, Connect | Page: "Wrong password" within 30 s; panel too; still in setup | | |
| Right password | Page: "Connected!" + link; panel: "Connected" + QR | | |
| Tap the link | Service sign-in page for this device opens | | |
| Panel QR (phone already left the page) | Scanning it opens the same link; QR stays 60 s | | |
| Hidden network: type its name | Joins | | |
| Password on the panel | 8 digits, new each time setup starts (NFR3) | | |

Also check:

- [ ] Nothing asks to install an app or create an account (R1.7).
- [ ] The page reads well at phone size, in light sunlight too (it is dark-themed).

## Findings

**2026-12-10, Android, before the panel had power** (password read from the bench build's
serial log; QR rows not possible). Joined `radar-4C84`, setup page worked, joined
`adaxisoft.be` in 3 s (`joining` → `joined … ip 192.168.0.19`), access point off 60 s
later. First attempts failed to join the AP: background Wi-Fi scans took it off its
channel — fixed in f44560c. Owner request: a way to show the password while typing
(005/T9). iPhone and the panel rows still to do.
