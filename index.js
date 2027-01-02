import fs from 'node:fs';
import {
  ActivityType,
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';

// Load .env cleanly without printing secrets
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

const BRAND = config.brandName;
const BOT_VERSION = '1.9.1';
const COLOR = parseInt(config.accentColor.replace('#', ''), 16) || 0x2563eb;

// Built-in GitHub auto-updater (works for public repo, uses ACCESS_TOKEN if set — never prints secrets)
async function checkSelfUpdate(silent = false) {
  const ghToken = (process.env.ACCESS_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  try {
    const headers = {
      Accept: 'application/vnd.github.raw+json',
      'Cache-Control': 'no-cache',
      'User-Agent': 'KushuClientBot-AutoUpdate',
    };
    if (ghToken && ghToken !== '0') headers.Authorization = `Bearer ${ghToken}`;
    let updated = false;
    for (const file of ['config.json', 'index.js']) {
      const url = `https://api.github.com/repos/Krylo-60/kushu-client-bot/contents/${file}?ref=main&_=${Date.now()}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const remoteText = await res.text();
      if (!remoteText || remoteText.length < 20) continue;
      const localText = fs.existsSync(`./${file}`) ? fs.readFileSync(`./${file}`, 'utf8') : '';
      const remoteNorm = remoteText.replace(/\r\n/g, '\n');
      const localNorm = localText.replace(/\r\n/g, '\n');
      if (remoteNorm !== localNorm) {
        fs.writeFileSync(`./${file}`, remoteNorm, 'utf8');
        console.log(`[AutoUpdate] Updated ${file} from GitHub!`);
        updated = true;
      }
    }
    if (updated) {
      console.log('[AutoUpdate] Restarting once to load new version...');
      process.exit(1);
    }
    if (!silent) console.log(`[AutoUpdate] Already on latest version (${BOT_VERSION}).`);
  } catch (err) {
    if (!silent) console.warn('[AutoUpdate] Skipped:', err.message);
  }
  return false;
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const commands = [
  new SlashCommandBuilder()
    .setName('status')
    .setDescription(`Show live ${BRAND} network status, online players, and latest version`),
  new SlashCommandBuilder()
    .setName('download')
    .setDescription(`Get official ${BRAND} download links for Windows, Linux, and macOS`),
  new SlashCommandBuilder()
    .setName('link')
    .setDescription(`Link your Minecraft account to ${BRAND} using a 6-digit code`)
    .addStringOption((opt) =>
      opt.setName('code').setDescription('6-digit link code from the client').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('cosmetics')
    .setDescription(`View free ${BRAND} Founding Beta HD capes & badges`),
  new SlashCommandBuilder()
    .setName('player')
    .setDescription(`Look up any Minecraft player's UUID, skin & KeshavMC profile`)
    .addStringOption((opt) =>
      opt.setName('username').setDescription('Minecraft username').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('server')
    .setDescription(`Check live status, player count & MOTD of any Minecraft server`)
    .addStringOption((opt) =>
      opt.setName('ip').setDescription('Server IP or domain (e.g. mc.hypixel.net)').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('rank')
    .setDescription(`Check your XP, level & rank in ${BRAND}`)
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Member to check').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription(`Show top 10 most active members in ${BRAND}`),
  new SlashCommandBuilder()
    .setName('uwu')
    .setDescription('Send a fun uwu-ified webhook message (shows APP badge!)')
    .addStringOption((opt) =>
      opt.setName('text').setDescription('Message to uwu-ify').setRequired(true).setMaxLength(300)
    )
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Optional user avatar/name to use').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('setup-server')
    .setDescription(`Build the starter ${BRAND} Discord server layout (roles & channels)`)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
].map((c) => c.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// Simple persistent XP/level store (saved to ./levels.json)
const LEVELS_FILE = './levels.json';
let xpData = {};
try {
  if (fs.existsSync(LEVELS_FILE)) xpData = JSON.parse(fs.readFileSync(LEVELS_FILE, 'utf8'));
} catch {
  xpData = {};
}
const saveXp = () => {
  try {
    fs.writeFileSync(LEVELS_FILE, JSON.stringify(xpData, null, 2), 'utf8');
  } catch {}
};
const levelFromXp = (xp) => Math.floor(0.1 * Math.sqrt(Math.max(0, xp)));
const xpCooldowns = new Map();

function uwuify(text) {
  const faces = ['uwu', 'owo', '>w<', '^w^', 'nya~', ':3'];
  let out = text
    .replace(/@(everyone|here)/gi, '[ping]')
    .replace(/<@&?\d+>/g, '[ping]')
    .replace(/[rl]/g, 'w')
    .replace(/[RL]/g, 'W')
    .replace(/n([aeiou])/g, 'ny$1')
    .replace(/N([aeiou])/g, 'Ny$1')
    .replace(/ove/gi, 'uv');
  const face = faces[Math.floor(Math.random() * faces.length)];
  return `${out} ${face}`;
}

let presenceIdx = 0;
async function refreshPresence() {
  const guild = client.guilds.cache.first();
  const memberCount = guild?.memberCount || 0;
  const statuses = [
    { name: `Keshav Client v${BOT_VERSION}`, type: ActivityType.Playing },
    { name: `65+ Mods • Free HD Capes`, type: ActivityType.Playing },
    { name: `${memberCount} ${memberCount === 1 ? 'member' : 'members'}`, type: ActivityType.Watching },
    { name: `discord.gg/furh3ueV6Y`, type: ActivityType.Watching },
  ];
  const pick = statuses[presenceIdx % statuses.length];
  presenceIdx++;
  client.user?.setActivity(pick.name, { type: pick.type });
}

client.once('clientReady', async () => {
  console.log(`Logged in as ${client.user.tag} (brand: ${BRAND} | version: ${BOT_VERSION})`);
  console.log(`Guilds connected: ${client.guilds.cache.size}`);
  for (const g of client.guilds.cache.values()) {
    console.log(`  - ${g.name} (${g.id})`);
  }

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    if (config.guildId) {
      await rest.put(Routes.applicationGuildCommands(client.user.id, config.guildId), {
        body: commands,
      });
      console.log(`Registered ${commands.length} slash commands in guild ${config.guildId}`);
    } else {
      await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
      console.log(`Registered ${commands.length} global slash commands`);
    }
  } catch (err) {
    console.error('Failed to register slash commands:', err.message);
  }

  await refreshPresence();
  setInterval(refreshPresence, 60_000);

  // Keep 📊 SERVER STATS voice channels automatically synced (every 10 min, skips unchanged names)
  const syncServerStats = async () => {
    for (const g of client.guilds.cache.values()) {
      try {
        const statsCat = g.channels.cache.find(
          (c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes('server stats')
        );
        if (!statsCat) continue;
        const members = await g.members.fetch().catch(() => g.members.cache);
        const bots = members.filter((m) => m.user.bot).size;
        const humans = Math.max(0, members.size - bots);
        const targets = [
          ['members:', `👥 Members: ${humans}`],
          ['bots:', `🤖 Bots: ${bots}`],
          ['bot:', `⚡ Bot: v${BOT_VERSION}`],
        ];
        for (const [needle, desired] of targets) {
          const ch = g.channels.cache.find(
            (c) => c.parentId === statsCat.id && c.name.toLowerCase().includes(needle)
          );
          if (ch && ch.name !== desired) {
            await ch.setName(desired).catch(() => {});
          }
        }
      } catch {}
    }
  };
  await syncServerStats();
  setInterval(syncServerStats, 10 * 60_000);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === 'status') {
      await interaction.deferReply();
      const [users, ver] = await Promise.all([
        fetchJson(`${config.apiBaseUrl}/users`).catch(() => ({ users: [] })),
        fetchJson(`${config.apiBaseUrl}/version`).catch(() => ({ version: 'unknown', commit: 'n/a' })),
      ]);
      const count = Array.isArray(users.users) ? users.users.length : 0;
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`⚡ ${BRAND} — Network Status`)
        .addFields(
          { name: '🟢 Online Players', value: `**${count}**`, inline: true },
          { name: '📦 Latest Version', value: `\`${ver.version || 'n/a'}\` (\`${ver.commit || 'n/a'}\`)`, inline: true },
          { name: '🌐 Edge API', value: 'Operational', inline: true },
        )
        .setFooter({ text: `${BRAND} • Live Status` })
        .setTimestamp();
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'download') {
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`⬇️ Download ${BRAND}`)
        .setDescription(
          [
            `Official builds for Windows, Linux, and macOS:`,
            `• [Download Page](${config.downloadPageUrl})`,
            `• [Latest GitHub Release](${config.releasesUrl})`,
            '',
            `*If Windows SmartScreen appears, click **More info → Run anyway**.*`,
          ].join('\n')
        )
        .setFooter({ text: `${BRAND}` });
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'link') {
      const code = interaction.options.getString('code', true).trim();
      if (!/^\d{6}$/.test(code)) {
        await interaction.reply({ content: 'Please enter a valid 6-digit code.', flags: 64 });
        return;
      }
      await interaction.reply({
        content: `Link code \`${code}\` received! Backend verification will connect right after we turn on the \`/link\` API endpoint.`,
        flags: 64,
      });
      return;
    }

    if (interaction.commandName === 'cosmetics') {
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle('✨ Keshav Client — Free Founding Beta Cosmetics')
        .setDescription(
          'Grab our crisp **1024×512 HD capes** inside the **Keshav Cosmetics** Fabric mod (`v1.1.0`) — **100% free during Beta!**'
        )
        .addFields(
          {
            name: 'Capes Included',
            value:
              '• **Electric Keshav Cape** — `/keshav cape electric`\n' +
              '• **Midnight Spark Cape** — `/keshav cape midnight`\n' +
              '• **Obsidian K Cape** — `/keshav cape obsidian`\n' +
              '• **Default Cape** — `/keshav cape none`',
            inline: false,
          },
          {
            name: 'Downloads & Store',
            value:
              '[26.2 Fabric .jar](https://github.com/Krylo-60/KushuCosmetics/releases/download/v1.1.0/kushucosmetics-1.1.0.26.2.jar) • ' +
              '[1.21.1 Fabric .jar](https://github.com/Krylo-60/KushuCosmetics/releases/download/v1.0.0/kushucosmetics-1.0.0.1.21.1.jar) • ' +
              '[Free Store](https://www.krims-code.net/projects/keshav-store)',
            inline: false,
          }
        )
        .setFooter({ text: `Keshav Client • Bot v${BOT_VERSION}` })
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'player') {
      const username = interaction.options.getString('username', true).trim();
      await interaction.deferReply();
      const data = await fetchJson(`https://playerdb.co/api/player/minecraft/${encodeURIComponent(username)}`).catch(() => null);
      if (!data?.success || !data.data?.player) {
        await interaction.editReply({ content: `Player \`${username}\` not found. Check the spelling and try again!` });
        return;
      }
      const p = data.data.player;
      const uuid = p.id;
      const rawUuid = p.raw_id || uuid.replace(/-/g, '');
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`⛏️ ${p.username} — KeshavMC Profile`)
        .setThumbnail(`https://vzge.me/face/128/${rawUuid}`)
        .setImage(`https://vzge.me/full/384/${rawUuid}`)
        .addFields(
          { name: 'UUID', value: `\`${uuid}\``, inline: false },
          { name: 'Trimmed UUID', value: `\`${rawUuid}\``, inline: false },
          {
            name: 'Quick Links',
            value:
              `[Preview w/ Keshav Capes](https://www.krims-code.net/projects/keshavmc?player=${encodeURIComponent(p.username)}) • ` +
              `[Download Skin PNG](https://vzge.me/skin/${rawUuid})`,
            inline: false,
          }
        )
        .setFooter({ text: `KeshavMC • Bot v${BOT_VERSION}` })
        .setTimestamp();
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'server') {
      const ip = interaction.options.getString('ip', true).trim();
      await interaction.deferReply();
      const d = await fetchJson(`https://api.mcsrvstat.us/3/${encodeURIComponent(ip)}`).catch(() => null);
      if (!d) {
        await interaction.editReply({ content: `Could not reach the server status API for \`${ip}\`.` });
        return;
      }
      const online = Boolean(d.online);
      const motd = Array.isArray(d.motd?.clean) ? d.motd.clean.join('\n').slice(0, 300) : 'No MOTD returned';
      const embed = new EmbedBuilder()
        .setColor(online ? 0x22c55e : 0xef4444)
        .setTitle(`${online ? '🟢' : '🔴'} ${d.hostname || ip}`)
        .addFields(
          { name: 'Status', value: online ? '**Online**' : '**Offline**', inline: true },
          { name: 'Players', value: online ? `**${d.players?.online ?? 0}** / ${d.players?.max ?? 0}` : '0', inline: true },
          { name: 'Version', value: `\`${d.version || 'n/a'}\``, inline: true },
          { name: 'MOTD', value: `\`\`\`\n${motd}\n\`\`\``, inline: false }
        )
        .setFooter({ text: `KeshavMC • Bot v${BOT_VERSION}` })
        .setTimestamp();
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'rank') {
      const target = interaction.options.getUser('user') || interaction.user;
      const gKey = interaction.guildId || 'global';
      const board = Object.entries(xpData[gKey] || {})
        .map(([id, xp]) => ({ id, xp }))
        .sort((a, b) => b.xp - a.xp);
      const idx = board.findIndex((x) => x.id === target.id);
      const xp = xpData[gKey]?.[target.id] || 0;
      const lvl = levelFromXp(xp);
      const nextXp = Math.pow((lvl + 1) * 10, 2);
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`🏆 ${target.username} — Rank Card`)
        .setThumbnail(target.displayAvatarURL({ size: 128 }))
        .addFields(
          { name: 'Rank', value: idx >= 0 ? `**#${idx + 1}**` : 'Unranked', inline: true },
          { name: 'Level', value: `**${lvl}**`, inline: true },
          { name: 'XP', value: `**${xp}** / ${nextXp}`, inline: true }
        )
        .setFooter({ text: `${BRAND} • Level 5: Active Player • Level 10: Veteran` });
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'leaderboard') {
      const gKey = interaction.guildId || 'global';
      const top = Object.entries(xpData[gKey] || {})
        .map(([id, xp]) => ({ id, xp }))
        .sort((a, b) => b.xp - a.xp)
        .slice(0, 10);
      const desc = top.length
        ? top.map((x, i) => `**${i + 1}.** <@${x.id}> — Level **${levelFromXp(x.xp)}** (\`${x.xp} XP\`)`).join('\n')
        : 'No XP recorded yet — start chatting in `#general`!';
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`📊 ${BRAND} — Top Active Members`)
        .setDescription(desc)
        .setFooter({ text: `${BRAND} • Bot v${BOT_VERSION}` });
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === 'uwu') {
      if (!interaction.guild || !interaction.channel?.fetchWebhooks) {
        await interaction.reply({ content: 'Run this inside a server text channel!', flags: 64 });
        return;
      }
      const rawText = interaction.options.getString('text', true);
      const targetUser = interaction.options.getUser('user') || interaction.user;
      const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      await interaction.deferReply({ flags: 64 });
      const hooks = await interaction.channel.fetchWebhooks();
      let hook = hooks.find((h) => h.name === 'Keshav Webhook' && h.owner?.id === client.user.id);
      if (!hook) {
        hook = await interaction.channel.createWebhook({
          name: 'Keshav Webhook',
          avatar: client.user.displayAvatarURL(),
        });
      }
      await hook.send({
        content: uwuify(rawText),
        username: targetMember?.displayName || targetUser.username,
        avatarURL: targetUser.displayAvatarURL({ extension: 'png', size: 256 }),
        allowedMentions: { parse: [] },
      });
      await interaction.editReply({ content: 'Sent uwu webhook message! >w<' });
      return;
    }

    if (interaction.commandName === 'setup-server') {
      if (!interaction.guild) {
        await interaction.reply({ content: 'Run this inside a Discord server.', flags: 64 });
        return;
      }
      await interaction.deferReply({ flags: 64 });
      const guild = interaction.guild;

      // Create starter roles if missing
      const rolesSpec = [
        { name: '👑 Founder', color: 0x00e5ff, hoist: true },
        { name: '🛡️ Staff', color: 0x5ee7d6, hoist: true },
        { name: '💎 Supporter', color: 0xf59e0b, hoist: true },
        { name: '🧪 Beta Tester', color: 0x38bdf8, hoist: true },
        { name: '✅ Verified Player', color: 0x3ddc97, hoist: false },
      ];
      for (const r of rolesSpec) {
        if (!guild.roles.cache.some((x) => x.name === r.name)) {
          await guild.roles.create({ name: r.name, color: r.color, hoist: r.hoist }).catch(() => {});
        }
      }

      // Create starter categories & channels if missing
      const blueprint = [
        {
          category: '📌 INFORMATION',
          channels: [
            { name: '📜・rules', readOnly: true },
            { name: '📢・announcements', readOnly: true },
            { name: '🚀・updates', readOnly: true },
            { name: '⬇️・downloads', readOnly: true },
          ],
        },
        {
          category: '💬 COMMUNITY',
          channels: [
            { name: '💭・general', readOnly: false },
            { name: '📸・screenshots', readOnly: false },
            { name: '💡・suggestions', readOnly: false },
          ],
        },
        {
          category: '🛠️ SUPPORT',
          channels: [
            { name: '❓・help', readOnly: false },
            { name: '🐛・bug-reports', readOnly: false },
            { name: '🤖・bot-commands', readOnly: false },
          ],
        },
      ];

      let created = 0;
      for (const section of blueprint) {
        let cat = guild.channels.cache.find(
          (c) => c.type === ChannelType.GuildCategory && c.name.toUpperCase() === section.category
        );
        if (!cat) {
          cat = await guild.channels.create({
            name: section.category,
            type: ChannelType.GuildCategory,
          });
          created++;
        }
        for (const ch of section.channels) {
          const exists = guild.channels.cache.some((c) => c.name === ch.name && c.parentId === cat.id);
          if (exists) continue;
          const overwrites = ch.readOnly
            ? [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.SendMessages] }]
            : [];
          await guild.channels.create({
            name: ch.name,
            type: ChannelType.GuildText,
            parent: cat.id,
            permissionOverwrites: overwrites,
          });
          created++;
        }
      }

      await interaction.editReply({
        content: `Done! **${BRAND}** server blueprint applied (${created} categories/channels created).`,
      });
    }
  } catch (err) {
    console.error('Command error:', err);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: 'Something went wrong running that command.' }).catch(() => {});
    } else {
      await interaction.reply({ content: 'Something went wrong running that command.', flags: 64 }).catch(() => {});
    }
  }
});

