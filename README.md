# Kushu Client Bot

Official Discord bot powering the **[Kushu Client](https://github.com/Krylo-60/KushuClient)** community server (`v1.3.1`).

- **Discord Server:** https://discord.gg/furh3ueV6Y
- **Project Page:** https://www.krims-code.net/projects/kushu-client
- **Modpacks:** https://github.com/Krylo-60/KushuClient/releases/tag/v1.0.0

## Features

- **Slash commands:** `/status`, `/download`, and community utilities registered cleanly per guild
- **Interactive Ticket System:**
  - `Support Ticket` & `Partner Application` button handlers
  - Automatically creates private ticket channels inside the `TICKETS` category
  - Includes copy-paste templates, staff-only `Claim Ticket`, and `Close Ticket` buttons
- **Moderation Logs:** Automatic join & leave event embeds posted into `#mod-logs`
- **Built-in GitHub Auto-Updater:** Checks `config.json` and `index.js` on startup and auto-restarts once when a new version is pushed

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a `.env` file (never commit this!):
   ```env
   DISCORD_TOKEN=your_discord_bot_token
   ```
   *(Optional: set `ACCESS_TOKEN` or `GITHUB_TOKEN` to enable authenticated GitHub auto-updates.)*
3. Configure `config.json` with your brand name, accent color, and `guildId`.
4. Start the bot:
   ```bash
   node index.js
   ```

## Copyright

&copy; 2026 **Kushu Client** (Krishiv P B). Not affiliated with Mojang AB, Microsoft, or Discord.
