# Printdesk Station workspace instructions

- Project: responsive React + TypeScript print-shop workflow using Vite.
- Keep UPI payment verification and printer actions clearly marked as demos until their secure integrations are implemented.
- Do not treat a UPI QR scan or client-side status as proof of payment.
- Keep WhatsApp credentials in the ignored `.env` file; never place them in client code or chat.
- Validate WhatsApp webhook signatures, correlate files through expiring server-created references, and retain local media only for the configured session lifetime.
- Production uploads require private storage, malware scanning, validation, and a documented retention policy.
- Follow the existing UI patterns and run `npm run build` after code changes when Node.js is available.

## Setup status

- [x] Requirements clarified: document intake, preview, print settings, configurable pricing, UPI payment request, and print workflow.
- [x] React + TypeScript project scaffolded in the workspace root.
- [x] Print station UI and demo interactions implemented.
- [x] No additional VS Code extensions required.
- [x] README includes setup steps and production integration requirements.
- [x] No VS Code task is needed; npm scripts cover development and build.
- [x] Dependencies installed with the user-local Node.js/npm installation.
- [x] TypeScript and Vite production builds pass; build output is in `dist`.
- [x] WhatsApp Cloud API webhook, signature verification, session polling, and media retrieval scaffold implemented.
- [ ] Meta app credentials and a public HTTPS webhook endpoint still need operator configuration.
- [x] User-local Node.js directory is on the user Path.
- [x] App launched locally; live WhatsApp intake stays disabled until Cloud API credentials are configured.