// Interactive ticket button handler (Support + Partner + Claim + Close)
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  const id = interaction.customId;
  if (!id.startsWith('kushu_ticket_')) return;

  try {
    if (id.startsWith('kushu_ticket_help_')) {
      const topic = id.replace('kushu_ticket_help_', '');
      let helpEmbed = null;
      if (topic === 'capes') {
        helpEmbed = new EmbedBuilder()
          .setColor(COLOR)
          .setTitle('✨ Free Founding Beta Cosmetics & Capes')
          .setDescription('All **Keshav Client** HD capes are **100% free** right now!')
          .addFields(
            {
              name: '1. Download Keshav Cosmetics',
              value: '[GitHub Releases](https://github.com/Krylo-60/KeshavCosmetics/releases) — drop the `.jar` into your `mods/` folder.',
              inline: false,
            },
            {
              name: '2. Equip In-Game',
              value: '`/keshav cape electric` • `/keshav cape midnight` • `/keshav cape obsidian` • `/keshav cape none`',
              inline: false,
            },
            {
              name: '3. Preview & Store',
              value: '[3D Skin & Cape Preview](https://www.krims-code.net/projects/keshavmc) • [Free Store](https://www.krims-code.net/projects/keshav-store)',
              inline: false,
            }
          )
          .setFooter({ text: `Keshav Helper • Bot v${BOT_VERSION}` });
      } else if (topic === 'downloads') {
        helpEmbed = new EmbedBuilder()
          .setColor(COLOR)
          .setTitle('⬇️ Keshav Client Downloads (v1.3.0)')
          .setDescription(
            'Import any `.mrpack` into **Modrinth App**, **Prism Launcher**, or **OneClient** — no extra login needed!\n' +
              '*(Standalone Keshav Launcher desktop app is coming soon.)*'
          )
          .addFields({
            name: 'Official Links',
            value:
              '[Download Page](https://www.krims-code.net/projects/keshav-client#downloads) • ' +
              '[Modpacks v1.3.0](https://github.com/Krylo-60/KeshavClient/releases/tag/v1.3.0) • ' +
              '[HD Capes](https://github.com/Krylo-60/KeshavCosmetics/releases)',
            inline: false,
          })
          .setFooter({ text: `Keshav Helper • Bot v${BOT_VERSION}` });
      } else if (topic === 'fix') {
        helpEmbed = new EmbedBuilder()
          .setColor(0xf59e0b)
          .setTitle('🛠️ Quick Fix Tips (Crash / Compatibility / FPS)')
          .setDescription(
            '• **26.2 Iris conflict:** Keep `sodium 0.9.2` + `sodium-extra 0.9.5` (updating Sodium to `0.9.4` conflicts with Iris `1.11.4`).\n' +
              '• **Low FPS / Integrated Graphics:** Turn off shaders in Video Settings → Shader Packs.\n' +
              '• Still crashing? Paste your crash log below and staff will check it!'
          )
          .setFooter({ text: `Keshav Helper • Bot v${BOT_VERSION}` });
      } else if (topic === 'partner') {
        helpEmbed = new EmbedBuilder()
          .setColor(COLOR)
          .setTitle('🤝 Partner Program Info')
          .setDescription(
            'Partnerships with **Keshav Client** are **cosmetics-only** (custom cape, badge & Partner role — no cash payouts).\n' +
              'Drop your **server IP / player count** or **channel link** below and staff will review it!'
          )
          .setFooter({ text: `Keshav Helper • Bot v${BOT_VERSION}` });
      }
      if (helpEmbed) {
        await interaction.reply({ embeds: [helpEmbed], flags: 64 });
      }
      return;
    }

    if (id === 'kushu_ticket_close') {
      await interaction.reply({ content: '🔒 Closing ticket in 5 seconds...' });
      setTimeout(() => interaction.channel?.delete().catch(() => {}), 5000);
      return;
    }

    if (id === 'kushu_ticket_claim') {
      const member = interaction.member;
      const isStaff =
        member?.permissions?.has?.(PermissionFlagsBits.ManageMessages) ||
        member?.roles?.cache?.some((r) =>
          ['founder', 'admin', 'moderator', 'helper', 'staff'].some((k) => r.name.toLowerCase().includes(k))
        );
      if (!isStaff) {
        await interaction.reply({ content: 'Only staff can claim tickets.', flags: 64 });
        return;
      }
      await interaction.reply({ content: `✅ This ticket has been claimed by ${interaction.user}.` });
      return;
    }

    const kind = id === 'kushu_ticket_partner' ? 'partner' : 'support';
    const guild = interaction.guild;
    if (!guild) return;

    const existing = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildText && c.topic?.includes(`ticket-owner:${interaction.user.id}`)
    );
    if (existing) {
      await interaction.reply({ content: `You already have an open ticket: ${existing}`, flags: 64 });
      return;
    }

    await interaction.deferReply({ flags: 64 });
    const staffRoles = guild.roles.cache.filter((r) =>
      ['founder', 'admin', 'moderator', 'helper', 'staff'].some((k) => r.name.toLowerCase().includes(k))
    );
    const overwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: interaction.user.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      },
      ...staffRoles.map((r) => ({
        id: r.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      })),
    ];

    // Ensure private 🎫 TICKETS category exists
    let ticketCat = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes('tickets')
    );
    if (!ticketCat) {
      ticketCat = await guild.channels.create({
        name: '🎫 TICKETS',
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...staffRoles.map((r) => ({
            id: r.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
          })),
        ],
      });
    }

    const cleanName = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'user';
    const ch = await guild.channels.create({
      name: `${kind}-${cleanName}`,
      type: ChannelType.GuildText,
      parent: ticketCat.id,
      topic: `ticket-owner:${interaction.user.id} | ${kind} ticket`,
      permissionOverwrites: overwrites,
    });

    const embed =
      kind === 'partner'
        ? new EmbedBuilder()
            .setColor(COLOR)
            .setTitle('🤝 Keshav Client — Partner Application Ticket')
            .setDescription(
              `Welcome ${interaction.user}! Thanks for your interest in partnering with **${BRAND}**.\n` +
                `*Note: Partnerships are **cosmetics-only** (custom cape, badge & partner role) — no cash payouts.*`
            )
            .addFields(
              {
                name: '🌐 Server Partner Details',
                value: '```\nServer Name:\nServer IP & Version:\nAverage Players:\nDiscord Invite:\nWhy partner with Keshav?:\n```',
                inline: false,
              },
              {
                name: '🎥 Content Partner Details',
                value: '```\nChannel Link (YT/TikTok/Twitch):\nSubscribers / Followers:\nUpload / Stream Schedule:\nWhy partner with Keshav?:\n```',
                inline: false,
              },
              {
                name: '⏱️ What Happens Next',
                value: 'A staff member will review your application here shortly. We partner with active, welcoming Minecraft servers & creators.',
                inline: false,
              }
            )
            .setFooter({ text: `${BRAND} • Private Partner Ticket` })
            .setTimestamp()
        : new EmbedBuilder()
            .setColor(COLOR)
            .setTitle('🎫 Keshav Client — Support Ticket')
            .setDescription(
              `Hey ${interaction.user}! Tap a quick-help button below for an **instant answer** — or describe your issue below and our **${BRAND}** staff team will help you out.`
            )
            .addFields(
              {
                name: '💡 Need Custom Help?',
                value: 'Share your **MC version** (`1.21.1` / `1.21.11` / `26.2`), **launcher**, and any **crash log** below.',
                inline: false,
              },
              {
                name: '🔒 Privacy Reminder',
                value: 'Never share your Microsoft password, Discord token, or API keys in a ticket!',
                inline: false,
              }
            )
            .setFooter({ text: `${BRAND} • Private Support Ticket` })
            .setTimestamp();

    const pingRole =
      staffRoles.find((r) => r.name.toLowerCase().includes('staff')) ||
      staffRoles.find((r) => r.name.toLowerCase().includes('admin')) ||
      staffRoles.find((r) => r.name.toLowerCase().includes('founder'));
    const staffPing = pingRole ? ` <@&${pingRole.id}>` : '';

    await ch.send({
      content: `${interaction.user}${staffPing}`,
      allowedMentions: {
        users: [interaction.user.id],
        roles: pingRole ? [pingRole.id] : [],
      },
      embeds: [embed],
      components: [
        ...(kind === 'support'
          ? [
              {
                type: 1,
                components: [
                  { type: 2, style: 1, label: 'Free Capes', emoji: { name: '✨' }, custom_id: 'kushu_ticket_help_capes' },
                  { type: 2, style: 1, label: 'Downloads', emoji: { name: '⬇️' }, custom_id: 'kushu_ticket_help_downloads' },
                  { type: 2, style: 2, label: 'Crash / FPS Fix', emoji: { name: '🛠️' }, custom_id: 'kushu_ticket_help_fix' },
                  { type: 2, style: 2, label: 'Partner Info', emoji: { name: '🤝' }, custom_id: 'kushu_ticket_help_partner' },
                ],
              },
            ]
          : []),
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: 'Claim Ticket',
              emoji: { name: '✅' },
              custom_id: 'kushu_ticket_claim',
            },
            {
              type: 2,
              style: 4,
              label: 'Close Ticket',
              emoji: { name: '🔒' },
              custom_id: 'kushu_ticket_close',
            },
          ],
        },
      ],
    });

    await interaction.editReply({ content: `Your ticket is ready: ${ch}` });
  } catch (err) {
    console.error('Ticket button error:', err);
    if (interaction.deferred) {
      await interaction.editReply({ content: 'Could not open a ticket right now.' }).catch(() => {});
    } else {
      await interaction.reply({ content: 'Could not open a ticket right now.', flags: 64 }).catch(() => {});
    }
  }
});

