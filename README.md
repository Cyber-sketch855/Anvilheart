# Anvilheart — putting it online (Render)

This folder is the whole game plus its multiplayer server.

- `index.html` – the game
- `server.js` – serves the game and runs chat + multiplayer on the same address
- `package.json` – tells Render how to start it

## Steps

1. Put these three files in a new GitHub repository (drag them onto "Add file → Upload files").
2. On render.com: **New → Web Service** → pick that repository.
3. Settings:
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free is fine to start with
4. Click **Create Web Service**. When it says "Live", open the address Render gives you (like `https://anvilheart.onrender.com`).

Everyone who opens that address plays in the same world: they see each other, and chat works. The game finds the server by itself — nothing to configure.

Note: on Render's free plan the server goes to sleep after about 15 minutes with no visitors, and the first visit afterwards takes up to a minute to load.

Saves are stored in each player's own browser.

## Save codes (moving your hero to another device)

In the game, open Settings → **💾 Save code** (or **SAVE CODE** on the title screen). Saving gives you a 10-digit code; on any device, type your username and that code to load the hero.

The codes live on the server in a file called `saves.json`. **On Render's free plan that file is wiped whenever the server restarts or goes to sleep**, so codes only last until then. To keep them for good:

1. Switch the service to a paid instance (Starter) and add a **Disk** (Settings → Disks), mounted at e.g. `/var/data`.
2. Add an environment variable `SAVE_DIR` = `/var/data`.

The game also keeps saving to each player's browser as before, so nothing is lost on the device you play on.
