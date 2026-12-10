# Trade Flow ERP

Run the app with its SQLite backend:

```bash
bun run server/index.js
```

Then open `http://127.0.0.1:4173` in your browser.

- The server must be running. Opening `index.html` directly will not work.
- Admin login: `admin@gmail.com` / `admin@1234`.
- Optional email OTP: create a `.env` file with `VIPVAP_API_KEY=your_key`. Without it, the app runs in dev mode and shows the verification code on screen.

Data is stored in `data/tradeflow.db` (SQLite). The `data/` folder is git-ignored.
