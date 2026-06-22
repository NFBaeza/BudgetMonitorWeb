# Running Budget Monitor Web on a Raspberry Pi 5

The app is two parts that run as **one service** in production:

- **Backend** (`backend/`) — Express server. Talks to your hosted Supabase and,
  when `frontend/dist` exists, also serves the built UI on the same port.
- **Frontend** (`frontend/`) — Vite/React, compiled to static files in
  `frontend/dist/`. The Supabase URL + anon key are baked in at build time.

There is no database to run on the Pi — Supabase is hosted externally.

## 1. Install Node 20 LTS (ARM64)

Pi OS ships an old Node. Install Node 20 (avoids the Supabase deprecation warning):

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version   # v20.x
which node       # note this path for the service file (usually /usr/bin/node)
```

## 2. Get the code onto the Pi

```bash
# e.g. clone or copy the project to /home/pi/BudgetMonitorWeb
cd /home/pi/BudgetMonitorWeb
```

## 3. Configure environment

```bash
# Backend: Supabase URL + anon key (and optional PDF_PARSER_CMD)
cp backend/.env.example backend/.env   # then edit values

# Frontend: same Supabase URL + anon key (baked into the build)
cp frontend/.env.example frontend/.env # then edit values
```

## 4. Install deps and build the UI

```bash
cd backend  && npm install --omit=dev && cd ..
cd frontend && npm install && npm run build && cd ..
```

`npm run build` produces `frontend/dist/`, which the backend will detect and serve.
Re-run it whenever the frontend changes.

## 5. Test it runs

```bash
cd backend && npm start
# -> "Budget Monitor on http://0.0.0.0:3000"
# Open http://<pi-ip>:3000 from another device on your LAN.
```

In production the backend binds to `0.0.0.0` (LAN-reachable). Press Ctrl+C once verified.

## 6. Install as a systemd service

```bash
# Edit deploy/budgetmonitor.service first: set User, WorkingDirectory,
# the ExecStart node path, and PORT to match your Pi.
sudo cp deploy/budgetmonitor.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now budgetmonitor

# Check status / logs
systemctl status budgetmonitor
journalctl -u budgetmonitor -f
```

The service auto-starts on boot and restarts on failure.

## Notes

- **Port 80**: by default it serves on `:3000`. To use `:80` without running as
  root, uncomment the `PORT=80` and `AmbientCapabilities=CAP_NET_BIND_SERVICE`
  lines in the service file.
- **Anon key in the bundle**: this is expected and safe — it's the public anon
  key, and Row Level Security restricts every user to their own rows.
- **PDFs**: PDF import still needs `PDF_PARSER_CMD` set in `backend/.env`; CSV/XLSX
  imports work with no extra configuration.
- **Updating**: pull changes, re-run the frontend build (step 4), then
  `sudo systemctl restart budgetmonitor`.
- **HTTPS / remote access**: for access beyond your LAN, put Caddy or nginx in
  front (TLS + reverse proxy to `:3000`), or use a tunnel like Cloudflare Tunnel /
  Tailscale.