// Tiny zero-dependency fuzzy typo matcher (Levenshtein distance)
function editDist(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}
function matchesAny(text, keywords) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const kw of keywords) {
    if (text.includes(kw)) return true;
    const maxErr = kw.length <= 4 ? 1 : kw.length <= 7 ? 2 : 3;
    for (const w of words) {
      if (Math.abs(w.length - kw.length) <= maxErr && editDist(w, kw) <= maxErr) return true;
    }
  }
  return false;
}

// Smart ticket auto-helper: ONLY support tickets, skips staff, max once per topic per ticket
const ticketRepliedTopics = new Map();
client.on('messageCreate', async (msg) => {
  if (msg.author.bot || !msg.guild) return;
  const topic = msg.channel?.topic || '';
  if (!topic.includes('ticket-owner:') || !topic.includes('support ticket')) return;

  // Never interrupt staff members talking in a ticket
  const isStaff =
    msg.member?.permissions?.has?.(PermissionFlagsBits.ManageMessages) ||
    msg.member?.roles?.cache?.some((r) =>
      ['founder', 'admin', 'moderator', 'helper', 'staff'].some((k) => r.name.toLowerCase().includes(k))
    );
  if (isStaff) return;

  const text = (msg.content || '').toLowerCase();
  const seen = ticketRepliedTopics.get(msg.channel.id) || new Set();
  let matchedTopic = null;
  let replyEmbed = null;

  if (matchesAny(text, ['cosmetics', 'cosmetic', 'cape', 'badge', 'store', 'wings']) && !seen.has('capes')) {
    matchedTopic = 'capes';
    replyEmbed = new EmbedBuilder()
      .setColor(COLOR)
      .setTitle('✨ Free Founding Beta Cosmetics & Capes')
      .setDescription(
        'All **Keshav Client** cosmetics are **100% free** right now! Here is how to equip your HD cape:'
      )
      .addFields(
        {
          name: '1. Download the Mod',
          value:
            'Grab **Keshav Cosmetics** from [GitHub Releases](https://github.com/Krylo-60/KeshavCosmetics/releases) and drop the `.jar` into your `mods/` folder.',
          inline: false,
        },
        {
          name: '2. Equip In-Game',
          value: '`/keshav cape electric` • `/keshav cape midnight` • `/keshav cape obsidian` • `/keshav cape none`',
          inline: false,
        },
        {
          name: '3. Preview & Store',
          value: '[3D Skin & Cape Preview](https://www.krims-code.net/projects/keshavmc) • [Free Store](https://www.krims-code.net/projects/keshav-store)',
          inline: false,
        }
      )
      .setFooter({ text: 'Keshav Helper • Staff will still reply if you need more help!' });
  } else if (matchesAny(text, ['download', 'modpack', 'mrpack', 'install', 'launcher', 'link']) && !seen.has('downloads')) {
    matchedTopic = 'downloads';
    replyEmbed = new EmbedBuilder()
      .setColor(COLOR)
      .setTitle('⬇️ Keshav Client Downloads (v1.3.0)')
      .setDescription(
        'Import any `.mrpack` directly into **Modrinth App**, **Prism Launcher**, or **OneClient** — no extra login needed!\n' +
          '*(The standalone Keshav Launcher desktop app is still in development.)*'
      )
      .addFields({
        name: 'Official Links',
        value:
          '[Download Page](https://www.krims-code.net/projects/keshav-client#downloads) • ' +
          '[Modpacks v1.3.0](https://github.com/Krylo-60/KeshavClient/releases/tag/v1.3.0) • ' +
          '[HD Capes](https://github.com/Krylo-60/KeshavCosmetics/releases)',
        inline: false,
      })
      .setFooter({ text: 'Keshav Helper • Staff will still reply if you need more help!' });
  } else if (matchesAny(text, ['crash', 'error', 'incompatible', 'sodium', 'iris', 'lagging', 'fps']) && !seen.has('fix')) {
    matchedTopic = 'fix';
    replyEmbed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🛠️ Quick Fix Tips (Crash / Compatibility / FPS)')
      .setDescription(
        '• **26.2 Iris conflict:** Keep `sodium 0.9.2` + `sodium-extra 0.9.5` (updating Sodium to `0.9.4` conflicts with Iris `1.11.4`).\n' +
          '• **Low FPS / Integrated Graphics:** Turn off shaders in Video Settings → Shader Packs.\n' +
          '• Still crashing? Paste the full crash log here and a staff member will check it!'
      )
      .setFooter({ text: 'Keshav Helper • Staff will still reply if you need more help!' });
  } else if (matchesAny(text, ['partner', 'collab', 'sponsor', 'creator', 'youtube', 'tiktok']) && !seen.has('partner')) {
    matchedTopic = 'partner';
    replyEmbed = new EmbedBuilder()
      .setColor(COLOR)
      .setTitle('🤝 Partner Program Info')
      .setDescription(
        'Partnerships with **Keshav Client** are **cosmetics-only** (custom cape, badge & Partner role — no cash payouts).\n' +
          'Drop your **server IP / player count** or **channel link** here and staff will review it shortly!'
      )
      .setFooter({ text: 'Keshav Helper • Staff will still reply if you need more help!' });
  }

  if (replyEmbed && matchedTopic) {
    seen.add(matchedTopic);
    ticketRepliedTopics.set(msg.channel.id, seen);
    await msg.reply({ embeds: [replyEmbed] }).catch(() => {});
  }
});

