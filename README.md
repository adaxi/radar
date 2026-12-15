# radar

**A small LED sign for the wall that tells you which plane is flying over your house.**

Hear a plane, glance at the wall: radar shows its flight number, airline, where it comes
from and where it's going, what aircraft it is, and how high and fast it's flying. When
the sky is quiet it shows the temperature outside, the crypto prices you care about, and
the flights you're following.

![The radar emulator showing flight SN2093 from Brussels to London Heathrow](docs/images/emulator.png)

*The emulator in the browser, showing the same 128×64 picture the LED panel shows.*

## What it shows

- **The plane overhead.** As soon as an aircraft enters the area around your home, it takes
  over the screen: airline logo and name, flight number, where it comes from and goes to
  (BRU Brussels, LHR London), aircraft type, altitude and speed. Names too long for the
  panel scroll. Several planes take turns.
- **Flights you follow.** Enter up to three flight numbers, for example a friend's flight
  home, and follow them from anywhere in the world: scheduled and expected times, delays,
  and the moment it takes off and lands.
- **The weather.** The current temperature where the sign is, at a glance.
- **Crypto prices.** The coins you pick, with their price and how much they moved today.
- **The rest of the time,** these screens take turns, in the order and for as long as you
  choose. Metric or imperial, your choice.

All data comes from free public sources. Nothing to subscribe to.

## What you can do from your phone

The sign has no buttons. Everything happens in a web page that works on a phone:

- **Sign in with your email.** No password: you get a link that works once.
- **Change what it shows:** your location (picked on a map) and watch area, which screens appear, how long
  each one stays, which coins and flights. Every change is kept, and you can go back to an
  earlier version.
- **See it live:** what the sign is showing right now and whether it's online.
- **Share it** with the people you live with: they sign in with their own email and can
  change the settings too.
- **Fix it from a distance:** restart it, show a test pattern, or put it in Wi-Fi setup mode.
- **Move it to a new Wi-Fi network** without a cable or tools: the sign shows a QR code, you
  scan it with your phone and pick the network.
- **Keep it up to date:** new versions are installed over the internet, and the sign goes
  back to the previous one by itself if an update fails.

Whoever runs the service (the admin) can also see every account and device, move a device
to someone else, and try new screens in the **emulator** before any hardware is involved.

## How it works

```
 free data sources            radar service (Docker)               your wall
 flights, weather,   ──▶   fetches the data, draws every   ──▶   LED sign (ESP32-S3,
 crypto, logos             screen, web app for your phone        128×64 panel, Wi-Fi)
```

The sign is deliberately simple: it connects out over Wi-Fi and shows the finished
pictures it receives. All the work happens in the **radar service**, a web application you
host yourself. One service can run several signs.

**Hardware:** a 128×64 RGB LED panel (HUB75, 320×160 mm), a Wemos/LOLIN S3 (ESP32-S3)
board, a 5 V power supply and a few jumper wires. Details in
[firmware/BOARD.md](firmware/BOARD.md).

## Try it on your computer

You only need Docker. No LED panel required: the emulator plays the sign in your browser.

1. **Create your settings file.**
   ```bash
   cp .env.example .env
   ```
   Open `.env` and fill in two passwords and your email address. To skip the email
   service and the "verify you are human" check while you try it, set:
   ```bash
   RADAR_ADMIN_EMAILS=you@example.com
   RADAR_MAIL=log      # the sign-in link goes to the log instead of your inbox
   RADAR_CAPTCHA=off   # only allowed together with RADAR_MAIL=log
   ```
   Every setting is explained in [.env.example](.env.example).

2. **Start it.**
   ```bash
   docker compose up -d --build
   ```

3. **Sign in.** Open http://localhost:8080 and enter your address. Then find the
   sign-in link in the log and open it in the same browser:
   ```bash
   docker compose logs radar | grep signin/link
   ```

4. **Add a pretend sign.** Click **Emulator ↗**. It shows a six-letter pairing code. In the
   first tab, go to **Add device**, type that code and give it a name. The emulator starts
   showing screens within seconds.

To put it online for real, with email sign-in, a TLS certificate and a real sign, follow
[docs/deploy.md](docs/deploy.md).

## For developers

| Path | What |
|------|------|
| `specs/` | Spec-driven development: product, architecture, build plan, and per feature requirements → design → tasks. Start with [specs/product.md](specs/product.md). |
| `service/` | The radar service: TypeScript, Fastify, MySQL. `npm run dev`, `npm test` (unit), `npm run test:int` (needs Docker) |
| `firmware/` | PlatformIO project for the sign: `pio test -e native`, `pio run -e lolin_s3` |
| `testdata/` | Files both sides are tested against: rotation scenarios, protocol samples |
| `docs/deploy.md` | Hosting: TLS proxy, sign-in email, human check, firmware signing key, backups, updates |

Feature status is tracked in the table in [specs/product.md](specs/product.md), and the
milestones in [specs/plan.md](specs/plan.md). The screenshot above is made by
`cd service && npx tsx tools/readme-screenshot.ts` (needs Docker).
