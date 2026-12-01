# HostelFix local demo

Complete the Ubuntu setup, then run these commands from the repository root. [Ubuntu setup](README.md#local-setup)

```bash
npm run seed
npm run demo:verify
npm run dev
```

Open `http://localhost:3000/login`. The seed writes the login details and enrollment
code to `.local/demo/DEMO.md`. To regenerate that local file, run `npm run demo:logins`.

The demo includes three hostels, 84 students, 15 staff, two administrators and
84 complaints across the supported workflow states. Use separate browser
profiles to try student reporting, administrator triage and assignment,
technician work and resolution, and student closure and feedback.

Rerunning `npm run seed` preserves existing demo progress. Use
`npm run reset:demo` to regenerate the checkout-owned demo records. The scripts
verify the local database and the demo's ownership manifest before cleanup.