// Auto-vote reactions in #suggestions + XP leveling with auto-roles
client.on('messageCreate', async (msg) => {
  if (msg.author.bot || !msg.guild) return;

  // 1. Auto-vote 👍 / 👎 on every message in #suggestions
  const chName = (msg.channel?.name || '').toLowerCase();
  if (chName.includes('suggestions')) {
    await msg.react('👍').catch(() => {});
    await msg.react('👎').catch(() => {});
  }

  // 2. XP leveling (30s cooldown per user, skips tickets)
  if ((msg.channel?.topic || '').includes('ticket-owner:')) return;
  const cdKey = `${msg.guild.id}:${msg.author.id}`;
  const now = Date.now();
  if (now - (xpCooldowns.get(cdKey) || 0) < 30_000) return;
  xpCooldowns.set(cdKey, now);

  if (!xpData[msg.guild.id]) xpData[msg.guild.id] = {};
  const prevXp = xpData[msg.guild.id][msg.author.id] || 0;
  const prevLvl = levelFromXp(prevXp);
  const gain = 15 + Math.floor(Math.random() * 11);
  const nextXp = prevXp + gain;
  const nextLvl = levelFromXp(nextXp);
  xpData[msg.guild.id][msg.author.id] = nextXp;
  saveXp();

  if (nextLvl > prevLvl) {
    let bonus = '';
    if (nextLvl >= 5) {
      const r5 = msg.guild.roles.cache.find((r) => r.name.toLowerCase().includes('active player'));
      if (r5 && !msg.member?.roles.cache.has(r5.id)) {
        await msg.member?.roles.add(r5).catch(() => {});
        bonus = ` You unlocked **${r5.name}**!`;
      }
    }
    if (nextLvl >= 10) {
      const r10 = msg.guild.roles.cache.find((r) => r.name.toLowerCase().includes('veteran'));
      if (r10 && !msg.member?.roles.cache.has(r10.id)) {
        await msg.member?.roles.add(r10).catch(() => {});
        bonus = ` You unlocked **${r10.name}**!`;
      }
    }
    await msg.channel
      .send({ content: `🎉 GG ${msg.author}! You reached **Level ${nextLvl}** (\`${nextXp} XP\`).${bonus}` })
      .catch(() => {});
  }
});

// Log joins & leaves into #mod-logs + sleek welcome embed in #general
const sendModLog = async (guild, title, desc, color) => {
  const ch = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.toLowerCase().includes('mod-logs'));
  if (!ch) return;
  const embed = new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc).setTimestamp();
  await ch.send({ embeds: [embed] }).catch(() => {});
};
client.on('guildMemberAdd', async (m) => {
  sendModLog(m.guild, '📥 Member Joined', `**${m.user.tag}** (<@${m.id}>) joined the server.`, 0x22c55e);
  const general = m.guild.channels.cache.find(
    (c) => c.type === ChannelType.GuildText && c.name.toLowerCase().includes('general')
  );
  if (!general) return;
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`👋 Welcome to ${BRAND}!`)
    .setDescription(
      `Hey ${m}, you're member **#${m.guild.memberCount}**!\n\n` +
        `• **Downloads:** [Modpacks v1.3.0 & Capes](https://www.krims-code.net/projects/keshav-client)\n` +
        `• **3D Skin Lookup:** [KeshavMC](https://www.krims-code.net/projects/keshavmc)\n` +
        `• **Free Store:** [Founding Beta Capes](https://www.krims-code.net/projects/keshav-store)`
    )
    .setThumbnail(m.user.displayAvatarURL({ size: 128 }))
    .setFooter({ text: `${BRAND} • Have fun!` })
    .setTimestamp();
  await general.send({ content: `${m}`, embeds: [embed] }).catch(() => {});
});
client.on('guildMemberRemove', (m) =>
  sendModLog(m.guild, '📤 Member Left', `**${m.user?.tag || m.id}** left the server.`, 0xef4444)
);

await checkSelfUpdate();
// Automatically check GitHub every 5 minutes and self-restart when updated!
setInterval(() => checkSelfUpdate(true), 5 * 60 * 1000);
client.login(TOKEN).catch((err) => {
  console.error('Login failed:', err.message);
  process.exit(1);
});
